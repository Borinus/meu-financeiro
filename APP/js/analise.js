// Análise profunda do histórico (aba Cortar). Puro, sem DOM.
//
// Perguntas que responde, nesta ordem:
//  1. Plano × real: quanto o plano diz que eu guardo e quanto guardei de fato
//     (últimos 3 meses completos — a vida atual, com salário e pai).
//  2. De onde vem a diferença: caixinha por caixinha (real − meta). Separa
//     "meta irreal" (gasto essencial que sempre custa mais — ajustar a meta)
//     de "hábito" (gasto livre — dá pra mudar).
//  3. O que tem dentro do Lazer (o balde do gasto livre), mês a mês.
//  4. Comer fora: quantas vezes e quanto por vez, mês a mês.
//  5. Quando gasto: por dia da semana.
//  6. Plano de corte: ações com economia calculada do próprio histórico.
//
// Saúde, terapia, remédio e estudo NUNCA viram ação de corte.

const abs = t => Math.abs(t.valor);
const soma = l => l.reduce((s, t) => s + abs(t), 0);
const r2 = v => Math.round(v * 100) / 100;
const media = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0;
const nome = t => String(t.contraparte || t.descricao || '—')
  .replace(/^IOF de "?/i, '').replace(/"$/, '').replace(/\s*-\s*(NuPay|Parcela.*)$/i, '').trim();
const dow = d => new Date(d + 'T12:00:00').getDay();

export const RE_DELIVERY = /ifood|rappi|aiqfome|delivery|99 ?food|z[eé] delivery/i;
const RE_ESSENCIAL = /pai|eloi|psic|psiq|farm|rem[eé]dio|educa|facul|gasolina|almo[cç]o|manuten|casa|sa[uú]de/i;
const RE_ASSINATURA_IA = /openai|chatgpt/i;

// Grupos dentro do gasto livre (o que cai na caixinha Lazer)
export const GRUPOS_LIVRE = ['Comer fora', 'Delivery', 'Café e lanche', 'Compras', 'Pix p/ pessoas', 'Mercado', 'Apps e IA', 'Saque', 'Impostos e IOF', 'Saídas', 'Outros'];
export function grupoLivre(t, ehAlmoco) {
  const c = t.categoria;
  if (c === 'Alimentação fora' && !ehAlmoco(t)) {
    if (RE_DELIVERY.test(t.contraparte || '')) return 'Delivery';
    return abs(t) < 25 ? 'Café e lanche' : 'Comer fora';
  }
  if (c === 'Compras') return 'Compras';
  if (c === 'Transferências pessoais') return 'Pix p/ pessoas';
  if (c === 'Mercado') return 'Mercado';
  if (c === 'Contas e serviços') return 'Apps e IA';
  if (c === 'Saque') return 'Saque';
  if (c === 'Impostos e taxas') return 'Impostos e IOF';
  if (c === 'Lazer') return 'Saídas';
  return 'Outros';
}

export function mesesCompletos(txs, mesAtual) {
  return [...new Set(txs.map(t => t.mes))].filter(m => m < mesAtual).sort();
}

/**
 * @param txs  transações como o app vê (rateios aplicados)
 * @param o.natureza     t => 'gasto' | 'renda' | 'interna' | 'emprestimo'
 * @param o.ehAlmoco     t => bool
 * @param o.caixaDoGasto (t, caixas) => caixa | null   (caixas = [{cat, meta}])
 * @param o.caixas       [{cat, meta}]
 * @param o.planoGuarda  quanto o plano diz que sobra por mês
 * @param o.planoRenda   renda do plano
 * @param o.mesAtual     'AAAA-MM' (fica fora)
 * @param o.taxaMes      rendimento líquido ao mês (pra "em 10 anos")
 */
