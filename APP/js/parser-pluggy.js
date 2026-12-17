// Conversor de transações do Pluggy (Open Finance, via Meu Pluggy) para o
// formato interno do app — o mesmo que parser-extrato.js / parser-fatura.js
// produzem, pra que regras, natureza e telas funcionem igual.
// Funções puras (sem fetch, sem DOM) — testáveis em Node.
//
// Formato observado em 12/2026 (conector MeuPluggy, Nubank):
//   conta:  description "Transferência enviada pelo Pix|NOME" (o CSV usa " - ")
//           amount com sinal do app (negativo = saída); date em UTC.
//           paymentData.receiver/payer.documentNumber {type: CPF|CNPJ, value}
//   cartão: description = título da fatura ("Pagamento recebido", "Loja X");
//           amount POSITIVO = compra (inverso do app); compra em moeda
//           estrangeira traz amountInAccountCurrency em reais;
//           creditCardMetadata.billPostDate = a data que a fatura CSV mostra;
//           installmentNumber/totalInstallments nas parceladas.
import { extrairContraparte, derivarNatureza } from './parser-extrato.js';
import { tituloEParcela } from './parser-fatura.js';

export const PREFIXO_ID = 'pluggy|';

// Data local (Brasil, UTC−3) a partir do timestamp UTC do Pluggy: um Pix às
// 22h do dia 28 aparece como 01:00Z do dia 29 — o extrato do banco diz 28.
export function dataLocal(iso) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  return new Date(t - 3 * 3600e3).toISOString().slice(0, 10);
}

// CPF cheio → máscara do extrato Nubank ("•••.456.789-••"); CNPJ → formatado.
export function documentoNoFormatoDoExtrato(doc) {
  if (!doc || !doc.value) return null;
  const d = String(doc.value).replace(/\D/g, '');
  if (doc.type === 'CPF' && d.length === 11) return `•••.${d.slice(3, 6)}.${d.slice(6, 9)}-••`;
  if (doc.type === 'CNPJ' && d.length === 14) {
    return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
  }
  return null;
}

// Descrições que o CSV não tem mas são movimento entre bolsos do próprio
// usuário (resgate de NuInvest, compra de ação/ETF).
const RE_INTERNA_EXTRA = /^(Valor recebido de Investimentos|Compra de Renda Variável|Venda de Renda Variável)/i;

export function contaParaTransacao(t) {
  const data = dataLocal(t.date);
  const valor = Number(t.amount);
  if (!data || !Number.isFinite(valor) || valor === 0) return null;
  // "Tipo|Nome" → "Tipo - Nome": é o formato que extrairContraparte entende.
  const descricao = String(t.description || t.descriptionRaw || '').split('|').map(s => s.trim()).filter(Boolean).join(' - ');
  let { contraparte, documento } = extrairContraparte(descricao);
  const pd = t.paymentData || {};
  const lado = valor < 0 ? pd.receiver : pd.payer;
  documento = documento || documentoNoFormatoDoExtrato(lado && lado.documentNumber);
  const natureza = RE_INTERNA_EXTRA.test(descricao) ? 'interna' : derivarNatureza(descricao, valor);
  return {
    id: PREFIXO_ID + t.id,
    data, mes: data.slice(0, 7), valor,
    descricao, contraparte, documento, natureza,
    origem: 'extrato',
    categoria: null, categoriaOrigem: null,
  };
}

export function cartaoParaTransacao(t) {
  const meta = t.creditCardMetadata || {};
  const data = /^\d{4}-\d{2}-\d{2}$/.test(meta.billPostDate || '') ? meta.billPostDate : dataLocal(t.date);
  const emReais = t.amountInAccountCurrency != null ? Number(t.amountInAccountCurrency) : Number(t.amount);
  if (!data || !Number.isFinite(emReais) || emReais === 0) return null;
  const valor = -emReais; // cartão: positivo = compra; no app, saída é negativa
  const titulo = String(t.description || t.descriptionRaw || '').trim();
  const pagamento = /^pagamento recebido$/i.test(titulo);
  const limiteConvertido = /^limite convertido em saldo/i.test(titulo);
  let { contraparte, parcela } = tituloEParcela(titulo);
  if (!parcela && meta.totalInstallments > 1 && meta.installmentNumber) {
    parcela = `${meta.installmentNumber}/${meta.totalInstallments}`;
  }
  const natureza = (pagamento || limiteConvertido) ? 'interna' : (valor > 0 ? 'renda' : 'gasto');
  return {
    id: PREFIXO_ID + t.id,
    data, mes: data.slice(0, 7), valor,
    descricao: `Cartão de crédito - ${titulo}`,
    contraparte: pagamento ? 'Nubank — pagamento de fatura'
      : (limiteConvertido ? 'Nubank — limite convertido em saldo' : contraparte),
    documento: null, parcela, natureza,
    origem: 'fatura',
    categoria: null, categoriaOrigem: null,
  };
}

