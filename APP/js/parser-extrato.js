// Parser do extrato da conta Nubank (CSV: Data,Valor,Identificador,Descrição)
// Funções puras — sem DOM, sem IndexedDB (testáveis em Node).

const CABECALHO = ['Data', 'Valor', 'Identificador', 'Descrição'];

// Divide o texto CSV em linhas/campos respeitando aspas (RFC 4180).
export function dividirCSV(texto) {
  const linhas = [];
  let campo = '', linha = [], dentroAspas = false;
  const s = texto.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (dentroAspas) {
      if (c === '"') {
        if (s[i + 1] === '"') { campo += '"'; i++; }
        else dentroAspas = false;
      } else campo += c;
    } else if (c === '"') {
      dentroAspas = true;
    } else if (c === ',') {
      linha.push(campo); campo = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      linha.push(campo); campo = '';
      linhas.push(linha); linha = [];
    } else campo += c;
  }
  if (campo !== '' || linha.length) { linha.push(campo); linhas.push(linha); }
  // Linhas em branco viram uma entrada de 1 campo vazio ([""]) — mantidas
  // (não removidas) para que o índice de cada linha bata com o número real
  // no arquivo; quem consome decide se ignora essas entradas.
  return linhas;
}
export function linhaEmBranco(l) {
  return l.length === 1 && l[0].trim() === '';
}

// "10/07/2026" -> "2026-07-10" (ou null se inválida — inclusive datas
// inexistentes como 31/02, verificadas por "ida e volta" pelo calendário).
export function dataParaISO(ddmmaaaa) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec((ddmmaaaa || '').trim());
  if (!m) return null;
  const [, dd, mm, aaaa] = m;
  const d = Number(dd), mo = Number(mm), a = Number(aaaa);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(a, mo - 1, d));
  if (dt.getUTCFullYear() !== a || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return `${aaaa}-${mm}-${dd}`;
}

// Padrão comum a Pix ("Transferência enviada/recebida pelo Pix - X") e a TED
// ("Transferência Enviada/Recebida - X", sem "pelo Pix", maiúscula na direção)
// — case-insensitive porque o Nubank usa as duas capitalizações.
const RE_TRANSFERENCIA = /^Transferência (?:enviada|recebida)(?: pelo Pix)?(?: Saque)? - (.+)$/i;

// Extrai a contraparte e o documento (CNPJ/CPF mascarado) da Descrição.
export function extrairContraparte(descricao) {
  const d = (descricao || '').trim();
  if (d === 'Pagamento de fatura') return { contraparte: 'Nubank — fatura do cartão', documento: null };
  if (/^Aplicação RDB/.test(d)) return { contraparte: 'Nubank — Aplicação RDB', documento: null };
  if (/^Resgate RDB/.test(d)) return { contraparte: 'Nubank — Resgate RDB', documento: null };
  if (/^Transferência de saldo NuInvest/i.test(d)) return { contraparte: 'Nubank — saldo NuInvest', documento: null };
  const deb = /^Compra no débito(?: via NuPay)? - (.+)$/.exec(d);
  if (deb) return { contraparte: deb[1].trim(), documento: null };
  const m = RE_TRANSFERENCIA.exec(d);
  if (!m) return { contraparte: d.slice(0, 60), documento: null };
  let resto = m[1];
  // forma curta: "NOME (Transferência enviada)"
  resto = resto.replace(/\s*\(Transferência (?:enviada|recebida)\)\s*$/i, '');
  const partes = resto.split(' - ');
  const contraparte = partes[0].trim();
  let documento = null;
  for (const p of partes.slice(1)) {
    const t = p.trim();
    if (/^\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}$/.test(t)) { documento = t; break; }       // CNPJ
    if (/^•{3}\.\d{3}\.\d{3}-•{2}$/.test(t)) { documento = t; break; }               // CPF mascarado
  }
  return { contraparte, documento };
}

// Natureza: 'interna' (RDB, pagamento de fatura, saldo NuInvest — movimentação
// entre "bolsos" do próprio usuário dentro do Nubank), 'renda' (entrada) ou
// 'gasto' (saída).
export function derivarNatureza(descricao, valor) {
  const d = (descricao || '').trim();
  if (d === 'Pagamento de fatura'
    || /^Aplicação RDB/.test(d)
    || /^Resgate RDB/.test(d)
    || /^Transferência de saldo NuInvest/i.test(d)
    // Compra de Ações/ETF: dinheiro migrando pra uma posição de investimento,
    // não consumo — mesmo princípio do RDB (achado de 2026-08-16, ao importar
    // extratos de 2025 com bastante atividade na bolsa). O crédito da mesma
    // descrição no mesmo dia (ajuste de preço de execução) também é interna,
    // não renda.
    || /^Compra de Ações/i.test(d)
    || /^Compra de ETF/i.test(d)) return 'interna';
  return valor > 0 ? 'renda' : 'gasto';
}

export function ehSaque(descricao) {
  return /^Transferência enviada pelo Pix Saque\b/i.test((descricao || '').trim());
}

// Parse completo. Retorna { transacoes, erros }.
export function parseExtratoCSV(texto) {
  const transacoes = [], erros = [];
  const linhas = dividirCSV(texto || '');
  if (!linhas.length) return { transacoes, erros: [{ linha: 0, motivo: 'Arquivo vazio' }] };
  const cab = linhas[0].map(c => c.trim());
  const cabecalhoOk = CABECALHO.every((c, i) => cab[i] === c);
  if (!cabecalhoOk) {
    return { transacoes, erros: [{ linha: 1, motivo: `Cabeçalho inesperado: "${cab.join(',')}" — esperado "${CABECALHO.join(',')}". Este arquivo é o extrato da conta Nubank?` }] };
  }
  for (let i = 1; i < linhas.length; i++) {
    const l = linhas[i];
    if (linhaEmBranco(l)) continue;
    if (l.length < 4) { erros.push({ linha: i + 1, motivo: 'Linha com campos faltando' }); continue; }
    const dataISO = dataParaISO(l[0]);
    const valor = Number(l[1]);
    const id = (l[2] || '').trim();
    const descricao = (l[3] || '').trim();
    if (!dataISO) { erros.push({ linha: i + 1, motivo: `Data inválida: "${l[0]}"` }); continue; }
    if (!Number.isFinite(valor) || valor === 0) { erros.push({ linha: i + 1, motivo: `Valor inválido: "${l[1]}"` }); continue; }
    if (!id) { erros.push({ linha: i + 1, motivo: 'Identificador ausente' }); continue; }
    const { contraparte, documento } = extrairContraparte(descricao);
    transacoes.push({
      id,
      data: dataISO,
      mes: dataISO.slice(0, 7),
      valor,
      descricao,
      contraparte,
      documento,
      natureza: derivarNatureza(descricao, valor),
      origem: 'extrato',
      categoria: null,
      categoriaOrigem: null,
    });
  }
  return { transacoes, erros };
}
