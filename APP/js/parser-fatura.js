// Parser da fatura do cartão Nubank (REQ-008 / TASK-003).
// Formato validado em 2026-08-16 com arquivos reais: CSV `date,title,amount`,
// data ISO (AAAA-MM-DD), valor em formato brasileiro ("4.155,22"). Positivo =
// compra (gasto). Negativo (linha "de crédito" na fatura) pode ser de vários
// tipos, cada um com um tratamento diferente:
//   - "Pagamento recebido"            → pagamento da fatura, espelha o
//                                        "Pagamento de fatura" do extrato →
//                                        movimentação interna (não conta 2x)
//   - "Limite convertido em saldo..." → Nubank convertendo limite do cartão em
//                                        saldo na conta (tipo empréstimo) — não
//                                        é renda nova → movimentação interna
//   - Estorno / Desconto Antecipação / outros créditos → abatimento de um
//     gasto (estorno de compra, desconto por pagar parcela adiantado etc.) →
//     tratado como "renda" (mesmo critério já usado para estornos no extrato):
//     não deduz do gasto original linha a linha, mas não distorce o Resultado.
// A fatura não traz identificador único: a chave é derivada de
// data+título+valor+ocorrência, estável entre reimportações.
import { dividirCSV, linhaEmBranco } from './parser-extrato.js';

export const DISPONIVEL = true;

// "4.155,22" -> 4155.22 · "- 557,96" -> -557.96 · "155.22" -> 155.22
// O Nubank exporta o cabeçalho em en-US (`date,title,amount`), então o valor
// pode vir em formato brasileiro (vírgula decimal) OU en-US (ponto decimal).
// O separador é decidido pelo conteúdo; formato ambíguo retorna NaN em vez de
// adivinhar — adivinhar errado multiplicava o gasto por 100 silenciosamente.
export function valorFaturaParaNumero(s) {
  const bruto = String(s ?? '').replace(/\s/g, '');
  if (!bruto) return NaN;

  let limpo;
  if (bruto.includes(',')) {
    // Formato brasileiro: ponto é separador de milhar, vírgula é decimal.
    limpo = bruto.replace(/\./g, '').replace(',', '.');
  } else if (/^-?\d{1,3}(\.\d{3}){2,}$/.test(bruto)) {
    // Dois ou mais grupos de 3 dígitos só podem ser milhar ("1.234.567").
    limpo = bruto.replace(/\./g, '');
  } else if (/^-?\d+\.\d{1,2}$/.test(bruto)) {
    // Ponto seguido de 1-2 dígitos: decimal en-US ("155.22", "12.5").
    limpo = bruto;
  } else if (/^-?\d+$/.test(bruto)) {
    // Inteiro puro.
    limpo = bruto;
  } else {
    // Ambíguo ("1.234" = 1234 em BR ou 1,234 em en-US), notação científica
    // ("1e3"), hex ("0x10") ou lixo. Não adivinhar: a linha vira erro visível.
    return NaN;
  }

  if (!/^-?\d+(\.\d+)?$/.test(limpo)) return NaN;
  return Number(limpo);
}

// "Loja Exemplo - Parcela 2/6" -> { contraparte: "Loja Exemplo", parcela: "2/6" }
export function tituloEParcela(title) {
  const m = /^(.*) - Parcela (\d+\/\d+)$/.exec(title);
  if (m) return { contraparte: m[1].trim(), parcela: m[2] };
  return { contraparte: title.trim(), parcela: null };
}

export function parseFaturaCSV(texto) {
  const transacoes = [], erros = [];
  const linhas = dividirCSV(texto || '');
  if (!linhas.length) return { transacoes, erros: [{ linha: 0, motivo: 'Arquivo vazio' }] };
  const cab = linhas[0].map(c => c.trim().toLowerCase());
  if (!(cab[0] === 'date' && cab[1] === 'title' && cab[2] === 'amount')) {
    return { transacoes, erros: [{ linha: 1, motivo: `Cabeçalho inesperado: "${cab.join(',')}" — esperado "date,title,amount". Este arquivo é a fatura do cartão Nubank?` }] };
  }
  const ocorrencias = new Map();
  for (let i = 1; i < linhas.length; i++) {
    const l = linhas[i];
    if (linhaEmBranco(l)) continue;
    if (l.length < 3) { erros.push({ linha: i + 1, motivo: 'Linha com campos faltando' }); continue; }
    const data = (l[0] || '').trim();
    const titulo = (l[1] || '').trim();
    const bruto = (l[2] || '').trim();
    const quantia = valorFaturaParaNumero(bruto);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) { erros.push({ linha: i + 1, motivo: `Data inválida: "${l[0]}"` }); continue; }
    if (!titulo) { erros.push({ linha: i + 1, motivo: 'Título ausente' }); continue; }
    if (!Number.isFinite(quantia) || quantia === 0) { erros.push({ linha: i + 1, motivo: `Valor inválido: "${l[2]}"` }); continue; }
    const chave = `${data}|${titulo}|${bruto}`;
    const n = ocorrencias.get(chave) || 0;
    ocorrencias.set(chave, n + 1);
    // convenção do app: negativo = saída. Na fatura, positivo = compra.
    const valor = -quantia;
    const pagamento = /^pagamento recebido$/i.test(titulo);
    // "Limite convertido em saldo" tem valor bruto POSITIVO na fatura (aumenta
    // a dívida do cartão, como uma compra) mas é o Nubank convertendo limite
    // em dinheiro na conta — mais parecido com um empréstimo do que um gasto
    // ou uma renda; por isso é checado antes e sempre vira interna, não importa
    // o sinal que o valor assumir depois da inversão abaixo.
    const limiteConvertido = /^limite convertido em saldo/i.test(titulo);
    const { contraparte, parcela } = tituloEParcela(titulo);
    let natureza;
    if (pagamento || limiteConvertido) natureza = 'interna';
    else natureza = valor > 0 ? 'renda' : 'gasto';
    transacoes.push({
      id: `fatura|${chave}|${n}`,
      data,
      mes: data.slice(0, 7),
      valor,
      descricao: `Cartão de crédito - ${titulo}`,
      contraparte: pagamento ? 'Nubank — pagamento de fatura' : (limiteConvertido ? 'Nubank — limite convertido em saldo' : contraparte),
      documento: null,
      parcela,
      natureza,
      origem: 'fatura',
      categoria: null,
      categoriaOrigem: null,
    });
  }
  return { transacoes, erros };
}
