// Rateio: um gasto que "vale por N meses" é mostrado e somado como N parcelas
// iguais, uma por mês. n > 0: o mês da compra e os SEGUINTES (remédio de 2
// meses). n < 0: o mês do pagamento e os ANTERIORES (pagou 2 parcelas da
// facul num mês só — uma delas era do mês passado). A transação original não
// muda; as parcelas são virtuais. Funções puras — testáveis em Node.

export const PREFIXO_RATEIO = 'rateio::';

export function somarMeses(mes, n) {
  const [a, m] = mes.split('-').map(Number);
  const d = new Date(Date.UTC(a, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

// "2026-12-31" + 2 meses → "2027-02-28" (mantém o dia, limitado ao fim do mês)
export function mesmaDataEm(dataIso, mesNovo) {
  const dia = Number(dataIso.slice(8, 10));
  const [a, m] = mesNovo.split('-').map(Number);
  const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate();
  return `${mesNovo}-${String(Math.min(dia, ultimo)).padStart(2, '0')}`;
}

// lê "rateio::<id>::<n>" (o id pode conter "::"; n pode ser negativo)
export function lerRateios(nomes) {
  const mapa = new Map();
  for (const nome of nomes || []) {
    if (typeof nome !== 'string' || !nome.startsWith(PREFIXO_RATEIO)) continue;
    const partes = nome.slice(PREFIXO_RATEIO.length).split('::');
    const n = Number(partes.pop());
    const id = partes.join('::');
    if (id && Number.isInteger(n) && Math.abs(n) >= 2 && Math.abs(n) <= 24) mapa.set(id, { n, chave: nome });
  }
  return mapa;
}

export function chaveRateio(id, n) {
  return `${PREFIXO_RATEIO}${id}::${n}`;
}

// Assinatura mensal que pulou um mês e cobrou 2 no seguinte (ex.: YouTube:
// nada em out, 2 em nov): a primeira cobrança do mês dobrado passa a contar no
// mês vazio. Só mexe entre meses que existem nos dados. Marca com _rateio
// (mesOrigem = mês em que foi pago) pra tela mostrar "veio de outro mês".
export const PADRAO_ASSINATURA = /youtube|spotify|netflix|claude|anthropic|chatgpt|openai|deezer|prime video|disney|hbo|globoplay/i;

export function realocarAssinaturas(txs, padrao = PADRAO_ASSINATURA) {
  const meses = [...new Set(txs.map(t => t.mes))].sort();
  if (meses.length < 2) return txs;
  const temMes = new Set(meses);
  const grupos = new Map();
  for (const t of txs) {
    if (!(t.valor < 0) || t._rateio) continue;
    const nome = String(t.contraparte || '');
    if (!padrao.test(nome) || /^iof/i.test(nome)) continue;
    const chave = nome.toLowerCase().replace(/\s*-\s*nupay$/, '').trim() + '|' + Math.round(Math.abs(t.valor));
    if (!grupos.has(chave)) grupos.set(chave, []);
    grupos.get(chave).push(t);
  }
  const mover = new Map(); // id → mês novo
  for (const lista of grupos.values()) {
    if (lista.length < 2) continue;
    const porMes = new Map();
    for (const t of lista) porMes.set(t.mes, [...(porMes.get(t.mes) || []), t]);
    const primeiro = lista.map(t => t.mes).sort()[0];
    for (let m = primeiro; m <= meses[meses.length - 1]; m = somarMeses(m, 1)) {
      if (!temMes.has(m) || (porMes.get(m) || []).length) continue;
      const prox = somarMeses(m, 1);
      const doProx = (porMes.get(prox) || []).filter(t => !mover.has(t.id));
      if (doProx.length < 2) continue;
      const t = doProx.sort((a, b) => a.data.localeCompare(b.data))[0];
      mover.set(t.id, m);
      porMes.set(m, [t]);
      porMes.set(prox, doProx.slice(1));
    }
  }
  if (!mover.size) return txs;
  return txs.map(t => {
    const m = mover.get(t.id);
    if (!m) return t;
    return { ...t, mes: m, data: mesmaDataEm(t.data, m),
      _rateio: { de: t.id, k: 0, n: 1, sentido: -1, valorTotal: t.valor, mesOrigem: t.mes, auto: true } };
  });
}

// Troca cada transação rateada pelas suas parcelas. Centavos que sobram da
// divisão vão pra última parcela, pra soma bater exatamente com o original.
export function expandirRateios(txs, rateios) {
  if (!rateios || !rateios.size) return txs;
  const out = [];
  for (const t of txs) {
    const r = rateios.get(t.id);
    if (!r) { out.push(t); continue; }
    const total = Math.abs(r.n);
    const inicio = r.n < 0 ? -(total - 1) : 0;
    const centavos = Math.round(t.valor * 100);
    const parte = Math.trunc(centavos / total);
    for (let k = 0; k < total; k++) {
      const mes = somarMeses(t.mes, inicio + k);
      const valorC = k === total - 1 ? centavos - parte * (total - 1) : parte;
      out.push({
        ...t,
        id: `${t.id}#r${k}`,
        mes,
        data: mes === t.mes ? t.data : mesmaDataEm(t.data, mes),
        valor: valorC / 100,
        _rateio: { de: t.id, k, n: total, sentido: r.n < 0 ? -1 : 1, valorTotal: t.valor, mesOrigem: t.mes },
      });
    }
  }
  return out;
}