// Converte a lista crua de uma conta. Lançamento PENDENTE do cartão fica de
// fora aqui (vai por pendentesDoCartao, com id e marca próprios).
export function converterPluggy(lista, tipoConta) {
  const out = [];
  for (const t of lista || []) {
    if (t.status && t.status !== 'POSTED') continue;
    const tx = tipoConta === 'CREDIT' ? cartaoParaTransacao(t) : contaParaTransacao(t);
    if (tx) out.push(tx);
  }
  return out;
}

// ---------- compras do cartão ainda pendentes ----------
// O Nubank leva 1–3 dias pra confirmar a compra. Pra ela aparecer no app no
// dia em que passou o cartão, entra com id "pluggy-pend|…", data da compra e
// "(pendente)" na descrição. Quando confirmar, a MESMA linha é atualizada
// (o app não propaga exclusão de transação entre aparelhos — por isso não se
// apaga a pendente e insere outra).
export const PREFIXO_PEND = 'pluggy-pend|';
export const MARCA_PEND = ' (pendente)';

export function pendentesDoCartao(lista) {
  const out = [];
  for (const t of lista || []) {
    if (t.status !== 'PENDING') continue;
    const meta = t.creditCardMetadata || {};
    const data = dataLocal(meta.transactionDateTime || t.date);
    const base = cartaoParaTransacao({ ...t, creditCardMetadata: { ...meta, billPostDate: null }, date: t.date });
    if (!base || !data) continue;
    const titulo = String(t.description || t.descriptionRaw || '').trim();
    out.push({
      ...base,
      id: PREFIXO_PEND + t.id,
      data, mes: data.slice(0, 7),
      descricao: `Cartão de crédito${MARCA_PEND} - ${titulo}`,
    });
  }
  return out;
}

// Acha a linha pendente que uma compra confirmada (POSTED) está confirmando:
// mesmo id do Pluggy, ou mesmo valor + mesmo lugar com até 35 dias de
// diferença (cobre o ciclo inteiro do cartão — achado de 2026-12-14: 6 dias
// era curto demais, compra do início do ciclo não casava com a fatura no
// fechamento, virava "cancelada" + nova linha do zero, perdendo a marcação
// de Lazer que o usuário tinha feito na pendente).
export function casarPendente(postada, pendentesDb) {
  const idPend = PREFIXO_PEND + String(postada.id).slice(PREFIXO_ID.length);
  const porId = pendentesDb.find(p => !p.usado && p.id === idPend);
  if (porId) return porId;
  const dia = d => Date.parse(d + 'T12:00:00Z') / 864e5;
  const lugar = s => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
  return pendentesDb.find(p => !p.usado
    && p.origem === postada.origem
    && Number(p.valor).toFixed(2) === Number(postada.valor).toFixed(2)
    && lugar(p.contraparte) === lugar(postada.contraparte)
    && Math.abs(dia(p.data) - dia(postada.data)) <= 35) || null;
}

// Evita duplicar o que já entrou por CSV: o mesmo lançamento tem id diferente
// em cada fonte, então casa por origem + data + valor (com contagem, pra dois
// cafés iguais no mesmo dia continuarem sendo dois). Tolera ±1 dia porque o
// Pluggy e o CSV às vezes discordam sobre a data de lançamentos noturnos.
export function separarJaImportadas(novas, existentes) {
  const chave = (o, d, v) => `${o}|${d}|${Number(v).toFixed(2)}`;
  const pool = new Map();
  for (const e of existentes) {
    if (String(e.id).startsWith(PREFIXO_ID)) continue;
    const k = chave(e.origem, e.data, e.valor);
    pool.set(k, (pool.get(k) || 0) + 1);
  }
  const pega = k => { const n = pool.get(k) || 0; if (n > 0) { pool.set(k, n - 1); return true; } return false; };
  const desloca = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);
  const ids = new Set(existentes.map(e => e.id));
  const inserir = [], duplicadas = [];
  // 1ª passada: data exata; 2ª: ±1 dia (assim um par exato não é roubado)
  const resto = [];
  for (const t of novas) {
    if (ids.has(t.id)) { duplicadas.push(t); continue; }
    if (pega(chave(t.origem, t.data, t.valor))) duplicadas.push(t); else resto.push(t);
  }
  for (const t of resto) {
    if (pega(chave(t.origem, desloca(t.data, -1), t.valor)) || pega(chave(t.origem, desloca(t.data, 1), t.valor))) duplicadas.push(t);
    else inserir.push(t);
  }
  return { inserir, duplicadas };
}