export function analisarHistorico(txs, o) {
  const todos = mesesCompletos(txs, o.mesAtual);
  const base = todos.slice(-6);           // 6 meses: padrões e eventos raros
  const rec = todos.slice(-3);            // 3 meses: "hoje"
  const nRec = rec.length || 1;
  const naBase = new Set(base), naRec = new Set(rec);
  const gastoDe = l => l.filter(t => o.natureza(t) === 'gasto' && t.valor < 0);
  const gBase = gastoDe(txs.filter(t => naBase.has(t.mes)));
  const gRec = gBase.filter(t => naRec.has(t.mes));
  const lazer = o.caixas.find(c => /lazer/i.test(c.cat));
  const naCaixa = (t, cat) => { const c = o.caixaDoGasto(t, o.caixas); return c && c.cat === cat; };
  const livre = t => lazer ? naCaixa(t, lazer.cat) : true;

  // 1) plano × real, mês a mês
  const porMes = base.map(m => {
    const doMes = txs.filter(t => t.mes === m);
    const renda = doMes.filter(t => o.natureza(t) === 'renda' && t.valor > 0).reduce((s, t) => s + t.valor, 0);
    const gasto = soma(gastoDe(doMes));
    return { mes: m, renda: r2(renda), gasto: r2(gasto), guardou: r2(renda - gasto) };
  });
  const recMes = porMes.filter(p => naRec.has(p.mes));
  const real = {
    renda: r2(media(recMes.map(p => p.renda))),
    gasto: r2(media(recMes.map(p => p.gasto))),
    guardou: r2(media(recMes.map(p => p.guardou))),
  };
  const gap = r2(o.planoGuarda - real.guardou);

  // 2) de onde vem a diferença
  const ultimoMes = rec[rec.length - 1];
  const desvios = o.caixas.map(c => {
    const doC = gRec.filter(t => naCaixa(t, c.cat));
    const realC = soma(doC) / nRec;
    const noUltimo = soma(doC.filter(t => t.mes === ultimoMes));
    const tipo = /lazer/i.test(c.cat) ? 'habito' : RE_ESSENCIAL.test(c.cat) ? 'meta' : 'habito';
    const voltou = realC > c.meta && noUltimo <= c.meta * 1.05;
    return { nome: c.cat, meta: c.meta, real: r2(realC), dif: r2(realC - c.meta), tipo, voltou };
  }).filter(d => Math.abs(d.dif) >= 30).sort((a, b) => b.dif - a.dif);
  const difRenda = r2(o.planoRenda - real.renda); // positivo = ganhou menos que o plano
  if (Math.abs(difRenda) >= 30) desvios.push({ nome: difRenda < 0 ? 'Renda acima do plano' : 'Renda abaixo do plano', meta: o.planoRenda, real: real.renda, dif: difRenda, tipo: 'renda' });

  // 3) dentro do Lazer (gasto livre), mês a mês
  const lazerMes = base.map(m => {
    const partes = Object.fromEntries(GRUPOS_LIVRE.map(g => [g, 0]));
    for (const t of gBase) if (t.mes === m && livre(t)) partes[grupoLivre(t, o.ehAlmoco)] += abs(t);
    for (const g of GRUPOS_LIVRE) partes[g] = r2(partes[g]);
    return { mes: m, total: r2(Object.values(partes).reduce((a, b) => a + b, 0)), partes };
  });
  const lazerGrupos = GRUPOS_LIVRE.map(g => ({
    grupo: g,
    recente: r2(media(lazerMes.filter(x => naRec.has(x.mes)).map(x => x.partes[g]))),
    antes: r2(media(lazerMes.filter(x => !naRec.has(x.mes)).map(x => x.partes[g]))),
  })).filter(x => x.recente + x.antes > 0.5).sort((a, b) => b.recente - a.recente);

  // 4) comer fora (sem almoço; delivery junto)
  const ehForaRest = t => t.categoria === 'Alimentação fora' && !o.ehAlmoco(t) && abs(t) >= 25;
  const comerFora = base.map(m => {
    const l = gBase.filter(t => t.mes === m && ehForaRest(t));
    return { mes: m, vezes: l.length, total: r2(soma(l)), ticket: r2(l.length ? soma(l) / l.length : 0),
      delivery: r2(soma(l.filter(t => RE_DELIVERY.test(t.contraparte || '')))) };
  });
  const lugaresFora = top(gBase.filter(t => naRec.has(t.mes) && ehForaRest(t)), 5);

  // 5) quando gasto (gasto livre, média por semana, base inteira)
  const semanas = Math.max(1, base.length * 30.4 / 7);
  const semana = [0, 1, 2, 3, 4, 5, 6].map(d => r2(soma(gBase.filter(t => livre(t) && dow(t.data) === d)) / semanas));

  // 6) plano de corte
  const acoes = [];
  const fA = comerFora.filter(x => !naRec.has(x.mes));
  const restR = gRec.filter(t => ehForaRest(t) && !RE_DELIVERY.test(t.contraparte || ''));
  const ticket = restR.length ? soma(restR) / restR.length : 0;
  const vezesRest = restR.length / nRec;
  const alvoVezes = 8; // 2× por semana
  if (vezesRest > alvoVezes + 0.5) {
    acoes.push({ id: 'comer-fora', titulo: 'Comer fora 2× por semana',
      detalhe: `hoje ${fmtN(vezesRest)}× por mês · ${fmt(ticket)} cada · antes ${fmtN(media(fA.map(x => x.vezes)))}×`,
      economia: r2((vezesRest - alvoVezes) * ticket) });
  }
  const deliv = gRec.filter(t => ehForaRest(t) && RE_DELIVERY.test(t.contraparte || ''));
  if (soma(deliv) / nRec >= 60) {
    const tk = soma(deliv) / deliv.length;
    const alvo = Math.min(soma(deliv) / nRec, tk); // 1 pedido por mês
    acoes.push({ id: 'delivery', titulo: 'Delivery 1× por mês',
      detalhe: `hoje ${fmt(soma(deliv) / nRec)}/mês · ${fmt(tk)} por pedido`,
      economia: r2(soma(deliv) / nRec - alvo) });
  }
  const grandes = gBase.filter(t => livre(t) && ['Compras', 'Outros'].includes(t.categoria) && abs(t) >= 200);
  if (grandes.length) {
    const porMesG = soma(grandes) / (base.length || 1);
    const teto = 300;
    const acima = grandes.reduce((s, t) => s + Math.max(0, abs(t) - teto), 0) / (base.length || 1);
    if (acima >= 50) acoes.push({ id: 'compras', titulo: `Compra acima de ${fmt(teto)}: esperar 48 h`,
      detalhe: `${grandes.length} compras em ${base.length} meses · ${fmt(porMesG)}/mês · maior ${fmt(Math.max(...grandes.map(abs)))}`,
      economia: r2(acima * 0.5) });
  }
  const ia = gRec.filter(t => RE_ASSINATURA_IA.test(t.contraparte || ''));
  const temClaude = gRec.some(t => /anthropic|claude/i.test(t.contraparte || ''));
  if (ia.length && temClaude) {
    acoes.push({ id: 'chatgpt', titulo: 'Cancelar ChatGPT (já tem Claude)',
      detalhe: `${fmt(soma(ia) / nRec)}/mês + IOF`, economia: r2(soma(ia) / nRec * 1.04) });
  }
  const ultimo = ultimoMes;
  const spot = gRec.filter(t => t.mes === ultimo && /spotify/i.test(t.contraparte || ''));
  const yt = gRec.filter(t => t.mes === ultimo && /youtube/i.test(t.contraparte || ''));
  if (spot.length && yt.length) acoes.push({ id: 'spotify', titulo: 'Cancelar Spotify (YouTube Music vem no Premium)', detalhe: `${fmt(soma(spot))}/mês`, economia: r2(soma(spot)) });
  const mob = gRec.filter(t => /uber|99app|99 ?pop/i.test(t.contraparte || ''));
  if (soma(mob) / nRec >= 60) acoes.push({ id: 'uber', titulo: 'Metade dos Uber', detalhe: `${fmtN(mob.length / nRec)} corridas/mês · ${fmt(soma(mob) / mob.length)} cada`, economia: r2(soma(mob) / nRec / 2) });
  const cafe = gRec.filter(t => t.categoria === 'Alimentação fora' && !o.ehAlmoco(t) && abs(t) < 25);
  if (soma(cafe) / nRec >= 60) acoes.push({ id: 'cafe', titulo: 'Café e lanche pela metade', detalhe: `${fmtN(cafe.length / nRec)}×/mês · ${fmt(soma(cafe) / cafe.length)} cada`, economia: r2(soma(cafe) / nRec / 2) });
  acoes.sort((a, b) => b.economia - a.economia);

  const taxa = o.taxaMes ?? 0.0071;
  const em10anos = v => r2(v * ((Math.pow(1 + taxa, 120) - 1) / taxa));

  return { base, rec, porMes, real, plano: { guarda: r2(o.planoGuarda), renda: r2(o.planoRenda) }, gap, desvios,
    lazer: { meta: lazer ? lazer.meta : 0, nome: lazer ? lazer.cat : 'Lazer', porMes: lazerMes, grupos: lazerGrupos },
    comerFora, lugaresFora, semana, acoes, em10anos };
}

function top(l, n) {
  const m = new Map();
  for (const t of l) { const k = nome(t); const x = m.get(k) || { nome: k, vezes: 0, total: 0 }; x.vezes++; x.total += abs(t); m.set(k, x); }
  return [...m.values()].sort((a, b) => b.total - a.total).slice(0, n).map(x => ({ ...x, total: r2(x.total) }));
}
const fmt = v => 'R$ ' + Math.round(v).toLocaleString('pt-BR');
const fmtN = v => (Math.round(v * 10) / 10).toLocaleString('pt-BR');
