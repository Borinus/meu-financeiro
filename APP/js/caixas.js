// Casamento gasto → caixinha (aba Início "Meta × real"). Puro, sem DOM —
// testável com `node --test`.
//
// COMO PERSONALIZAR: edite CAIXA_POR_LUGAR com os nomes de QUEM/ONDE você
// gasta (aluguel pra uma pessoa específica, clínica do psicólogo, restaurante
// do seu almoço fixo...). Cada entrada é [regex do nome da caixinha, função
// que reconhece a transação]. Crie a caixinha correspondente na aba Meta
// primeiro — se a caixinha não existir, a regra não faz nada.
export const lugar = t => `${t.contraparte || ''} ${t.descricao || ''} ${t.documento || ''}`.toLowerCase();

export const CAIXA_POR_LUGAR = [
  // Exemplos — troque pelo seu caso real, ou apague o que não usa:
  // [/^pai|aluguel/i, t => /nome de quem recebe/.test(lugar(t)) && t.categoria === 'Moradia'],
  // [/psic[oó]log/i, t => /nome do psicólogo/.test(lugar(t))],
  // [/almo[cç]o/i, t => ehAlmoco(t)],
  [/claude|assinatura/i, t => /claude|anthropic/.test(lugar(t))],
  [/youtube/i, t => /youtube/.test(lugar(t))],
  [/spotify/i, t => /spotify/.test(lugar(t))],
  [/cabelo/i, t => /barb|cabel|sal[aã]o/.test(lugar(t))],
  [/manuten|carro/i, t => /oficina|mec[aâ]nic|pneu|auto ?pe[cç]|manuten[cç][aã]o do carro/.test(lugar(t))],
];

export const CAIXA_POR_CATEGORIA = [
  [/farm|rem[eé]dio/i, 'Saúde'],
  [/gasolina/i, 'Transporte'],
  [/educa|facul/i, 'Educação'],
  [/^casa/i, 'Moradia'],
];

// Caixinha Almoço = o restaurante fixo do seu almoço de dia útil (se você tem
// um). Troque o regex pelo nome do lugar onde você costuma almoçar ("Restaurante
// Exemplo" é só um placeholder usado nos testes) — o resto de "comer fora" vira Lazer.
export const LUGAR_ALMOCO = /restaurante exemplo/i;
export function ehAlmoco(t) {
  return t.categoria === 'Alimentação fora' && LUGAR_ALMOCO.test(t.contraparte || '');
}

export function caixaDoGasto(t, lista) {
  for (const [re, pega] of CAIXA_POR_LUGAR) {
    const c = lista.find(x => re.test(x.cat));
    if (c && pega(t)) return c;
  }
  for (const [re, cat] of CAIXA_POR_CATEGORIA) {
    const c = lista.find(x => re.test(x.cat));
    if (c && t.categoria === cat) return c;
  }
  return lista.find(x => /lazer/i.test(x.cat)) || null;
}

// ---------- Lazer: o que é lazer de verdade × o que precisa de marcação ----------
// Gasto que caiu no Lazer só porque não bateu em nenhuma caixinha pode não
// ser lazer de verdade (Pix pra um amigo, mercado avulso, uma ferramenta de
// IA nova). Categorias cuja natureza de consumo já é clara (Lazer, Alimentação
// fora que não é almoço) contam direto. O resto só conta se você marcar no
// app — e essa marca (`lazerMarca`: 'sim'|'nao') fica salva na transação
// (coluna no D1/IndexedDB) e nunca é recalculada; sincroniza como o resto.
export const CATEGORIA_LAZER_CLARA = new Set(['Lazer']);
export function ehForaDeCasa(t) {
  return t.categoria === 'Alimentação fora' && !ehAlmoco(t);
}
export function lazerClaro(t) {
  return CATEGORIA_LAZER_CLARA.has(t.categoria) || ehForaDeCasa(t);
}
// Separa os gastos de uma caixinha Lazer em: claros (sempre contam),
// confirmados (marcados 'sim' por você) e pendentes (ainda sem decisão).
export function separarLazer(gastosDaCaixa) {
  const claros = [], confirmados = [], pendentes = [];
  for (const t of gastosDaCaixa) {
    if (lazerClaro(t)) claros.push(t);
    else if (t.lazerMarca === 'sim') confirmados.push(t);
    else if (t.lazerMarca === 'nao') { /* marcado como "não é" — não entra em nada */ }
    else pendentes.push(t);
  }
  return { claros, confirmados, pendentes };
}
