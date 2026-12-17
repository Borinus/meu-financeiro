// Orquestração da interface. Dados nunca saem do navegador (REQ-006).
import * as db from './db.js';
import { caixaDoGasto, ehAlmoco, separarLazer, lazerClaro } from './caixas.js';
import { analisarHistorico, GRUPOS_LIVRE } from './analise.js';
import { projetar, rendMesIpcaMais } from './milhao.js';
import { criarCiclos, datasDeSalario } from './ciclo.js';
import { lerRateios, chaveRateio, expandirRateios, realocarAssinaturas, PREFIXO_RATEIO } from './rateio.js';
import { separarNovas } from './db.js';
import { parseExtratoCSV } from './parser-extrato.js';
import { parseFaturaCSV } from './parser-fatura.js';
import { CATEGORIAS, REGRAS_PADRAO, todasCategorias, aplicarRegras, criarRegraDeCorrecao } from './regras.js';
import * as sync from './sync.js';

const DEMO = new URLSearchParams(location.search).has('demo');
const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const fmtBRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

// ---------- armazenamento (IndexedDB, ou memória no modo demo) ----------
function criarMemStore() {
  let txs = dadosDemo(), regras = [], categorias = [];
  // ?demo&cx: plano fictício com valores redondos, pra testar Meta/Evolução/Simular
  if (new URLSearchParams(location.search).has('cx')) {
    categorias = ['renda::11000', 'caixa::Pai::2000', 'caixa::Fixos::2100', 'caixa::Lazer::1000',
      'patrimonio::Ações::40000', 'patrimonio::Caixinhas::12000'];
  }
  return {
    async listarTransacoes() { return [...txs]; },
    async salvarTransacoes(novasTxs) {
      const { novas, duplicadas } = separarNovas(txs.map(t => t.id), novasTxs);
      txs.push(...novas);
      return { novas: novas.length, duplicadas: duplicadas.length };
    },
    async atualizarTransacao(t) { txs = txs.map(x => x.id === t.id ? t : x); },
    async listarRegras() { return [...regras]; },
    async salvarRegra(r) { regras = [...regras.filter(x => x.id !== r.id), r]; },
    async excluirRegra(id) { regras = regras.filter(x => x.id !== id); },
    async listarCategoriasCustom() { return [...categorias]; },
    async salvarCategoriaCustom(nome) { if (!categorias.includes(nome)) categorias.push(nome); },
    async excluirCategoriaCustom(nome) { categorias = categorias.filter(c => c !== nome); },
    async exportarTudo() { return { app: 'financas', versao: 1, transacoes: txs, regras, categoriasCustom: categorias }; },
    async importarBackup() { throw new Error('Indisponível no modo demonstração.'); },
  };
}

function dadosDemo() {
  // Dados fictícios (somente empresas) para demonstração — nada é salvo.
  const linhas = [
    ['2026-07-01', -842.37, 'SUPERMERCADO ECONOMIA LTDA', 'Mercado'],
    ['2026-07-02', -55.9, 'PADARIA PAO QUENTE', 'Alimentação fora'],
    ['2026-07-03', -120.0, 'POSTO ESTRELA COMBUSTIVEIS', 'Transporte'],
    ['2026-07-05', 6500.0, 'EMPRESA EXEMPLO SA', 'Renda', 'renda'],
    ['2026-07-06', -1500.0, 'IMOBILIARIA HORIZONTE', 'Moradia'],
    ['2026-07-08', -89.9, 'FARMACIA VIDA', 'Saúde'],
    ['2026-07-09', -230.45, 'SUPERMERCADO ECONOMIA LTDA', 'Mercado'],
    ['2026-07-10', -1200.0, 'Nubank — fatura do cartão', 'Movimentações internas', 'interna'],
    ['2026-07-12', -44.9, 'NETFLIX SERVICOS', 'Lazer'],
    ['2026-07-13', -160.0, 'ACADEMIA CORPO EM DIA', null],
    ['2026-07-15', -75.3, 'RESTAURANTE SABOR CASEIRO', 'Alimentação fora'],
    ['2026-07-17', -300.0, 'SAQUE E PAGUE', 'Saque'],
    ['2026-07-19', -129.9, 'VIVO TELEFONIA', 'Contas e serviços'],
    ['2026-07-21', -415.6, 'AMAZON.COM.BR', 'Compras'],
    ['2026-07-24', -62.0, 'PIZZARIA FORNO A LENHA', 'Alimentação fora'],
    ['2026-07-26', -90.03, 'RECEITA FEDERAL', 'Impostos e taxas'],
    ['2026-07-20', 800.0, 'Nubank — Resgate RDB', 'Movimentações internas', 'interna'],
    ['2026-07-28', -1500.0, 'Nubank — Aplicação RDB', 'Movimentações internas', 'interna'],
    ['2026-07-29', -180.0, 'ESCOLA DE IDIOMAS FLUENTE', null],
  ];
  const EH_RDB_DEMO = /^Nubank — (Aplicação|Resgate) RDB$/;
  return linhas.map(([data, valor, contraparte, categoria, natureza], i) => ({
    id: 'demo-' + i,
    data, mes: data.slice(0, 7), valor,
    // as duas linhas de RDB usam o texto real do Nubank (sem prefixo), pra
    // demonstrar o indicador de "puxou/guardou da reserva" corretamente
    descricao: EH_RDB_DEMO.test(contraparte) ? contraparte.replace('Nubank — ', '') : `(demonstração) ${contraparte}`,
    contraparte, documento: null,
    natureza: natureza || (valor > 0 ? 'renda' : 'gasto'),
    origem: 'extrato',
    categoria, categoriaOrigem: categoria ? 'regra' : null,
  }));
}

const store = DEMO ? criarMemStore() : db;

// ---------- estado ----------
const state = {
  txs: [], regras: [], categoriasCustom: [], mes: null, view: 'resumo',
  ordenacao: { campo: 'data', direcao: 'desc' },
  // fila de revisão: maior valor primeiro por padrão (pedido do usuário) — mesmo
  // critério de ordenarTransacoes(), por tamanho da transação, sem sinal.
  ordenacaoRevisar: { campo: 'valor', direcao: 'desc' },
  // filtro de categoria da tabela do mês (Resumo) e da categoria escolhida na aba Evolução
  filtroCategoria: 'Todas as categorias',
  evoCategoria: 'Todas as categorias',
  evoPeriodo: 6, // meses no gráfico de evolução (0 = tudo) — 6m = desde que entrou o salário
};

// Categorias do app + as que o usuário criou (essas ficam só no navegador dele).
function categoriasDisponiveis() {
  return [...todasCategorias(), ...state.categoriasCustom.filter(n =>
    !n.startsWith(PFX_ELA) && !n.startsWith(PREFIXO_RATEIO) && !ehEntradaCaixa(n) && !ehEntradaRenda(n) && !ehEntradaPatrimonio(n))];
}

// ---------- utilitários ----------
const $ = s => document.querySelector(s);
function hE(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}
const SVGNS = 'http://www.w3.org/2000/svg';
function svgE(tag, attrs = {}) {
  const e = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
}
function svgText(str, attrs) {
  const t = svgE('text', attrs);
  t.textContent = str;
  return t;
}
function mesLabel(mes) {
  if (!mes) return '—';
  const [a, m] = mes.split('-');
  return `${MESES[Number(m) - 1]} de ${a}`;
}
function mesesDisponiveis() {
  // meses futuros (só parcelas pagas antes) ficam fora das contas — ver mesesNavegaveis()
  const hoje = mesAtualISO();
  const meses = [...new Set(state.txs.map(t => t.mes))].filter(m => m <= hoje).sort();
  // Mês em andamento (ainda sem renda e com pouquíssimos lançamentos, tipo só
  // a fatura parcial) fica fora da lista até o mês ser fechado/importado —
  // pedido do usuário (2026-12-12: "tira dezembro, não fiz ainda ele").
  const ultimo = meses[meses.length - 1];
  if (ultimo) {
    const doUltimo = state.txs.filter(t => t.mes === ultimo);
    const temRenda = doUltimo.some(t => naturezaEfetiva(t) === 'renda');
    if (!temRenda && doUltimo.length < 10) meses.pop();
  }
  return meses;
}

// Meses do seletor do Início: os disponíveis + meses futuros que só têm
// parcelas pagas antes (ex.: remédio de 2 meses → janeiro aparece "já pago").
function mesesNavegaveis() {
  const meses = mesesDisponiveis();
  const hoje = mesAtualISO();
  const futuros = [...new Set(state.txs.filter(t => t.mes > hoje).map(t => t.mes))].sort()
    .filter(m => state.txs.filter(t => t.mes === m).every(t => t._rateio && t._rateio.mesOrigem !== t.mes));
  return [...meses, ...futuros];
}
// ---------- ciclo do salário ----------
// O "mês" do app vai do dia em que o salário entra até a véspera do próximo
// (ele zera o cartão no dia 10, junto com o salário). Cada lançamento ganha
// `mes` = ciclo e guarda `mesCal` (mês de calendário) — quem grava no banco
// usa `semCiclo()`. Parcelas de rateio (outro mês) continuam no mês delas.
state.ciclos = criarCiclos([]);
function aplicarCiclo(txs) {
  const renda = rendaPlanejadaEu();
  state.ciclos = criarCiclos(datasDeSalario(txs, renda, t => naturezaEfetiva(t) === 'renda'));
  return txs.map(t => {
    if (t._rateio && t._rateio.mesOrigem !== t.mes) return { ...t, mesCal: t.mes }; // parcela movida: fica no mês dela
    let mes = state.ciclos.cicloDe(t.data);
    // Moradia do pai paga até 5 dias ANTES do salário é a do ciclo que começa
    // (ex.: 06/11 pagou o ciclo de 10/11) — senão um ciclo fica com 2 e outro com 0
    if (t.categoria === 'Moradia' && t.valor < 0) {
      const prox = state.ciclos.cicloDe(somaDiasIso(t.data, 5));
      if (prox !== mes) mes = prox;
    }
    return mes === t.mes ? t : { ...t, mesCal: t.mes, mes };
  });
}
function somaDiasIso(iso, n) {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function semCiclo(t) {
  if (!t || !t.mesCal) return t;
  const { mesCal, ...resto } = t;
  return { ...resto, mes: mesCal };
}
// renda do plano DELE (o ciclo é o dele, mesmo olhando o perfil dela)
function rendaPlanejadaEu() {
  const e = state.categoriasCustom.find(n => n.startsWith(PREFIXO_RENDA));
  const v = e ? Number(e.slice(PREFIXO_RENDA.length)) : NaN;
  return Number.isFinite(v) && v > 0 ? v : 0;
}
// "10/12 a 9/1"
function periodoCiclo(mes) {
  const c = state.ciclos;
  const f = iso => `${Number(iso.slice(8, 10))}/${Number(iso.slice(5, 7))}`;
  return `${f(c.inicioDe(mes))} a ${f(c.fimDe(mes))}`;
}

// Mês que o app abre: o atual (ou o último antes dele), nunca um futuro.
function mesPadrao(meses) {
  const hoje = mesAtualISO();
  const ate = meses.filter(m => m <= hoje);
  return ate[ate.length - 1] || meses[meses.length - 1] || null;
}

// A categoria escolhida pelo usuário pode sobrepor a natureza original
// (REQ-005: "movimentações internas fora dos gastos, a menos que o usuário
// decida o contrário") — usada em todo lugar que agrega por natureza.
// Caso especial (revisado em 2026-08-17, pedido do usuário): antes de
// maio/2026 o salário caía primeiro no Bradesco (ou outro banco externo) e
// ele mesmo fazia um Pix pra sua conta Nubank — isso É salário, tem que
// contar como Renda. Já uma movimentação Nubank-para-Nubank (RDB, NuInvest,
// pagamento de fatura, ou uma correção manual avulsa tipo "Crédito em
// conta") é sempre interna, nunca renda. A distinção confiável é a ORIGEM da
// categorização: só uma REGRA do usuário (ex.: "SEU NOME" → Movimentações
// internas) reconhece de forma consistente o padrão "recebido de banco
// externo, mesmo CPF" — regras só existem porque o usuário as criou
// deliberadamente pra esse fim. Uma reclassificação manual avulsa (dropdown
// da tabela, sem virar regra) fica sempre interna — foi exatamente uma
// dessas (R$6.693,85 em maio/2026, "Crédito em conta") que inflou a Renda
// do mês pra R$18,7k com salário real de R$11,5k.
function naturezaEfetiva(t) {
  if (t.categoria === 'Movimentações internas') {
    return t.valor > 0 && t.categoriaOrigem === 'regra' ? 'renda' : 'interna';
  }
  // Empréstimo (dinheiro que ele emprestou e vai receber de volta) fica num
  // meio-termo: não é gasto de consumo nem renda nova — tem linha própria.
  if (t.categoria === 'Empréstimos') return 'emprestimo';
  if (t.categoria === 'Renda') return 'renda';
  return t.natureza;
}

function monthTotals(mes) {
  const doMes = state.txs.filter(t => t.mes === mes);
  const soma = f => doMes.filter(f).reduce((s, t) => s + Math.abs(t.valor), 0);
  return {
    gastos: soma(t => naturezaEfetiva(t) === 'gasto'),
    renda: soma(t => naturezaEfetiva(t) === 'renda'),
  };
}

function resultadoMes(mes) {
  const { gastos, renda } = monthTotals(mes);
  return renda - gastos;
}

// Média do resultado (renda − gastos) do ANO INTEIRO — o mesmo número em
// qualquer mês daquele ano (pedido do usuário: "desde esse ano tem que ter o
// mesmo número ali"). Empréstimo já fica fora dos dois lados.
function mediaResultadoAno(mes) {
  const ano = mes.slice(0, 4);
  const meses = mesesDisponiveis().filter(m => m.slice(0, 4) === ano);
  if (!meses.length) return null;
  return meses.reduce((s, m) => s + resultadoMes(m), 0) / meses.length;
}

// Quanto da Renda do mês veio de autotransferência recebida (regra do
// usuário reconhecendo Pix de banco externo, mesmo CPF — ver naturezaEfetiva)
// — só pra mostrar de forma transparente de onde a renda veio, já que esse
// valor está incluído em monthTotals().renda.
function autotransferenciaRecebida(mes) {
  const doMes = state.txs.filter(t => t.mes === mes && t.valor > 0
    && t.categoria === 'Movimentações internas' && t.categoriaOrigem === 'regra');
  return doMes.reduce((s, t) => s + t.valor, 0);
}

// Soma o resultado (renda − gastos) de todos os meses do mesmo ano de `mes`,
// de janeiro até `mes` (inclusive) — "saldo do ano até agora" pedido pelo usuário.
function saldoAcumuladoAno(mes) {
  const ano = mes.slice(0, 4);
  const doAno = mesesDisponiveis().filter(m => m.slice(0, 4) === ano && m <= mes);
  const total = doAno.reduce((s, m) => s + resultadoMes(m), 0);
  return { meses: doAno, total };
}

const EH_RDB = /^(Aplicação|Resgate) RDB/;

// Quanto entrou/saiu da reserva (RDB) no mês — nunca conta como renda nem
// como gasto (REQ-005); mostrado à parte para ficar transparente que puxar
// da reserva não é "ganhar dinheiro novo" (é mover dinheiro que já era seu).
function movimentoRDB(mes) {
  const doMes = state.txs.filter(t => t.mes === mes && EH_RDB.test(t.descricao));
  const aplicado = doMes.filter(t => t.valor < 0).reduce((s, t) => s + Math.abs(t.valor), 0);
  const resgatado = doMes.filter(t => t.valor > 0).reduce((s, t) => s + t.valor, 0);
  return { aplicado, resgatado, liquido: resgatado - aplicado };
}

// Medição de texto para truncar rótulos do gráfico com reticências reais
// (em vez de deixar o SVG cortar o texto sem aviso).
let _measureCtx = null;
function medirTexto(str, px = 12) {
  if (!_measureCtx) _measureCtx = document.createElement('canvas').getContext('2d');
  _measureCtx.font = `${px}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  return _measureCtx.measureText(str).width;
}
function truncarParaLargura(str, maxW, px = 12) {
  if (medirTexto(str, px) <= maxW) return str;
  let lo = 0, hi = str.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (medirTexto(str.slice(0, mid) + '…', px) <= maxW) lo = mid; else hi = mid - 1;
  }
  return lo > 0 ? str.slice(0, lo) + '…' : '…';
}

// ---------- tooltip ----------
const tip = $('#tooltip');
function showTip(evt, title, rows) {
  tip.replaceChildren();
  if (title) tip.append(hE('div', 'tt-title', title));
  for (const r of rows) {
    const row = hE('div', 'tt-row');
    const key = hE('span', 'tt-key');
    key.style.background = r.cor || 'transparent';
    row.append(key, hE('strong', 'tt-val', r.valor), hE('span', 'tt-lbl', r.rotulo));
    tip.append(row);
  }
  tip.style.display = 'block';
  const pad = 12, rect = tip.getBoundingClientRect();
  let x = evt.clientX + pad, y = evt.clientY + pad;
  if (x + rect.width > innerWidth - 8) x = evt.clientX - rect.width - pad;
  if (y + rect.height > innerHeight - 8) y = evt.clientY - rect.height - pad;
  tip.style.left = x + 'px';
  tip.style.top = y + 'px';
}
function hideTip() { tip.style.display = 'none'; }

// ---------- gráfico: barras horizontais por categoria ----------
function barPath(x, y, w, h) {
  const r = Math.min(4, w, h / 2);
  return `M ${x} ${y} L ${x + w - r} ${y} Q ${x + w} ${y} ${x + w} ${y + r} L ${x + w} ${y + h - r} Q ${x + w} ${y + h} ${x + w - r} ${y + h} L ${x} ${y + h} Z`;
}

// Média mensal de gasto por categoria, contando TODOS os meses com dados (não só
// os meses em que a categoria teve gasto) — pedido do usuário: uma linha
// pontilhada em cada barra do mês, pra comparar com a média geral.
// Gastos ainda sem categoria (pendentes de revisão) entram em "Outros" aqui —
// pedido do usuário, pra não aparecerem como um bloco solto "Sem categoria"
// no gráfico. A fila de Revisar e o KPI continuam contando certo, porque olham
// o campo categoria bruto da transação, não esse agrupamento do gráfico.
function mediaMensalPorCategoria() {
  const porCategoria = new Map();
  const meses = new Set();
  for (const t of state.txs) {
    if (naturezaEfetiva(t) !== 'gasto') continue;
    meses.add(t.mes);
    const cat = t.categoria || 'Outros';
    porCategoria.set(cat, (porCategoria.get(cat) || 0) + Math.abs(t.valor));
  }
  const nMeses = meses.size || 1;
  const medias = new Map();
  for (const [cat, soma] of porCategoria) medias.set(cat, soma / nMeses);
  return medias;
}

// No Início (Meta × real) algumas caixinhas viram UMA barra, só nesta tela —
// a aba Meta continua com as caixinhas separadas. Clicando na barra agrupada,
// abrem embaixo as partes que a compõem. Pedidos dele: "junta remédio,
// psicólogo e psiquiatra" (Saúde) e "junta Claude, YouTube e Spotify"
// (Assinaturas).
const GRUPOS_INICIO = [
  { nome: 'Saúde', re: /^(farm|rem[eé]dio|psic[oó]log|psiq)/i },
  { nome: 'Assinaturas', re: /^(assinatura|claude|youtube|spotify)/i },
];

function agruparInicio(lista) {
  let out = lista;
  for (const { nome, re } of GRUPOS_INICIO) {
    const partes = out.filter(g => re.test(g.cat));
    if (partes.length < 2) continue;
    const resto = out.filter(g => !re.test(g.cat));
    const junto = partes.reduce((a, g) => ({
      cat: nome, meta: a.meta + g.meta, proprio: a.proprio + g.proprio,
      veio: a.veio + g.veio, foi: a.foi + g.foi, itens: [...a.itens, ...g.itens],
    }), { cat: nome, meta: 0, proprio: 0, veio: 0, foi: 0, itens: [] });
    junto.partes = partes;
    resto.push(junto);
    out = resto;
  }
  return out;
}

// Quanto do mês veio do cartão de crédito (origem 'fatura' ou pendente do
// cartão) vs do resto (débito, Pix, boleto — origem 'extrato'). Pedido: "poem
// no início pra aparecer o quanto gastei no cartão e quanto no resto".
function linhaCartaoVsResto(mes) {
  let cartao = 0, resto = 0;
  for (const t of state.txs) {
    if (naturezaEfetiva(t) !== 'gasto' || t.mes !== mes) continue;
    const v = Math.abs(t.valor);
    if (t.origem === 'fatura' || String(t.id || '').startsWith('pluggy-pend|')) cartao += v; else resto += v;
  }
  const total = cartao + resto;
  const wrap = hE('div', 'mb-cartao-resto');
  const pct = total > 0 ? Math.round(cartao / total * 100) : 0;
  wrap.append(hE('div', 'mb-cartao-resto-linha', `Cartão ${fmtBRL.format(cartao)} (${pct}%) · Resto (Pix/débito/boleto) ${fmtBRL.format(resto)}`));
  const barra = hE('div', 'mb-cartao-resto-barra');
  const fatia = hE('div', 'mb-cartao-resto-fatia');
  fatia.style.width = `${total > 0 ? (cartao / total * 100) : 0}%`;
  barra.append(fatia);
  wrap.append(barra);
  return wrap;
}

// Progresso dentro do ciclo atual (do dia 10 ao dia 9, salário a salário):
// quanto já gastou dia a dia, comparado com uma linha reta até a meta total
// (se gastar igualzinho todo dia, chega na meta exatamente no fim do ciclo).
// Pedido: "podia ter um gráfico pra mostrar como tô progredindo, contando a
// partir do dia 10, né, que é onde começa".
function renderProgressoCiclo() {
  const host = $('#chart-progresso');
  if (!host) return;
  host.replaceChildren();
  const ini = state.ciclos.inicioDe(state.mes);
  const fim = state.ciclos.fimDe(state.mes);
  if (!ini || !fim) { $('#prog-sub').textContent = ''; return; }
  const totalDias = Math.round((Date.parse(fim) - Date.parse(ini)) / 864e5) + 1;
  const junto = moraJuntoEm(state.mes);
  const lista = caixinhas().filter(c => !(junto && ehCaixaPai(c))).map(c => ({ cat: c.nome, meta: c.valor }));
  if (junto) lista.push({ cat: 'Casa', meta: calcCasa(lerSim()).voce });
  const metaTotal = lista.reduce((s, c) => s + c.meta, 0);
  const porDia = new Array(totalDias).fill(0);
  for (const t of state.txs) {
    if (t.mes !== state.mes || naturezaEfetiva(t) !== 'gasto') continue;
    const dia = Math.round((Date.parse(t.data) - Date.parse(ini)) / 864e5);
    if (dia >= 0 && dia < totalDias) porDia[dia] += Math.abs(t.valor);
  }
  let acc = 0;
  const pontos = porDia.map((v, i) => { acc += v; return { dia: i, acc }; });
  const hoje = isoDia(new Date());
  const diaHoje = Math.round((Date.parse(hoje) - Date.parse(ini)) / 864e5);
  const emCurso = diaHoje >= 0 && diaHoje < totalDias;
  const gastoAteHoje = emCurso ? pontos[diaHoje].acc : pontos[pontos.length - 1].acc;
  const idealAteHoje = emCurso ? metaTotal * ((diaHoje + 1) / totalDias) : metaTotal;
  const acima = gastoAteHoje > idealAteHoje;
  $('#prog-sub').textContent = emCurso
    ? (acima ? `${fmt0(gastoAteHoje - idealAteHoje)} acima do ritmo` : 'dentro do ritmo')
    : '';

  const W = Math.max(host.clientWidth, 280);
  const H = 190;
  const padL = 8, padR = 8, padT = 14, padB = 22;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const maxV = Math.max(metaTotal, acc, 1);
  const x = i => padL + (totalDias === 1 ? 0 : (i / (totalDias - 1)) * plotW);
  const y = v => padT + plotH - (v / maxV) * plotH;
  const corReal = acima ? 'var(--red)' : 'var(--green)';

  const svg = svgE('svg', {
    width: W, height: H, role: 'img',
    'aria-label': `Progresso do ciclo: gastou ${fmtBRL.format(gastoAteHoje)} de uma meta de ${fmtBRL.format(metaTotal)}`,
  });
  // linha ideal (reta até a meta no fim do ciclo)
  svg.append(svgE('line', {
    x1: x(0), y1: y(0), x2: x(totalDias - 1), y2: y(metaTotal),
    stroke: 'var(--muted)', 'stroke-width': 1.4, 'stroke-dasharray': '4,4',
  }));
  const linhaReal = pontos.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.acc).toFixed(1)}`).join(' ');
  svg.append(svgE('path', { d: linhaReal, fill: 'none', stroke: corReal, 'stroke-width': 2.2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
  if (emCurso) svg.append(svgE('circle', { cx: x(diaHoje), cy: y(gastoAteHoje), r: 4, fill: corReal }));

  const diaDoMes = d => { const dt = new Date(Date.parse(ini) + d * 864e5); return String(dt.getDate()); };
  for (const i of [0, totalDias - 1]) {
    const anchor = i === 0 ? 'start' : 'end';
    svg.append(svgText(`dia ${diaDoMes(i)}`, { x: x(i), y: H - 6, 'text-anchor': anchor, class: 'cat-lbl' }));
  }
  svg.append(svgText(`meta ${fmt0(metaTotal)}`, { x: x(totalDias - 1), y: y(metaTotal) - 6, 'text-anchor': 'end', class: 'cat-lbl' }));
  host.append(svg);
}

function renderChart() {
  const host = $('#chart-cats');
  host.replaceChildren();
  if (ehEla()) return renderChartCats(host);
  const junto = moraJuntoEm(state.mes || '');
  const lista = caixinhas()
    .filter(c => !(junto && ehCaixaPai(c)))
    .map(c => ({ cat: c.nome, meta: c.valor, proprio: 0, veio: 0, foi: 0, itens: [] }));
  if (junto) lista.push({ cat: 'Casa', meta: calcCasa(lerSim()).voce, proprio: 0, veio: 0, foi: 0, itens: [] });
  const fora = { cat: 'Sem caixinha', meta: 0, proprio: 0, veio: 0, foi: 0, itens: [] };
  for (const t of state.txs) {
    if (naturezaEfetiva(t) !== 'gasto') continue;
    const g = caixaDoGasto(t, lista) || fora;
    const v = Math.abs(t.valor);
    if (t.mes === state.mes) {
      g.itens.push(t);
      if (t._rateio && t._rateio.mesOrigem !== t.mes) g.veio += v; else g.proprio += v;
    } else if (t._rateio && t._rateio.mesOrigem === state.mes) {
      g.foi += v; // pago neste mês, mas conta noutro
    }
  }
  // Lazer: só claros + confirmados entram no real da barra; pendentes ficam
  // de fora da soma até ele marcar (pedido: "nem deve aparecer ali embaixo
  // os que tem certeza; os que não, eu marco"). O que entra é dividido em
  // sub-barras por categoria (Alimentação fora, Compras, Lazer, Outros,
  // Transporte…) — pedido: "faz lazer ter suas subcategorias" e depois
  // "separa a % da meta nelas pra eu ver se tô dentro". A meta de cada
  // sub-categoria é a meta do Lazer rateada pela MÉDIA histórica dela (não
  // pelo mês atual, senão a categoria vira "sempre dentro" por construção).
  const lazer = lista.find(g => /lazer/i.test(g.cat));
  let pendentesLazer = [];
  if (lazer) {
    const { claros, confirmados, pendentes } = separarLazer(lazer.itens);
    pendentesLazer = pendentes;
    const contam = new Set([...claros, ...confirmados]);
    lazer.proprio = 0; lazer.veio = 0;
    const porCategoria = new Map();
    for (const t of lazer.itens) {
      if (!contam.has(t)) continue;
      const v = Math.abs(t.valor);
      if (t._rateio && t._rateio.mesOrigem !== t.mes) lazer.veio += v; else lazer.proprio += v;
      const cat = t.categoria || 'Outros';
      if (!porCategoria.has(cat)) porCategoria.set(cat, { cat, meta: 0, proprio: 0, veio: 0, foi: 0 });
      const p = porCategoria.get(cat);
      if (t._rateio && t._rateio.mesOrigem !== t.mes) p.veio += v; else p.proprio += v;
    }
    if (porCategoria.size > 1) {
      const medias = mediaLazerPorCategoria(lista, 4);
      const totalMedia = [...medias.values()].reduce((s, v) => s + v, 0) || 1;
      for (const [cat, p] of porCategoria) p.meta = lazer.meta * ((medias.get(cat) || 0) / totalMedia);
      // categoria sem histórico (apareceu só agora): sem meta própria, não falsamente "zerada"
      const semHistorico = [...porCategoria.values()].filter(p => p.meta <= 0.004);
      if (semHistorico.length) {
        const sobra = lazer.meta - [...porCategoria.values()].reduce((s, p) => s + p.meta, 0);
        const cadaUm = sobra / semHistorico.length;
        for (const p of semHistorico) p.meta = Math.max(0, cadaUm);
      }
      lazer.partes = [...porCategoria.values()];
    }
  }
  let listaFinal = agruparInicio(lista);
  listaFinal.sort((a, b) => b.meta - a.meta);
  if (fora.proprio + fora.veio > 0.004) listaFinal.push(fora);
  const metaTotal = listaFinal.reduce((s, g) => s + g.meta, 0);
  const realTotal = listaFinal.reduce((s, g) => s + g.proprio + g.veio, 0);
  $('#cats-sub').textContent = '';
  host.append(barraMeta({ cat: 'Total do mês', meta: metaTotal, proprio: listaFinal.reduce((s, g) => s + g.proprio, 0), veio: listaFinal.reduce((s, g) => s + g.veio, 0), foi: 0 }, true));
  host.append(linhaCartaoVsResto(state.mes));
  for (const g of listaFinal) {
    host.append(barraMeta(g, false));
    if (/lazer/i.test(g.cat) && pendentesLazer.length) host.append(listaLazerPendente(pendentesLazer));
  }
  if (realTotal <= 0.004 && !metaTotal) host.append(hE('div', 'empty', 'Sem gastos neste mês.'));
}

// Média histórica (últimos N meses completos, sem contar o atual) de cada
// categoria dentro do Lazer, só claros+confirmados. Serve pra ratear a meta
// do Lazer entre as sub-categorias de um jeito que reflita o hábito real
// (não o mês atual — senão toda categoria vira "dentro da meta" por
// construção). Cacheado por mês pra não recalcular a cada toque na barra.
let _cacheMediaLazer = null;
function mediaLazerPorCategoria(listaCaixas, nMeses) {
  if (_cacheMediaLazer && _cacheMediaLazer.mes === state.mes) return _cacheMediaLazer.medias;
  const meses = mesesDisponiveis().filter(m => m < state.mes).slice(-nMeses);
  const soma = new Map();
  if (meses.length) {
    const naBase = new Set(meses);
    for (const t of state.txs) {
      if (!naBase.has(t.mes) || naturezaEfetiva(t) !== 'gasto') continue;
      const g = caixaDoGasto(t, listaCaixas);
      if (!g || !/lazer/i.test(g.cat)) continue;
      if (!lazerClaro(t) && t.lazerMarca !== 'sim') continue;
      const cat = t.categoria || 'Outros';
      soma.set(cat, (soma.get(cat) || 0) + Math.abs(t.valor));
    }
  }
  const medias = new Map([...soma].map(([cat, v]) => [cat, v / meses.length]));
  _cacheMediaLazer = { mes: state.mes, medias };
  return medias;
}

// Gastos que caíram no Lazer sem bater em nenhuma caixinha e sem categoria
// clara (Pix pra pessoa, mercado avulso, "Outros", compra solta…): ele marca
// um por um se é lazer de verdade ou não. A marca fica salva na transação
// (lazerMarca: 'sim'/'nao') pra sempre — não é recalculada a cada abertura.
function listaLazerPendente(pendentes) {
  const wrap = hE('div', 'mb-pendentes');
  wrap.append(hE('div', 'mb-pendentes-titulo', `${pendentes.length} sem certeza — isso é lazer?`));
  const total = pendentes.reduce((s, t) => s + Math.abs(t.valor), 0);
  wrap.append(hE('div', 'mb-pendentes-sub', `${fmtBRL.format(total)} ainda não contam na barra acima`));
  for (const t of pendentes.sort((a, b) => Math.abs(b.valor) - Math.abs(a.valor))) {
    const row = hE('div', 'mb-pend-item');
    const info = hE('div', 'mb-pend-info');
    info.append(hE('span', 'mb-pend-nome', t.contraparte || t.descricao || '—'));
    info.append(hE('span', 'mb-pend-meta', `${diaMes(t.data)} · ${t.categoria || 'Sem categoria'} · ${fmtBRL.format(Math.abs(t.valor))}`));
    row.append(info);
    const acoes = hE('div', 'mb-pend-acoes');
    const marcar = valor => {
      const alvo = (state.txsOriginais || []).find(o => o.id === (t._rateio ? t._rateio.de : t.id)) || semCiclo(t);
      alvo.lazerMarca = valor;
      store.atualizarTransacao(semCiclo(alvo));
      agendarSincronizacao();
      render();
    };
    const simB = hE('button', 'mb-pend-sim', 'É lazer');
    simB.type = 'button';
    simB.addEventListener('click', () => marcar('sim'));
    const naoB = hE('button', 'mb-pend-nao', 'Não é');
    naoB.type = 'button';
    naoB.addEventListener('click', () => marcar('nao'));
    acoes.append(simB, naoB);
    row.append(acoes);
    wrap.append(row);
  }
  return wrap;
}

// Uma barra: o trilho inteiro é a meta; enche com o gasto real (verde até a
// meta, vermelho o que passar). A parte que veio de outro mês (rateio) fica
// listrada. Se passar da meta, a barra cresce e a meta vira um traço.
// Barra de grupo (g.partes preenchido) é clicável: abre embaixo uma barra
// pra cada sub-caixinha que a compõe.
const CHAVE_GRUPO_ABERTO = 'financas_grupo_aberto';
function grupoAberto(nome) {
  try { return JSON.parse(localStorage.getItem(CHAVE_GRUPO_ABERTO) || '{}')[nome] || false; } catch { return false; }
}
function alternarGrupoAberto(nome) {
  let m = {};
  try { m = JSON.parse(localStorage.getItem(CHAVE_GRUPO_ABERTO) || '{}'); } catch { /* ignora */ }
  m[nome] = !m[nome];
  localStorage.setItem(CHAVE_GRUPO_ABERTO, JSON.stringify(m));
}

function barraMeta(g, total) {
  const real = g.proprio + g.veio;
  const escala = Math.max(g.meta, real) || 1;
  const pct = v => (v / escala * 100).toFixed(2) + '%';
  const row = hE('div', 'mb-row' + (total ? ' mb-total' : '') + (g.partes ? ' mb-clicavel' : ''));
  if (g.partes) row.setAttribute('role', 'button');
  const topo = hE('div', 'mb-top');
  const nomeEl = hE('span', 'mb-nome', g.cat);
  if (g.partes) nomeEl.append(hE('i', 'mb-seta' + (grupoAberto(g.cat) ? ' aberta' : ''), '›'));
  topo.append(nomeEl);
  const num = hE('span', 'mb-num ' + (real > g.meta + 0.004 ? 'neg' : ''));
  num.textContent = g.meta > 0 ? `${fmtBRL.format(real)} / ${fmtBRL.format(g.meta)}` : fmtBRL.format(real);
  topo.append(num);
  row.append(topo);
  const trilho = hE('div', 'mb-trilho');
  const dentroProprio = Math.min(g.proprio, g.meta);
  const dentroVeio = Math.min(g.veio, Math.max(0, g.meta - dentroProprio));
  const excesso = Math.max(0, real - g.meta);
  const seg = (cls, v) => { if (v > 0.004) { const s = hE('i', cls); s.style.width = pct(v); trilho.append(s); } };
  seg('mb-ok', dentroProprio);
  seg('mb-veio', dentroVeio);
  seg('mb-over', excesso);
  if (g.meta > 0 && real > g.meta) {
    const traco = hE('b', 'mb-meta');
    traco.style.left = pct(g.meta);
    trilho.append(traco);
  }
  row.append(trilho);
  const notas = [];
  const notaVeio = g.veio > 0.004 ? hE('span', 'veio-txt', `${fmtBRL.format(g.veio)} de outro mês`) : null;
  if (g.foi > 0.004) notas.push(`${fmtBRL.format(g.foi)} pago agora, conta em outro mês`);
  if (g.meta > 0 && real < g.meta) notas.push(`sobra ${fmtBRL.format(g.meta - real)}`);
  if (real > g.meta + 0.004 && g.meta > 0) notas.push(`passou ${fmtBRL.format(real - g.meta)}`);
  if (notas.length || notaVeio) {
    const nota = hE('div', 'mb-nota');
    if (notaVeio) nota.append(notaVeio);
    if (notaVeio && notas.length) nota.append(' · ');
    if (notas.length) nota.append(notas.join(' · '));
    row.append(nota);
  }
  if (g.partes) {
    row.addEventListener('click', () => { alternarGrupoAberto(g.cat); renderChart(); });
    if (grupoAberto(g.cat)) {
      const wrapGrupo = hE('div', 'mb-grupo');
      const sub = hE('div', 'mb-sub');
      for (const p of [...g.partes].sort((a, b) => b.meta - a.meta)) sub.append(barraMeta(p, false));
      wrapGrupo.append(row, sub);
      return wrapGrupo;
    }
  }
  return row;
}

function renderChartCats(host) {
  const doMesTodas = state.txs.filter(t => t.mes === state.mes);
  const doMes = doMesTodas.filter(t => naturezaEfetiva(t) === 'gasto');
  const agg = new Map();
  let total = 0;
  for (const t of doMes) {
    const cat = t.categoria || 'Outros';
    agg.set(cat, (agg.get(cat) || 0) + Math.abs(t.valor));
    total += Math.abs(t.valor);
  }
  $('#cats-sub').textContent = total > 0 ? `Total de gastos: ${fmtBRL.format(total)}` : '';
  if (total <= 0) {
    host.append(hE('div', 'empty', doMesTodas.length
      ? 'Nenhum gasto neste mês (só renda ou movimentações internas).'
      : 'Sem transações neste mês. Importe um extrato na aba Importar.'));
    return;
  }
  const items = [...agg.entries()].map(([c, v]) => ({ c, v })).sort((a, b) => b.v - a.v);
  const medias = mediaMensalPorCategoria();
  const W = Math.max(host.clientWidth, 300);
  const estreito = W < 480;
  const labelW = estreito ? 92 : 128, valueW = estreito ? 100 : 108, rowH = 32, barH = 16;
  const plotX = labelW + 10, plotW = W - plotX - valueW - 4;
  const svg = svgE('svg', { width: W, height: items.length * rowH + 6, role: 'img', 'aria-label': 'Gastos por categoria, com média mensal de cada categoria' });
  // A escala do gráfico precisa caber tanto a maior barra quanto a maior média,
  // senão a linha pontilhada de uma categoria "acima da média" ficaria fora do plot.
  const maxV = Math.max(items[0].v, ...items.map(it => medias.get(it.c) || 0));
  items.forEach((it, i) => {
    const y = i * rowH + (rowH - barH) / 2;
    const pct = Math.round(it.v / total * 100);
    const media = medias.get(it.c) || 0;
    const g = svgE('g', { class: 'hrow', tabindex: 0, role: 'img', 'aria-label': `${it.c}: ${fmtBRL.format(it.v)}, ${pct}% dos gastos, média mensal ${fmtBRL.format(media)}` });
    const rotulo = truncarParaLargura(it.c, labelW - 4);
    const lbl = svgText(rotulo, { x: labelW, y: y + barH / 2 + 4, 'text-anchor': 'end', class: 'cat-lbl' });
    if (rotulo !== it.c) {
      const titleEl = svgE('title');
      titleEl.textContent = it.c;
      lbl.append(titleEl);
    }
    g.append(lbl);
    const w = Math.max(2, plotW * it.v / maxV);
    g.append(svgE('path', { d: barPath(plotX, y, w, barH), class: 'hbar', fill: 'var(--s2)' }));
    g.append(svgText(`${fmtBRL.format(it.v)} · ${pct}%`, { x: plotX + w + 7, y: y + barH / 2 + 4, class: 'val-lbl' }));
    if (media > 0.004) {
      const xMedia = plotX + plotW * media / maxV;
      g.append(svgE('line', { x1: xMedia, y1: y - 3, x2: xMedia, y2: y + barH + 3, class: 'media-linha' }));
    }
    const hit = svgE('rect', { x: 0, y: i * rowH, width: W, height: rowH, fill: 'transparent', class: 'hit' });
    const rows = [{ cor: 'var(--s2)', rotulo: `${pct}% dos gastos`, valor: fmtBRL.format(it.v) }];
    if (media > 0.004) rows.push({ cor: 'var(--ink)', rotulo: it.v >= media ? 'média mensal — você está acima' : 'média mensal — você está abaixo', valor: fmtBRL.format(media) });
    hit.addEventListener('pointermove', e => showTip(e, it.c, rows));
    hit.addEventListener('pointerleave', hideTip);
    hit.addEventListener('pointerdown', e => showTip(e, it.c, rows));
    g.addEventListener('focus', () => {
      const r = hit.getBoundingClientRect();
      showTip({ clientX: r.left + plotX, clientY: r.top + 4 }, it.c, rows);
    });
    g.addEventListener('blur', hideTip);
    g.append(hit);
    svg.append(g);
  });
  host.append(svg);
}

// ---------- gráfico: evolução mês a mês (barras verticais) ----------
// Complementa o gráfico do Resumo: lá é "onde foi o dinheiro DESTE mês", aqui é
// "como esta categoria se comportou ao longo do tempo". Por isso o eixo de
// controle aqui é a categoria, e não o mês.

// Rótulo curto pro eixo X: "jan/26" — mesLabel() não caberia.
function mesCurto(mes) {
  const [a, m] = mes.split('-');
  return `${MESES[Number(m) - 1].slice(0, 3).toLowerCase()}/${a.slice(2)}`;
}

// Valores do eixo Y em forma curta ("12,3 mil"): o valor cheio se sobrepõe
// em tela estreita.
const fmtNum = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
function valorEixo(v) {
  return v >= 1000 ? fmtNum.format(v / 1000) + ' mil' : fmtNum.format(v);
}

// Arredonda o topo da escala pra um número redondo, pra que as linhas de grade
// caiam em valores legíveis em vez de 13.847,32.
// Testa passos "redondos" em três ordens de grandeza e fica com o topo MAIS
// BAIXO que ainda cubra o máximo com 3 a 6 divisões. Fixar o número de divisões
// desperdiçava altura: com máximo de 21.182 o topo ia a 30.000 e a maior barra
// ficava em 70% do gráfico.
function escalaNice(max) {
  if (!(max > 0)) return { topo: 1, passo: 1 };
  const exp = Math.pow(10, Math.floor(Math.log10(max)));
  let melhor = null;
  for (const e of [exp / 10, exp, exp * 10]) {
    for (const mult of [1, 2, 2.5, 5, 10]) {
      const passo = mult * e;
      const n = Math.ceil(max / passo);
      if (n < 3 || n > 6) continue;
      const topo = n * passo;
      if (!melhor || topo < melhor.topo) melhor = { topo, passo };
    }
  }
  return melhor || { topo: max, passo: max / 4 };
}

// Barra vertical com o topo arredondado (a base encosta no eixo).
function barPathV(x, y, w, h) {
  const r = Math.min(4, w / 2, h);
  return `M ${x} ${y + h} L ${x} ${y + r} Q ${x} ${y} ${x + r} ${y} L ${x + w - r} ${y} Q ${x + w} ${y} ${x + w} ${y + r} L ${x + w} ${y + h} Z`;
}

// Mesma convenção do gráfico do Resumo: gasto ainda sem categoria conta como
// "Outros" (decisão já tomada lá, pra não criar um bloco solto "Sem categoria").
const CAT_TODAS = 'Todas as categorias';
// A renda é uma série à parte, nunca somada às de gasto: escolher esta opção
// troca o que o gráfico mede, em vez de acrescentar um valor ao total.
const CAT_RENDA = 'Renda (entradas)';
function categoriaDeGasto(t) { return t.categoria || 'Outros'; }
function categoriasComGasto() {
  const s = new Set();
  for (const t of state.txs) if (naturezaEfetiva(t) === 'gasto') s.add(categoriaDeGasto(t));
  return [...s].sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

// Série de gasto por mês. Mês sem lançamento da categoria entra com ZERO em vez
// de ser omitido: a lacuna é informação ("não gastei nada nesse mês"), e pular a
// barra faria o eixo mentir sobre o intervalo de tempo.
function serieMensal(categoria) {
  const meses = mesesDisponiveis();
  const soma = new Map(meses.map(m => [m, 0]));
  const querRenda = categoria === CAT_RENDA;
  for (const t of state.txs) {
    const nat = naturezaEfetiva(t);
    if (querRenda) {
      if (nat !== 'renda') continue;
    } else {
      if (nat !== 'gasto') continue;
      if (categoria !== CAT_TODAS && categoriaDeGasto(t) !== categoria) continue;
    }
    soma.set(t.mes, (soma.get(t.mes) || 0) + Math.abs(t.valor));
  }
  return meses.map(m => ({ mes: m, valor: soma.get(m) || 0 }));
}

function preencherFiltroEvolucao() {
  const sel = $('#evo-cat');
  const cats = categoriasComGasto();
  // "Renda" só existe como opção se houver alguma entrada nos dados.
  const temRenda = state.txs.some(t => naturezaEfetiva(t) === 'renda');
  const desejado = [CAT_TODAS, ...(temRenda ? [CAT_RENDA] : []), ...cats];
  // se a opção escolhida deixou de existir (recategorizou tudo…), volta pro
  // geral em vez de mostrar um gráfico vazio sem explicação
  if (!desejado.includes(state.evoCategoria)) state.evoCategoria = CAT_TODAS;
  const atual = [...sel.options].map(o => o.value);
  // só reconstrói se mudou — recriar as options a cada render fecharia o
  // dropdown enquanto o usuário estivesse com ele aberto
  if (atual.length !== desejado.length || desejado.some((c, i) => c !== atual[i])) {
    sel.replaceChildren();
    for (const c of desejado) {
      const o = hE('option', null, c);
      o.value = c;
      sel.append(o);
    }
  }
  sel.value = state.evoCategoria;
}

// Escolhe a forma mais informativa do valor que caiba na largura disponível:
// completo -> sem centavos -> abreviado -> nada. Com 7 barras num celular a
// faixa fica em ~38px, onde "R$ 1.647,04" não cabe de jeito nenhum.
function rotuloValor(v, larguraMax) {
  const formas = [
    fmtBRL.format(v),
    'R$ ' + fmtNum.format(Math.round(v)),
    valorEixo(v),
  ];
  for (const f of formas) if (medirTexto(f, 11) <= larguraMax) return f;
  return null;
}

// ---------- projeção: até ter R$ 1 milhão em dinheiro de hoje ----------
// Aporte do mês = salário − caixinhas de gasto, todo mês na caixinha a 100%
// do CDI, líquido de IR. CDI e IPCA seguem o Boletim Focus de 07/12/2026
// (Selic fim de ano − 0,10 p.p. ≈ CDI); depois de 2029 fica no último valor.
// Linha cheia: valor nominal. Tracejada: o mesmo dinheiro em reais de hoje.
const IDADE_HOJE = 23;
const ALVO_PROJ = 1000000;
const IR_LONGO = 0.15; // IR regressivo do RDB/caixinha após 2 anos
const CENARIO_FOCUS = { // ano: [CDI a.a., IPCA a.a.]
  2027: [0.1290, 0.0532],
  2028: [0.1090, 0.0402],
  2029: [0.1040, 0.0400],
};
function taxasDoAno(ano) {
  const anos = Object.keys(CENARIO_FOCUS).map(Number);
  const k = Math.min(Math.max(ano, anos[0]), anos[anos.length - 1]);
  const [cdi, ipca] = CENARIO_FOCUS[k];
  return {
    rendMes: (Math.pow(1 + cdi, 1 / 12) - 1) * (1 - IR_LONGO),
    inflMes: Math.pow(1 + ipca, 1 / 12) - 1,
  };
}
// Ele: "24 anos". Ela: "2031" (não sabemos a idade dela).
function rotuloPonto(k) {
  const ano = new Date().getFullYear() + Math.ceil(k / 12);
  return ehEla() ? String(ano) : `${IDADE_HOJE + k / 12} anos`;
}
function rotuloMilhar(v) {
  return v >= 1e6 ? `R$ ${String(+(v / 1e6).toFixed(2)).replace('.', ',')} mi` : `R$ ${Math.round(v / 1000)} mil`;
}

function renderProjecao() {
  const host = $('#proj-chart');
  const lista = $('#proj-lista');
  if (!host || !lista) return;
  host.replaceChildren();
  lista.replaceChildren();

  const oSep = orcamento(false), oJun = orcamento(true);
  const sim = oJun.s;
  const anoHoje = new Date().getFullYear();
  const base = patrimonioTotal();
  const poupa = (moraJuntoEm(inicioPlano()) ? oJun : oSep).poupa;

  // ponto 0 = hoje; um ponto por mês até passar de R$ 1 mi (teto 40 anos)
  const pontos = [{ mes: `${anoHoje}-12`, rend: base, real: base }];
  let rend = base, deflator = 1;
  for (let k = 1; k <= 480; k++) {
    const a = anoHoje + Math.ceil(k / 12);
    const m = ((k - 1) % 12) + 1;
    const tx = taxasDoAno(a);
    const mesISO = `${a}-${String(m).padStart(2, '0')}`;
    const o = moraJuntoEm(mesISO) ? oJun : oSep;
    const entrada = sim.ativo && mesISO === sim.inicio ? oJun.casa.entrada : 0;
    // aporte em R$ de hoje, reajustado pela inflação (dissídio)
    deflator *= 1 + tx.inflMes;
    rend = rend * (1 + tx.rendMes) + (o.poupa - entrada) * deflator;
    pontos.push({ mes: `${a}-${String(m).padStart(2, '0')}`, rend, real: rend / deflator });
    if (rend / deflator >= ALVO_PROJ && k % 12 === 0) break; // fecha o ano em que chega
  }
  const iMilhao = pontos.findIndex(p => p.real >= ALVO_PROJ);
  const N = pontos.length - 1;
  const fim = pontos[N];

  const kTotal = $('#proj-total');
  const kSub = $('#proj-sub');
  const kMeta = $('#proj-meta');
  if (poupa <= 0 || iMilhao < 0) {
    kTotal.textContent = poupa <= 0 ? '—' : rotuloMilhar(fim.real);
    kTotal.className = 'evo-num neg';
    kSub.textContent = poupa <= 0 ? 'as caixinhas passam do salário' : 'não chega a R$ 1 mi em 40 anos';
    kMeta.textContent = '';
  } else {
    const pM = pontos[iMilhao];
    const idade = IDADE_HOJE + Math.floor(iMilhao / 12);
    const anos = Math.floor(iMilhao / 12), meses = iMilhao % 12;
    kTotal.textContent = ehEla() ? textoPrazo(iMilhao) : `aos ${idade} anos`;
    kTotal.className = 'evo-num pos';
    if (ehEla()) { const mt = $('#mi-titulo'); if (mt) { mt.textContent = kTotal.textContent; $('#mi-sub').textContent = 'seguindo as caixinhas'; } }
    kSub.textContent = `${mesLabel(pM.mes)} · em ${anos} ${anos === 1 ? 'ano' : 'anos'}${meses ? ` e ${meses} ${meses === 1 ? 'mês' : 'meses'}` : ''} · guardando ${fmtBRL.format(poupa)}/mês${!ehEla() && sim.ativo ? ' morando junto' : ''}`;
    kMeta.textContent = `no dia vai estar em ${fmtBRL.format(pM.rend)} (= R$ 1 mi de hoje)`;
    kMeta.className = 'hero-sub';
  }

  // patrimônio de partida (toque pra editar)
  const hostP = $('#patri-lista');
  if (hostP) {
    hostP.replaceChildren();
    for (const it of patrimonio().sort((a, b) => b.valor - a.valor)) {
      const b = hE('button', 'proj-row patri-row');
      b.type = 'button';
      b.append(hE('span', 'evo-mes', it.nome), hE('span', 'evo-num', fmtBRL.format(it.valor)));
      b.addEventListener('click', () => editarPatrimonio(it));
      hostP.append(b);
    }
    $('#patri-total').textContent = fmtBRL.format(base);
  }

  // gráfico
  const W = Math.max(host.clientWidth, 280);
  const H = 200;
  const padL = 8, padR = 8, padT = 14, padB = 26;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const maxV = Math.max(1, ...pontos.map(p => p.rend));
  const minV = Math.min(0, ...pontos.map(p => p.real));
  const span = maxV - minV;
  const x = i => padL + (i / N) * plotW;
  const y = v => padT + plotH - ((v - minV) / span) * plotH;
  const cor = poupa >= 0 ? 'var(--green)' : 'var(--red)';
  const caminho = campo => pontos.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p[campo]).toFixed(1)}`).join(' ');

  const svg = svgE('svg', { width: W, height: H, role: 'img',
    'aria-label': `Patrimônio até R$ 1 milhão: ${fmtBRL.format(fim.rend)} em ${anoHoje + N / 12}` });
  svg.append(svgE('line', { x1: padL, y1: y(0), x2: W - padR, y2: y(0), class: 'evo-zero' }));
  for (let k = 12; k < N; k += 12) {
    svg.append(svgE('line', { x1: x(k), y1: padT, x2: x(k), y2: padT + plotH, stroke: 'var(--line)', 'stroke-width': 1 }));
  }
  // linha do R$ 1 mi
  if (maxV >= ALVO_PROJ) {
    svg.append(svgE('line', { x1: padL, y1: y(ALVO_PROJ), x2: W - padR, y2: y(ALVO_PROJ), stroke: 'var(--muted)', 'stroke-width': 1, 'stroke-dasharray': '2,3' }));
    svg.append(svgText('R$ 1 mi', { x: padL + 2, y: y(ALVO_PROJ) - 4, class: 'cat-lbl' }));
  }
  const linha = caminho('rend');
  svg.append(svgE('path', {
    d: `${linha} L${x(N).toFixed(1)},${y(0).toFixed(1)} L${x(0).toFixed(1)},${y(0).toFixed(1)} Z`,
    fill: cor, 'fill-opacity': '0.12', stroke: 'none',
  }));
  svg.append(svgE('path', { d: caminho('real'), fill: 'none', stroke: 'var(--muted)', 'stroke-width': 1.4, 'stroke-dasharray': '4,4' }));
  svg.append(svgE('path', { d: linha, fill: 'none', stroke: cor, 'stroke-width': 2.2, 'stroke-linecap': 'round' }));
  if (iMilhao >= 0) svg.append(svgE('circle', { cx: x(iMilhao), cy: y(pontos[iMilhao].real), r: 4, fill: 'var(--muted)' }));
  const meio = Math.round(N / 24) * 12;
  for (const i of [0, meio, N]) {
    const anchor = i === 0 ? 'start' : i === N ? 'end' : 'middle';
    const rot = i === 0 ? (ehEla() ? 'hoje' : `${IDADE_HOJE} (hoje)`) : rotuloPonto(i);
    svg.append(svgText(rot, { x: x(i), y: H - 8, 'text-anchor': anchor, class: 'cat-lbl' }));
  }
  for (let k = 0; k <= N; k += 12) {
    const p = pontos[k];
    const linhas = [
      { cor: 's1', rotulo: 'no dia', valor: fmtBRL.format(p.rend) },
      { cor: 'ink', rotulo: 'em R$ de hoje', valor: fmtBRL.format(p.real) },
    ];
    const larg = plotW / Math.max(1, N / 12);
    const hit = svgE('rect', { x: x(k) - larg / 2, y: padT, width: larg, height: plotH, fill: 'transparent' });
    const tit = k === 0 ? 'Hoje' : `${rotuloPonto(k)} · ${mesLabel(p.mes)}`;
    hit.addEventListener('pointermove', e => showTip(e, tit, linhas));
    hit.addEventListener('pointerdown', e => showTip(e, tit, linhas));
    hit.addEventListener('pointerleave', hideTip);
    svg.append(hit);
  }
  host.append(svg);

  // só os marcos (lista curta embaixo do gráfico)
  const marcos = ehEla() ? [24, 60, 120] : [24, 30, 35];
  for (const m of marcos) {
    const k = ehEla() ? m : (m - IDADE_HOJE) * 12;
    if (k < 1 || k > N) continue;
    const p = pontos[k];
    const row = hE('div', 'proj-row');
    row.append(hE('span', 'evo-mes', rotuloPonto(k)));
    const col = hE('span', 'proj-vals');
    col.append(
      hE('span', 'evo-num ' + (p.rend >= 0 ? 'pos' : 'neg'), fmtBRL.format(p.rend)),
      hE('small', 'proj-rend', `hoje: ${fmtBRL.format(p.real)}`),
    );
    row.append(col);
    lista.append(row);
  }
}

function renderEvolucao() {
  // "Evolução" = quanto dinheiro foi se acumulando, mês a mês (resultado do
  // mês somado ao anterior). Empréstimo já fica fora (naturezaEfetiva).
  hideTip();
  const host = $('#chart-evo');
  const lista = $('#evo-lista');
  if (!host || !lista) return;
  host.replaceChildren();
  lista.replaceChildren();

  for (const b of document.querySelectorAll('#evo-periodo button')) {
    b.setAttribute('aria-pressed', String(Number(b.dataset.p) === state.evoPeriodo));
  }

  let meses = mesesDisponiveis();
  if (state.evoPeriodo > 0) meses = meses.slice(-state.evoPeriodo);
  if (!meses.length) {
    host.append(hE('div', 'empty', 'Sem meses fechados ainda.'));
    $('#evo-total').textContent = '—';
    $('#evo-sub').textContent = '';
    return;
  }

  let acc = 0;
  const pontos = meses.map(m => {
    const r = resultadoMes(m);
    acc += r;
    return { mes: m, mesRes: r, acc };
  });
  const total = acc;
  const kTotal = $('#evo-total');
  kTotal.textContent = (total < 0 ? '−' : '+') + fmtBRL.format(Math.abs(total));
  kTotal.className = 'hero-val ' + (total >= 0 ? 'pos' : 'neg');
  const mediaMes = total / pontos.length;
  $('#evo-sub').textContent =
    `${mesCurto(meses[0])} a ${mesCurto(meses[meses.length - 1])} · média ${mediaMes < 0 ? '−' : '+'}${fmtBRL.format(Math.abs(mediaMes))}/mês`;

  // ---- gráfico: área subindo ----
  const W = Math.max(host.clientWidth, 280);
  const H = 210;
  const padL = 8, padR = 8, padT = 18, padB = 26;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const vals = pontos.map(p => p.acc);
  const maxV = Math.max(0, ...vals), minV = Math.min(0, ...vals);
  const span = (maxV - minV) || 1;
  const x = i => padL + (pontos.length === 1 ? plotW / 2 : (i / (pontos.length - 1)) * plotW);
  const y = v => padT + plotH - ((v - minV) / span) * plotH;
  const cor = total >= 0 ? 'var(--green)' : 'var(--red)';

  const svg = svgE('svg', {
    width: W, height: H, role: 'img',
    'aria-label': `Dinheiro acumulado de ${mesLabel(meses[0])} a ${mesLabel(meses[meses.length - 1])}: ${fmtBRL.format(total)}`,
  });
  // linha do zero
  svg.append(svgE('line', { x1: padL, y1: y(0), x2: W - padR, y2: y(0), class: 'evo-zero' }));

  const linha = pontos.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.acc).toFixed(1)}`).join(' ');
  const area = `${linha} L${x(pontos.length - 1).toFixed(1)},${y(0).toFixed(1)} L${x(0).toFixed(1)},${y(0).toFixed(1)} Z`;
  svg.append(svgE('path', { d: area, fill: cor, 'fill-opacity': '0.12', stroke: 'none' }));
  svg.append(svgE('path', { d: linha, fill: 'none', stroke: cor, 'stroke-width': 2.2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));

  // rótulos de mês: primeiro, meio e último (no celular não cabe todos)
  const idxRot = new Set([0, Math.floor((pontos.length - 1) / 2), pontos.length - 1]);
  pontos.forEach((p, i) => {
    if (idxRot.has(i)) {
      const anchor = i === 0 ? 'start' : i === pontos.length - 1 ? 'end' : 'middle';
      svg.append(svgText(mesCurto(p.mes), { x: x(i), y: H - 8, 'text-anchor': anchor, class: 'cat-lbl' }));
    }
  });
  // valor final em destaque
  const ult = pontos[pontos.length - 1];
  svg.append(svgE('circle', { cx: x(pontos.length - 1), cy: y(ult.acc), r: 4, fill: cor }));

  // área sensível por mês (toque mostra o valor)
  const faixa = plotW / Math.max(1, pontos.length - 1);
  pontos.forEach((p, i) => {
    const linhas = [
      { cor: total >= 0 ? 's1' : 's2', rotulo: 'acumulado', valor: fmtBRL.format(p.acc) },
      { cor: 'ink', rotulo: 'no mês', valor: (p.mesRes < 0 ? '−' : '+') + fmtBRL.format(Math.abs(p.mesRes)) },
    ];
    const hit = svgE('rect', {
      x: x(i) - faixa / 2, y: padT, width: Math.max(faixa, 12), height: plotH, fill: 'transparent',
    });
    hit.addEventListener('pointermove', e => showTip(e, mesLabel(p.mes), linhas));
    hit.addEventListener('pointerdown', e => showTip(e, mesLabel(p.mes), linhas));
    hit.addEventListener('pointerleave', hideTip);
    svg.append(hit);
  });
  host.append(svg);

  // ---- lista mês a mês (mais recente primeiro) ----
  const maxAbs = Math.max(...pontos.map(p => Math.abs(p.mesRes)), 1);
  for (const p of [...pontos].reverse()) {
    const row = hE('div', 'evo-row');
    row.append(hE('span', 'evo-mes', mesLabel(p.mes)));
    const barra = hE('span', 'evo-barra');
    const fill = hE('span', 'evo-barra-fill ' + (p.mesRes >= 0 ? 'pos-bg' : 'neg-bg'));
    fill.style.width = `${Math.max(3, (Math.abs(p.mesRes) / maxAbs) * 100)}%`;
    barra.append(fill);
    row.append(barra);
    row.append(hE('span', 'evo-num ' + (p.mesRes >= 0 ? 'pos' : 'neg'),
      (p.mesRes < 0 ? '−' : '+') + fmtBRL.format(Math.abs(p.mesRes))));
    lista.append(row);
  }
}

// ---------- KPIs ----------
function renderKpis() {
  const doMes = state.txs.filter(t => t.mes === state.mes);
  const { gastos, renda } = monthTotals(state.mes);
  const autoRecebida = autotransferenciaRecebida(state.mes);
  // outras movimentações internas, sem contar RDB de novo (ele tem a própria linha)
  const outrasInternas = doMes.filter(t => naturezaEfetiva(t) === 'interna' && !EH_RDB.test(t.descricao)).length;
  const semCat = doMes.filter(t => t.natureza === 'gasto' && !t.categoria).length;
  $('#kpi-gastos').textContent = fmtBRL.format(gastos);
  $('#kpi-renda').textContent = fmtBRL.format(renda);
  const res = renda - gastos;
  const kr = $('#kpi-resultado');
  kr.textContent = (res < 0 ? '−' : '+') + fmtBRL.format(Math.abs(res));
  kr.classList.toggle('neg', res < 0);
  kr.classList.toggle('pos', res >= 0);

  // Resultado médio do ano, embaixo do resultado do mês.
  const kMedia = $('#kpi-media-ano');
  if (kMedia) {
    const media = mediaResultadoAno(state.mes);
    if (media == null) { kMedia.textContent = ''; }
    else {
      kMedia.textContent = `média do ano ${media < 0 ? '−' : '+'}${fmtBRL.format(Math.abs(media))}`;
      kMedia.classList.toggle('neg', media < 0);
      kMedia.classList.toggle('pos', media >= 0);
    }
  }

  // Empréstimo: dinheiro que saiu pra alguém devolver — fora do gasto e da renda.
  const emprestado = doMes
    .filter(t => naturezaEfetiva(t) === 'emprestimo')
    .reduce((s, t) => s + Math.abs(t.valor), 0);
  const kEmprestimo = $('#kpi-emprestimo');
  if (emprestado > 0.004) {
    kEmprestimo.textContent = `Emprestou ${fmtBRL.format(emprestado)} este mês — não conta como gasto (a receber)`;
    kEmprestimo.hidden = false;
  } else {
    kEmprestimo.hidden = true;
  }

  const rdb = movimentoRDB(state.mes);
  const kRdb = $('#kpi-rdb');
  if (rdb.liquido > 0.004) {
    kRdb.textContent = `Puxou ${fmtBRL.format(rdb.liquido)} da reserva (RDB) este mês — não conta como renda`;
    kRdb.hidden = false;
  } else if (rdb.liquido < -0.004) {
    kRdb.textContent = `Guardou ${fmtBRL.format(Math.abs(rdb.liquido))} na reserva (RDB) este mês — não conta como gasto`;
    kRdb.hidden = false;
  } else {
    kRdb.hidden = true;
  }
  const kAutotransf = $('#kpi-autotransf');
  if (autoRecebida > 0.004) {
    kAutotransf.textContent = `inclui ${fmtBRL.format(autoRecebida)} recebido de você mesmo (outro banco)`;
    kAutotransf.hidden = false;
  } else {
    kAutotransf.hidden = true;
  }
  $('#kpi-interna').textContent = outrasInternas ? `${outrasInternas} outra(s) movimentação(ões) interna(s) fora da conta` : '';
  $('#kpi-sem-cat').textContent = String(semCat);
  // Tile "Sem categoria" só aparece quando tem algo pra revisar.
  const tileRevisar = $('#tile-revisar');
  if (tileRevisar) tileRevisar.hidden = semCat === 0;

  const ano = state.mes.slice(0, 4);
  const { meses: mesesDoAno, total: sAno } = saldoAcumuladoAno(state.mes);
  const kAno = $('#kpi-saldo-ano');
  kAno.textContent = (sAno < 0 ? '−' : '+') + fmtBRL.format(Math.abs(sAno));
  kAno.classList.toggle('neg', sAno < 0);
  kAno.classList.toggle('pos', sAno >= 0);
  $('#kpi-saldo-ano-obs').textContent = `${ano} · soma de ${mesesDoAno.length} ${mesesDoAno.length === 1 ? 'mês' : 'meses'}`;

  // Evolução mensal (REQ-002): comparação com o mês anterior, quando existir.
  const meses = mesesDisponiveis();
  const iAtual = meses.indexOf(state.mes);
  const mesAnterior = iAtual > 0 ? meses[iAtual - 1] : null;
  const kd = $('#kpi-delta');
  if (mesAnterior) {
    const resAnt = resultadoMes(mesAnterior);
    const diff = res - resAnt;
    kd.textContent = `${diff >= 0 ? '▲' : '▼'} ${fmtBRL.format(Math.abs(diff))} vs. ${mesLabel(mesAnterior)}`;
    kd.classList.toggle('pos', diff >= 0);
    kd.classList.toggle('neg', diff < 0);
    kd.hidden = false;
  } else {
    kd.hidden = true;
  }
}

// ---------- tabela de transações ----------
function selectCategoria(tx) {
  const sel = hE('select', 'cat-sel');
  sel.setAttribute('aria-label', `Categoria de ${tx.contraparte}`);
  const optNull = hE('option', null, '— sem categoria —');
  optNull.value = '';
  sel.append(optNull);
  for (const c of categoriasDisponiveis()) {
    const o = hE('option', null, c);
    o.value = c;
    sel.append(o);
  }
  sel.value = tx.categoria || '';
  sel.addEventListener('change', async () => {
    const alvo = (state.txsOriginais || []).find(o => o.id === (tx._rateio ? tx._rateio.de : tx.id)) || semCiclo(tx);
    alvo.categoria = sel.value || null;
    alvo.categoriaOrigem = sel.value ? 'manual' : null;
    await store.atualizarTransacao(semCiclo(alvo));
    await recarregar(true);
    agendarSincronizacao();
  });
  return sel;
}

// Gasto que se repete a cada N meses é dividido sozinho em N (ex.: psiquiatra
// mês sim, mês não: R$ 150 vira 75 neste mês + 75 no próximo, em laranja).
// Divisão manual no botão "dividir em meses" sempre ganha.
const RATEIO_AUTO = [[/caxiasmed|28\.?237\.?580/i, 2]]; // psiquiatra, mês sim mês não
function rateiosComAuto(txs, nomes) {
  const mapa = lerRateios(nomes);
  for (const t of txs) {
    if (!(t.valor < 0) || mapa.has(t.id)) continue;
    const regra = RATEIO_AUTO.find(([re]) => re.test(`${t.contraparte || ''} ${t.documento || ''}`));
    if (regra) mapa.set(t.id, { n: regra[1], chave: null });
  }
  return mapa;
}

// "Vale por N meses": divide um gasto (ex.: remédio de 2 meses) igualmente
// entre o mês da compra e os seguintes. Guardado como "rateio::<id>::<n>" na
// tabela de categorias (sincroniza entre aparelhos sem mexer na transação).
async function escolherRateio(t) {
  const id = t._rateio ? t._rateio.de : t.id;
  const atual = t._rateio ? t._rateio.n : 1;
  const total = Math.abs(t._rateio ? t._rateio.valorTotal : t.valor);
  const atualSinal = t._rateio ? t._rateio.n * t._rateio.sentido : 1;
  const txt = prompt(`${t.contraparte} — ${fmtBRL.format(total)}\n\n2 = este mês e o próximo\n-2 = o mês passado e este (ex.: pagou 2 parcelas juntas)\n1 = só este mês`, String(atualSinal));
  if (txt == null) return;
  const n = Math.round(Number(String(txt).replace(',', '.')));
  if (!Number.isFinite(n) || n === 0 || Math.abs(n) > 24 || n === atualSinal) return;
  for (const antiga of state.categoriasCustom.filter(c => c.startsWith(`${PREFIXO_RATEIO}${id}::`))) {
    await store.excluirCategoriaCustom(antiga);
  }
  if (Math.abs(n) >= 2) await store.salvarCategoriaCustom(chaveRateio(id, n));
  await recarregar(true);
  agendarSincronizacao();
}

function ordenarTransacoes(rows, ordenacao = state.ordenacao) {
  const { campo, direcao } = ordenacao;
  const sinal = direcao === 'asc' ? 1 : -1;
  // Valor ordena pelo tamanho da transação (sem sinal) — R$ 12.000, −R$ 11.000,
  // R$ 10.000 nessa ordem ao ordenar do maior para o menor, por exemplo.
  const cmp = campo === 'valor'
    ? (a, b) => (Math.abs(a.valor) - Math.abs(b.valor)) * sinal
    : (a, b) => a.data.localeCompare(b.data) * sinal;
  return [...rows].sort((a, b) => cmp(a, b) || a.id.localeCompare(b.id));
}

function atualizarSetasOrdenacao(seletor, ordenacao) {
  for (const btn of document.querySelectorAll(seletor)) {
    const ativo = btn.dataset.campo === ordenacao.campo;
    btn.classList.toggle('ativo', ativo);
    btn.querySelector('.arrow').textContent = ordenacao.direcao === 'asc' ? '▴' : '▾';
    btn.setAttribute('aria-sort', ativo ? (ordenacao.direcao === 'asc' ? 'ascending' : 'descending') : 'none');
  }
}

// Filtro de categoria da tabela do mês. "Sem categoria" é opção de primeira
// classe: é o filtro mais útil do conjunto, porque leva direto ao que falta
// revisar sem sair do contexto do mês.
const CAT_SEM = 'Sem categoria';

function passaFiltroCategoria(t) {
  const f = state.filtroCategoria;
  if (f === CAT_TODAS) return true;
  if (f === CAT_SEM) return !t.categoria;
  return t.categoria === f;
}

function preencherFiltroTabela(todas) {
  const sel = $('#tx-filtro-cat');
  const presentes = [...new Set(todas.map(t => t.categoria).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const desejado = [
    CAT_TODAS,
    ...(todas.some(t => !t.categoria) ? [CAT_SEM] : []),
    ...presentes,
  ];
  // Mantém a seleção mesmo que ela não exista NESTE mês: ao navegar entre meses
  // o filtro continua valendo, e a tabela vazia é resposta ("não gastei nisso"),
  // não erro.
  if (!desejado.includes(state.filtroCategoria)) desejado.push(state.filtroCategoria);

  const atual = [...sel.options].map(o => o.value);
  if (atual.length !== desejado.length || desejado.some((c, i) => c !== atual[i])) {
    sel.replaceChildren();
    for (const c of desejado) {
      const o = hE('option', null, c);
      o.value = c;
      sel.append(o);
    }
  }
  sel.value = state.filtroCategoria;
}

function renderTabela() {
  const tbody = $('#tbl-tx tbody');
  tbody.replaceChildren();
  atualizarSetasOrdenacao('.th-sort', state.ordenacao);
  const todas = state.txs.filter(t => t.mes === state.mes && naturezaEfetiva(t) !== 'interna');
  preencherFiltroTabela(todas);
  const rows = ordenarTransacoes(todas.filter(passaFiltroCategoria));

  const filtrando = state.filtroCategoria !== CAT_TODAS;
  const gastos = rows.filter(t => naturezaEfetiva(t) === 'gasto')
    .reduce((soma, t) => soma + Math.abs(t.valor), 0);
  const partes = [];
  if (todas.length) {
    partes.push(filtrando ? `${rows.length} de ${todas.length} transação(ões)` : `${rows.length} transação(ões)`);
    if (filtrando && gastos > 0.004) partes.push(`gastos ${fmtBRL.format(gastos)}`);
  }
  $('#tx-count').textContent = partes.join(' · ');

  if (!rows.length) {
    const tr = hE('tr');
    const td = hE('td', 'empty', filtrando && todas.length
      ? `Nenhuma transação em "${state.filtroCategoria}" neste mês.`
      : 'Nenhuma transação neste mês (só movimentações internas, se houver).');
    td.colSpan = 4;
    tr.append(td);
    tbody.append(tr);
    return;
  }
  for (const t of rows) {
    const tr = hE('tr');
    tr.append(hE('td', 'date-td', t.data.slice(8, 10) + '/' + t.data.slice(5, 7)));
    const tdd = hE('td');
    tdd.append(hE('div', 'desc-main', t.contraparte));
    if (t.descricao && t.descricao !== t.contraparte) tdd.append(hE('div', 'desc-sub', t.descricao));
    if (naturezaEfetiva(t) === 'gasto' && t._rateio && t._rateio.auto) {
      tdd.append(hE('span', 'rateio-btn ativo veio', `pago em ${MESES[Number(t._rateio.mesOrigem.slice(5)) - 1]}, conta aqui`));
    } else if (naturezaEfetiva(t) === 'gasto') {
      const b = hE('button', 'rateio-btn', t._rateio
        ? `${t._rateio.k + 1}/${t._rateio.n} de ${fmtBRL.format(Math.abs(t._rateio.valorTotal))}`
          + (t._rateio.mesOrigem !== t.mes ? ` · pago em ${MESES[Number(t._rateio.mesOrigem.slice(5)) - 1]}` : '')
        : 'dividir em meses');
      b.type = 'button';
      if (t._rateio) b.classList.add('ativo');
      if (t._rateio && t._rateio.mesOrigem !== t.mes) b.classList.add('veio');
      b.addEventListener('click', () => escolherRateio(t));
      tdd.append(b);
    }
    tr.append(tdd);
    const tdc = hE('td');
    tdc.append(selectCategoria(t));
    tr.append(tdc);
    const nat = naturezaEfetiva(t);
    const sinal = nat === 'renda' ? '+' : '−';
    const veioDeOutro = !!(t._rateio && t._rateio.mesOrigem !== t.mes);
    const cor = veioDeOutro ? 'veio-txt' : nat === 'renda' ? 'pos' : (nat === 'gasto' ? 'neg' : '');
    tr.append(hE('td', ('num ' + cor).trim(), sinal + fmtBRL.format(Math.abs(t.valor))));
    if (veioDeOutro) tr.classList.add('tr-veio');
    tbody.append(tr);
  }
}

// ---------- importação ----------
async function processarArquivo(file) {
  const out = $('#import-result');
  out.replaceChildren();
  let texto;
  try { texto = await file.text(); }
  catch { out.append(hE('div', 'aviso', 'Não foi possível ler o arquivo.')); return; }
  // detecta o tipo pelo cabeçalho: extrato (Data,Valor,…) ou fatura (date,title,amount)
  const cabeca = texto.replace(/^﻿/, '').split(/\r?\n/, 1)[0].trim().toLowerCase();
  const ehFatura = cabeca.startsWith('date,title,amount');
  const { transacoes, erros } = ehFatura ? parseFaturaCSV(texto) : parseExtratoCSV(texto);
  if (!transacoes.length) {
    const box = hE('div', 'aviso');
    box.append(hE('strong', null, 'Nada importado. '));
    box.append(document.createTextNode(erros[0] ? erros[0].motivo : 'Arquivo sem transações.'));
    out.append(box);
    return;
  }
  for (const t of transacoes) {
    const { categoria, origem } = aplicarRegras(t, state.regras);
    t.categoria = categoria;
    t.categoriaOrigem = origem;
  }
  let res;
  try {
    res = await store.salvarTransacoes(transacoes);
  } catch (err) {
    out.append(hE('div', 'aviso', 'Não foi possível salvar no navegador: ' + err.message + ' (verifique se há espaço de armazenamento disponível ou se o navegador está em modo privado).'));
    return;
  }
  await recarregar(false);
  agendarSincronizacao();
  const meses = [...new Set(transacoes.map(t => t.mes))].sort();
  state.mes = meses[meses.length - 1];
  // "sem categoria" contado no estado já recarregado (reflete o que está no
  // banco agora, não o lote reparseado — evita contar transações que já
  // estavam categorizadas de uma importação anterior).
  const idsDoLote = new Set(transacoes.map(t => t.id));
  const semCat = state.txs.filter(t => idsDoLote.has(t.id) && t.natureza === 'gasto' && !t.categoria).length;
  const box = hE('div', 'card');
  box.append(hE('h2', null, `Importação concluída — ${ehFatura ? 'fatura do cartão' : 'extrato da conta'}`));
  const ul = hE('ul');
  ul.append(hE('li', null, `${res.novas} transação(ões) nova(s) importada(s)`));
  if (res.duplicadas) ul.append(hE('li', null, `${res.duplicadas} já existiam e foram ignoradas (sem duplicar)`));
  if (erros.length) ul.append(hE('li', null, `${erros.length} linha(s) com problema: ${erros.map(e => `linha ${e.linha} (${e.motivo})`).join('; ')}`));
  ul.append(hE('li', null, semCat ? `${semCat} gasto(s) sem categoria — revise na aba Revisar` : 'Todos os gastos foram categorizados automaticamente'));
  box.append(ul);
  const p = hE('p');
  const btn = hE('button', 'primary', semCat ? 'Revisar agora' : 'Ver o resumo');
  btn.addEventListener('click', () => mostrarView(semCat ? 'revisar' : 'resumo'));
  p.append(btn);
  box.append(p);
  out.append(box);
  render();
}

function ligarImportacao() {
  const dz = $('#dropzone');
  $('#btn-arquivo').addEventListener('click', () => $('#input-arquivo').click());
  $('#input-arquivo').addEventListener('change', e => {
    if (e.target.files[0]) processarArquivo(e.target.files[0]);
    e.target.value = '';
  });
  dz.addEventListener('dragover', e => { e.preventDefault(); dz.classList.add('ativo'); });
  dz.addEventListener('dragleave', () => dz.classList.remove('ativo'));
  dz.addEventListener('drop', e => {
    e.preventDefault();
    dz.classList.remove('ativo');
    if (e.dataTransfer.files[0]) processarArquivo(e.dataTransfer.files[0]);
  });
}

// ---------- revisão ----------
async function reaplicarRegras() {
  let mudou = false;
  for (const t of (state.txsOriginais || state.txs)) {
    if (t.categoria) continue;
    const { categoria, origem } = aplicarRegras(t, state.regras);
    if (categoria) {
      t.categoria = categoria;
      t.categoriaOrigem = origem;
      await store.atualizarTransacao(t);
      mudou = true;
    }
  }
  return mudou;
}

function renderRevisar() {
  const host = $('#rev-lista');
  host.replaceChildren();
  atualizarSetasOrdenacao('.rev-sort', state.ordenacaoRevisar);
  const fila = ordenarTransacoes(
    (state.txsOriginais || state.txs).filter(t => t.natureza === 'gasto' && !t.categoria),
    state.ordenacaoRevisar,
  );
  const rc = $('#rev-count');
  if (rc) rc.textContent = fila.length ? String(fila.length) : '';
  if (!fila.length) {
    host.append(hE('div', 'empty', 'Tudo categorizado! Nenhuma transação pendente.'));
    return;
  }
  for (const t of fila) {
    const row = hE('div', 'rev-row');
    const info = hE('div', 'rev-info');
    info.append(hE('div', 'desc-main', `${t.contraparte} · ${fmtBRL.format(Math.abs(t.valor))}`));
    info.append(hE('div', 'desc-sub', `${t.data.slice(8, 10)}/${t.data.slice(5, 7)}/${t.data.slice(0, 4)} — ${t.descricao}`));
    row.append(info);
    const acts = hE('div', 'rev-acts');
    const sel = hE('select', 'cat-sel');
    sel.setAttribute('aria-label', `Categoria para ${t.contraparte}`);
    const opt0 = hE('option', null, 'Escolha a categoria…');
    opt0.value = '';
    sel.append(opt0);
    for (const c of [...CATEGORIAS.gastos, ...state.categoriasCustom]) {
      const o = hE('option', null, c);
      o.value = c;
      sel.append(o);
    }
    const chk = hE('label', 'chk');
    const cb = hE('input');
    cb.type = 'checkbox';
    cb.checked = true;
    chk.append(cb, document.createTextNode('criar regra'));
    const btn = hE('button', 'primary', 'Aplicar');
    btn.addEventListener('click', async () => {
      if (!sel.value) { sel.focus(); return; }
      t.categoria = sel.value;
      t.categoriaOrigem = 'manual';
      await store.atualizarTransacao(semCiclo(t));
      if (cb.checked && t.contraparte) {
        await store.salvarRegra(criarRegraDeCorrecao(t, sel.value));
        state.regras = await store.listarRegras();
        await reaplicarRegras();
      }
      await recarregar(false);
      render();
      agendarSincronizacao();
    });
    acts.append(sel, chk, btn);
    row.append(acts);
    host.append(row);
  }
}

// ---------- regras ----------
function linhaVisualizacaoRegra(r, aoEditar) {
  const tr = hE('tr');
  tr.append(hE('td', null, r.padrao));
  tr.append(hE('td', null, r.categoria));
  tr.append(hE('td', null, r.origem === 'promovida' ? 'revisão' : (r.origem || 'manual')));
  const editar = hE('button', 'ghost', 'Editar');
  editar.addEventListener('click', aoEditar);
  const del = hE('button', 'ghost', 'Excluir');
  del.addEventListener('click', async () => {
    if (!confirm(`Excluir a regra "${r.padrao}" → ${r.categoria}?`)) return;
    await store.excluirRegra(r.id);
    await recarregar(true);
    agendarSincronizacao();
  });
  const td = hE('td');
  td.append(editar, del);
  tr.append(td);
  return tr;
}

function categoriaSelect(valorAtual) {
  const sel = hE('select', 'cat-sel');
  for (const c of categoriasDisponiveis()) {
    const o = hE('option', null, c);
    o.value = c;
    sel.append(o);
  }
  sel.value = valorAtual || categoriasDisponiveis()[0];
  return sel;
}

function linhaEdicaoRegra(r, aoSalvar, aoCancelar) {
  const tr = hE('tr');
  const tdPadrao = hE('td');
  const inp = hE('input');
  inp.value = r.padrao || '';
  inp.setAttribute('aria-label', 'Texto que a regra procura');
  tdPadrao.append(inp);
  tr.append(tdPadrao);
  const tdCat = hE('td');
  const sel = categoriaSelect(r.categoria);
  tdCat.append(sel);
  tr.append(tdCat);
  tr.append(hE('td'));
  const tdActs = hE('td');
  const salvar = hE('button', 'primary', 'Salvar');
  const cancelar = hE('button', 'ghost', 'Cancelar');
  salvar.addEventListener('click', () => {
    if (!inp.value.trim()) { inp.focus(); return; }
    aoSalvar(inp.value.trim(), sel.value);
  });
  cancelar.addEventListener('click', aoCancelar);
  tdActs.append(salvar, cancelar);
  tr.append(tdActs);
  return tr;
}

function renderRegras() {
  const tbody = $('#tbl-regras tbody');
  tbody.replaceChildren();
  if (!state.regras.length) {
    const tr = hE('tr');
    const td = hE('td', 'empty', 'Nenhuma regra sua ainda. Crie com o botão abaixo, ou deixe nascer na aba Revisar com a opção "criar regra".');
    td.colSpan = 4;
    tr.append(td);
    tbody.append(tr);
  }
  for (const r of [...state.regras].sort((a, b) => (a.padrao || '').localeCompare(b.padrao || ''))) {
    let editando = false;
    const desenhar = () => {
      const atual = tbody.querySelector(`tr[data-regra="${r.id}"]`);
      const novo = editando
        ? linhaEdicaoRegra(r,
          async (padrao, categoria) => {
            await store.salvarRegra({ ...r, padrao, categoria });
            await recarregar(true);
            agendarSincronizacao();
          },
          () => { editando = false; desenhar(); })
        : linhaVisualizacaoRegra(r, () => { editando = true; desenhar(); });
      novo.dataset.regra = r.id;
      if (atual) atual.replaceWith(novo); else tbody.append(novo);
    };
    desenhar();
  }
  const tb2 = $('#tbl-regras-padrao tbody');
  tb2.replaceChildren();
  for (const r of REGRAS_PADRAO) {
    const tr = hE('tr');
    tr.append(hE('td', null, r.padrao));
    tr.append(hE('td', null, r.categoria));
    tb2.append(tr);
  }

  const listaCat = $('#lista-categorias');
  listaCat.replaceChildren();
  if (!state.categoriasCustom.length) {
    listaCat.append(hE('p', 'muted-s', 'Nenhuma categoria sua ainda.'));
  } else {
    for (const nome of state.categoriasCustom) {
      const chip = hE('span', 'chip-del');
      chip.append(hE('span', null, nome));
      const del = hE('button', null, '×');
      del.title = `Excluir categoria "${nome}"`;
      del.setAttribute('aria-label', `Excluir categoria ${nome}`);
      del.addEventListener('click', async () => {
        const emUso = state.txs.some(t => t.categoria === nome) || state.regras.some(r => r.categoria === nome);
        const aviso = emUso ? ' Ela está em uso em transações/regras — essas ficam com o texto salvo, mas não vão mais aparecer na lista de opções.' : '';
        if (!confirm(`Excluir a categoria "${nome}"?${aviso}`)) return;
        await store.excluirCategoriaCustom(nome);
        state.categoriasCustom = await store.listarCategoriasCustom();
        render();
        agendarSincronizacao();
      });
      chip.append(del);
      listaCat.append(chip);
    }
  }
}

function uid() {
  return crypto.randomUUID ? crypto.randomUUID() : 'r-' + Date.now() + '-' + Math.random().toString(36).slice(2);
}

function ligarRegras() {
  $('#btn-nova-categoria').addEventListener('click', async () => {
    const nome = prompt('Nome da categoria (ex.: "Minha Empresa Ltda"). Fica salva só neste navegador — nunca no site.');
    if (!nome || !nome.trim()) return;
    const limpo = nome.trim();
    if (categoriasDisponiveis().some(c => c.toLowerCase() === limpo.toLowerCase())) {
      alert('Essa categoria já existe.');
      return;
    }
    await store.salvarCategoriaCustom(limpo);
    state.categoriasCustom = await store.listarCategoriasCustom();
    render();
    agendarSincronizacao();
  });
  $('#btn-nova-regra').addEventListener('click', async () => {
    const padrao = prompt('Quando a contraparte contiver este texto (ex.: "mercado", "uber")…');
    if (!padrao || !padrao.trim()) return;
    const opcoes = categoriasDisponiveis();
    const categoria = prompt(`…categorizar como qual categoria?\n\n${opcoes.join(', ')}`, opcoes[0]);
    if (!categoria || !opcoes.some(c => c.toLowerCase() === categoria.trim().toLowerCase())) {
      if (categoria !== null) alert('Categoria não reconhecida. Use exatamente um dos nomes listados (ou crie a categoria primeiro com "Nova categoria").');
      return;
    }
    await store.salvarRegra({ id: uid(), campo: 'contraparte', padrao: padrao.trim(), categoria: categoria.trim(), prioridade: 50, origem: 'manual', criadaEm: new Date().toISOString() });
    state.regras = await store.listarRegras();
    await reaplicarRegras();
    await recarregar(true);
    agendarSincronizacao();
  });
}

// ---------- sincronização entre aparelhos ----------
let syncDebounce;
// Chamada depois de QUALQUER mutação local (categorizar, importar, criar
// regra/categoria, restaurar backup). Só faz algo se já estiver logado —
// senão é um no-op silencioso. Debounced pra não sincronizar a cada tecla.
function agendarSincronizacao() {
  if (DEMO || !sync.autenticado()) return;
  clearTimeout(syncDebounce);
  syncDebounce = setTimeout(() => sincronizarSeLogado(true), 1500);
}

async function sincronizarSeLogado(mostrarStatus) {
  if (DEMO || !sync.autenticado()) return;
  if (sincronizando) return;
  // focus/pageshow/visibilitychange disparam juntos ao voltar pro app:
  // uma sincronização a cada 20s basta (o botão manual ignora o limite)
  if (!mostrarStatus && Date.now() - ultimaSync < 20000) return;
  sincronizando = true;
  ultimaSync = Date.now();
  const status = $('#sync-status');
  const topo = $('#sync-topo');
  if (mostrarStatus && status) status.textContent = 'Sincronizando…';
  if (topo) { topo.textContent = 'sincronizando…'; topo.className = 'sync-topo'; }
  try {
    // banco (Pluggy) no máximo a cada 3 h — o Meu Pluggy só renova 1x/dia;
    // falha aqui não pode impedir a sincronização normal
    const CHAVE_BANCO = 'financas_banco_ultima';
    if (Date.now() - Number(localStorage.getItem(CHAVE_BANCO) || 0) > 3 * 3600e3) {
      try {
        await sync.puxarBanco();
        localStorage.setItem(CHAVE_BANCO, String(Date.now()));
      } catch { /* segue com o sync */ }
    }
    await sync.sincronizar();
    await recarregar(true);
    const hora = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    if (status) status.textContent = 'Sincronizado às ' + hora;
    if (topo) { topo.textContent = 'atualizado ' + hora; topo.className = 'sync-topo ok'; }
  } catch (err) {
    if (status) status.textContent = 'Falha ao sincronizar: ' + err.message;
    if (topo) { topo.textContent = 'sem sincronizar'; topo.className = 'sync-topo erro'; }
  } finally {
    sincronizando = false;
  }
}
let sincronizando = false;
let ultimaSync = 0;

function ligarSincronizacao() {
  function atualizarEstadoUI() {
    const logado = !DEMO && sync.autenticado();
    $('#sync-deslogado').hidden = logado;
    $('#sync-logado').hidden = !logado;
    if (logado) $('#sync-status').textContent = 'Conectado.';
  }
  atualizarEstadoUI();

  $('#btn-pedir-codigo').addEventListener('click', async () => {
    const email = $('#sync-email').value.trim();
    const erro = $('#sync-erro');
    erro.hidden = true;
    if (!email) return;
    try {
      await sync.pedirCodigo(email);
      $('#sync-passo-email').hidden = true;
      $('#sync-passo-codigo').hidden = false;
      $('#sync-codigo').focus();
    } catch (err) {
      erro.textContent = err.message;
      erro.hidden = false;
    }
  });

  $('#btn-confirmar-codigo').addEventListener('click', async () => {
    const email = $('#sync-email').value.trim();
    const codigo = $('#sync-codigo').value.trim();
    const erro = $('#sync-erro');
    erro.hidden = true;
    try {
      await sync.confirmarCodigo(email, codigo);
      atualizarEstadoUI();
      await sincronizarSeLogado(true);
    } catch (err) {
      erro.textContent = err.message;
      erro.hidden = false;
    }
  });

  $('#btn-sync-sair').addEventListener('click', () => {
    sync.sair();
    atualizarEstadoUI();
  });

  $('#btn-sincronizar-agora').addEventListener('click', () => {
    localStorage.removeItem('financas_banco_ultima'); // botão manual busca o banco também
    sincronizarSeLogado(true);
  });
}

// ---------- notificações nativas ----------
function ligarNotificacoes() {
  const bAtivar = $('#btn-notif-ativar'), bTeste = $('#btn-notif-teste');
  if (!bAtivar) return;
  const estado = $('#notif-estado'), erro = $('#notif-erro');
  const mostra = async () => {
    const ativa = !DEMO && sync.autenticado() && await sync.notificacaoAtiva().catch(() => false);
    estado.textContent = ativa ? 'ligadas' : 'desligadas';
    estado.className = 'stat-val ' + (ativa ? 'pos' : '');
    bAtivar.hidden = ativa;
    bTeste.hidden = !ativa;
  };
  const falha = e => { erro.textContent = e.message; erro.hidden = false; };
  bAtivar.addEventListener('click', async () => {
    erro.hidden = true;
    if (!sync.autenticado()) return falha(new Error('Entre primeiro (acima).'));
    try { await sync.ativarNotificacoes(); await mostra(); } catch (e) { falha(e); }
  });
  bTeste.addEventListener('click', async () => {
    erro.hidden = true;
    bTeste.disabled = true;
    try {
      const r = await sync.testarNotificacao();
      if (!r.aparelhos) falha(new Error('Nenhum aparelho inscrito.'));
    } catch (e) { falha(e); } finally { setTimeout(() => { bTeste.disabled = false; }, 3000); }
  });
  mostra();
}

// ---------- backup ----------
function ligarBackup() {
  const btnExportar = $('#btn-exportar');
  if (!btnExportar) return; // backup em arquivo saiu da UI (2026-12-12) — só resta sincronizar
  btnExportar.addEventListener('click', async () => {
    const dados = await store.exportarTudo();
    dados.geradoEm = new Date().toISOString();
    const blob = new Blob([JSON.stringify(dados, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `financas-backup-${dados.geradoEm.slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  });
  let modoSubstituir = false;
  $('#btn-importar-backup').addEventListener('click', () => { modoSubstituir = false; $('#input-backup').click(); });
  $('#btn-substituir-backup').addEventListener('click', () => {
    if (!confirm('Isso apaga TUDO que está salvo neste navegador (transações, regras, categorias) e recarrega só o que estiver no arquivo escolhido. Não dá pra desfazer. Continuar?')) return;
    modoSubstituir = true;
    $('#input-backup').click();
  });
  $('#input-backup').addEventListener('change', async e => {
    const f = e.target.files[0];
    const substituir = modoSubstituir;
    e.target.value = '';
    if (!f) return;
    try {
      const obj = JSON.parse(await f.text());
      const res = await store.importarBackup(obj, { substituir });
      await recarregar(true);
      agendarSincronizacao();
      const partes = [`${res.transacoesNovas} transação(ões) nova(s)`];
      if (res.transacoesAtualizadas) partes.push(`${res.transacoesAtualizadas} categoria(s) atualizada(s)`);
      partes.push(`${res.regrasNovas} regra(s) nova(s)`);
      if (res.categoriasNovas) partes.push(`${res.categoriasNovas} categoria(s) nova(s)`);
      if (res.transacoesDescartadas || res.regrasDescartadas) {
        partes.push(`${res.transacoesDescartadas + res.regrasDescartadas} item(ns) inválido(s) ignorado(s)`);
      }
      alert((substituir ? 'Dados substituídos: ' : 'Backup restaurado: ') + partes.join(', ') + '.');
    } catch (err) {
      alert('Não foi possível restaurar: ' + err.message);
    }
  });
}

function renderBackupInfo() {
  $('#backup-info').textContent =
    `${state.txs.length} transação(ões) e ${state.regras.length} regra(s) salvas neste navegador.`;
}

// ---------- meta: essencial × luxo ----------
const CHAVE_META = 'financas_meta';

// ---------- perfis: "Eu" (conta dele) e "Ela" (plano dela) ----------
// A tela mostra o perfil escolhido; os dois conjuntos de dados convivem na
// mesma tabela de categorias, os dela com o prefixo "ela::".
const CHAVE_PERFIL = 'financas_perfil';
const PFX_ELA = 'ela::';
function ehEla() { return localStorage.getItem(CHAVE_PERFIL) === 'ela'; }
function pfx(chave) { return ehEla() ? PFX_ELA + chave : chave; }
function semPfx(nome) { return ehEla() ? nome.slice(PFX_ELA.length) : nome; }
function trocarPerfil(quem) {
  localStorage.setItem(CHAVE_PERFIL, quem);
  if (quem === 'ela' && (state.view === 'resumo' || state.view === 'fds' || state.view === 'cortar')) mostrarView('meta');
  render();
}

// ---------- orçamento: fonte única do "quanto sobra por mês" ----------
// Tudo que é plano (Meta, Plano do ano, Evolução, Simular) passa por aqui.
// Morando junto (Simular, ligado): sai a caixinha do pai, entra a sua parte
// das contas da casa, a partir de s.inicio.
function inicioPlano() { return `${new Date().getFullYear() + 1}-01`; }
function ehCaixaPai(c) { return c.nome.toLowerCase().startsWith('pai'); }

function orcamento(junto) {
  if (ehEla()) {
    const renda = rendaPlanejada() ?? (Number(lerSim().rendaEla) || 0);
    const gastos = caixinhas().reduce((t, c) => t + c.valor, 0);
    const s = lerSim();
    return { renda, gastos, poupa: renda - gastos, junto: false, pai: 0, casa: calcCasa(s), totalCaixas: gastos, s };
  }
  const renda = rendaPlanejada() ?? panoramaMeta().renda;
  const caixas = caixinhas();
  const totalCaixas = caixas.reduce((t, c) => t + c.valor, 0);
  const pai = caixas.filter(ehCaixaPai).reduce((t, c) => t + c.valor, 0);
  const s = lerSim();
  const casa = calcCasa(s);
  const gastos = junto ? totalCaixas - pai + casa.voce : totalCaixas;
  return { renda, gastos, poupa: renda - gastos, junto: !!junto, pai, casa, totalCaixas, s };
}
// Orçamento de um mês do plano (aplica a data em que passa a morar junto).
function moraJuntoEm(mesISO) {
  const s = lerSim();
  return !!s.ativo && mesISO >= s.inicio;
}
function orcamentoDoMes(mesISO) { return orcamento(moraJuntoEm(mesISO)); }

// A meta de guardar é tudo que sobra no plano do ano que vem.
function metaMensal() {
  return Math.max(0, orcamentoDoMes(inicioPlano()).poupa);
}

// Quantos meses guardando `porMes` até juntar `alvo` (null se nunca).
function mesesPara(alvo, porMes) {
  return porMes > 0 ? Math.ceil(alvo / porMes) : null;
}
function textoPrazo(meses) {
  if (meses == null) return 'nunca';
  if (meses <= 0) return 'já tem';
  const a = Math.floor(meses / 12), m = meses % 12;
  if (!a) return `${m} ${m === 1 ? 'mês' : 'meses'}`;
  return `${a} ${a === 1 ? 'ano' : 'anos'}` + (m ? ` e ${m} ${m === 1 ? 'mês' : 'meses'}` : '');
}

function ehEssencial(t) {
  return t.essencial === 1 || t.essencial === true;
}

// Caixinhas: o plano do mês — quanto vai pra cada coisa quando o dinheiro cai.
// Guardadas na tabela de categorias como "caixa::Nome::valor" (sincroniza
// entre aparelhos sem tabela nova) e escondidas dos dropdowns de categoria.
const PREFIXO_CAIXA = 'caixa::';

function ehEntradaCaixa(nome) {
  return typeof nome === 'string' && nome.startsWith(PREFIXO_CAIXA);
}

// "Guardar" não é mais caixinha: a meta é a sobra (ver metaMensal).
function caixinhas() {
  const lista = state.categoriasCustom
    .filter(n => ehEla()
      ? n.startsWith(PFX_ELA + PREFIXO_CAIXA) && !n.toLowerCase().includes('guardar')
      : ehEntradaCaixa(n) && !n.toLowerCase().startsWith('caixa::guardar'))
    .map(nome => {
      const [, rotulo, valor] = semPfx(nome).split('::');
      return { nome: rotulo || '—', valor: Number(valor) || 0, chave: nome };
    });
  if (ehEla()) {
    const casa = calcCasa(lerSim());
    lista.unshift({ nome: 'Casa', valor: casa.ela, chave: null, derivada: true });
  }
  return lista;
}

async function salvarCaixinha(nome, valor) {
  const limpo = String(nome || '').trim();
  if (!limpo) return;
  const v = Math.max(0, Number(String(valor).replace(',', '.')) || 0);
  await store.salvarCategoriaCustom(pfx(`${PREFIXO_CAIXA}${limpo}::${v}`));
  state.categoriasCustom = await store.listarCategoriasCustom();
  agendarSincronizacao();
  render();
}

async function removerCaixinha(chave) {
  await store.excluirCategoriaCustom(chave);
  state.categoriasCustom = await store.listarCategoriasCustom();
  agendarSincronizacao();
  render();
}

// Renda do plano: o salário fixo, não a média (a média soma Pix de amigos e
// estornos e infla o número). Guardada como "renda::valor" na mesma tabela
// das caixinhas, pra sincronizar entre aparelhos.
const PREFIXO_RENDA = 'renda::';

function ehEntradaRenda(nome) {
  return typeof nome === 'string' && nome.startsWith(PREFIXO_RENDA);
}

function rendaPlanejada() {
  const alvo = pfx(PREFIXO_RENDA);
  const e = state.categoriasCustom.find(n => n.startsWith(alvo));
  const v = e ? Number(e.slice(alvo.length)) : NaN;
  if (Number.isFinite(v) && v > 0) return v;
  // plano dela começa com a renda que ele informou na simulação
  if (ehEla()) {
    const r = Number(lerSim().rendaEla) || 0;
    if (r > 0) return r;
  }
  return null;
}

// Patrimônio de partida (ações, caixinhas do banco…), guardado como
// "patrimonio::Nome::valor" na tabela de categorias pra sincronizar.
const PREFIXO_PATRIMONIO = 'patrimonio::';
function ehEntradaPatrimonio(nome) {
  return typeof nome === 'string' && nome.startsWith(PREFIXO_PATRIMONIO);
}
function patrimonio() {
  return state.categoriasCustom
    .filter(n => ehEla()
      ? n.startsWith(PFX_ELA + PREFIXO_PATRIMONIO)
      : ehEntradaPatrimonio(n))
    .map(chave => {
      const [, nome, valor] = semPfx(chave).split('::');
      return { nome: nome || '—', valor: Number(valor) || 0, chave };
    });
}
function patrimonioTotal() {
  return patrimonio().reduce((s, p) => s + p.valor, 0);
}
async function editarPatrimonio(item) {
  const txt = prompt(`${item.nome}: quanto tem hoje? (0 remove)`, String(item.valor));
  if (txt == null) return;
  const v = Number(String(txt).replace(/\./g, '').replace(',', '.'));
  if (!Number.isFinite(v) || v < 0) return;
  await store.excluirCategoriaCustom(item.chave);
  if (v > 0) await store.salvarCategoriaCustom(pfx(`${PREFIXO_PATRIMONIO}${item.nome}::${v}`));
  state.categoriasCustom = await store.listarCategoriasCustom();
  agendarSincronizacao();
  render();
}
async function novoPatrimonio() {
  const nome = (prompt('Nome (ex.: Ações, Caixinhas, Tesouro)') || '').trim().replace(/::/g, ' ');
  if (!nome) return;
  const v = Number(String(prompt(`${nome}: quanto tem hoje?`) || '').replace(/\./g, '').replace(',', '.'));
  if (!Number.isFinite(v) || v <= 0) return;
  await store.salvarCategoriaCustom(pfx(`${PREFIXO_PATRIMONIO}${nome}::${v}`));
  state.categoriasCustom = await store.listarCategoriasCustom();
  agendarSincronizacao();
  render();
}

async function salvarRendaPlanejada(valor) {
  const v = Number(String(valor).replace(/\./g, '').replace(',', '.'));
  if (!Number.isFinite(v) || v <= 0) return;
  const alvo = pfx(PREFIXO_RENDA);
  for (const antiga of state.categoriasCustom.filter(n => n.startsWith(alvo))) {
    await store.excluirCategoriaCustom(antiga);
  }
  await store.salvarCategoriaCustom(`${alvo}${v}`);
  state.categoriasCustom = await store.listarCategoriasCustom();
  agendarSincronizacao();
  render();
}

// Panorama dos últimos 3 meses fechados: renda, gasto de consumo, fixos e a
// lista de contrapartes por média mensal. Transferência pra pessoa não entra
// (não é consumo nem fixo).
function panoramaMeta() {
  const meses = mesesDisponiveis().slice(-3);
  const n = meses.length || 1;
  const consumo = t => naturezaEfetiva(t) === 'gasto' && t.categoria !== 'Transferências pessoais';
  let renda = 0, gastos = 0, fixos = 0;
  const porContraparte = new Map();
  for (const t of state.txs) {
    if (!meses.includes(t.mes)) continue;
    if (naturezaEfetiva(t) === 'renda') { renda += Math.abs(t.valor); continue; }
    if (!consumo(t)) continue;
    const v = Math.abs(t.valor);
    gastos += v;
    if (ehEssencial(t)) fixos += v;
    const chave = t.contraparte || t.descricao || '—';
    const item = porContraparte.get(chave) || { contraparte: chave, total: 0, fixo: false };
    item.total += v;
    item.fixo = item.fixo || ehEssencial(t);
    porContraparte.set(chave, item);
  }
  const lista = [...porContraparte.values()]
    .map(i => ({ ...i, media: i.total / n }))
    .sort((a, b) => b.media - a.media);
  return { meses, renda: renda / n, gastos: gastos / n, fixos: fixos / n, luxo: (gastos - fixos) / n, lista };
}

// Marca/desmarca uma contraparte como fixa em TODOS os meses (é o "tudo que
// vem desse lugar é fixo"). Sincroniza depois.
async function marcarEssencial(contraparte, valor) {
  const alvo = (state.txsOriginais || state.txs).filter(t => (t.contraparte || t.descricao || '—') === contraparte);
  for (const t of alvo) {
    t.essencial = valor ? 1 : 0;
    await store.atualizarTransacao(t);
  }
  agendarSincronizacao();
  render();
}

function renderMeta() {
  const hostCaixas = $('#meta-caixinhas-lista');
  if (!hostCaixas) return;
  const p = panoramaMeta();
  const caixas = caixinhas();
  const o = orcamentoDoMes(inicioPlano());
  const renda = o.renda;
  const totalCaixas = o.gastos;
  const guardado = p.renda - p.gastos;
  const sobra = o.poupa;

  $('#meta-renda').textContent = fmtBRL.format(renda);
  $('#meta-caixinhas').textContent = fmtBRL.format(totalCaixas);
  const kSobra = $('#meta-sobra');
  kSobra.textContent = (sobra < 0 ? '−' : '+') + fmtBRL.format(Math.abs(sobra));
  kSobra.className = 'val ' + (sobra >= 0 ? 'pos' : 'neg');
  const kGuardado = $('#meta-guardado');
  kGuardado.textContent = (sobra < 0 ? '−' : '+') + fmtBRL.format(Math.abs(sobra));
  kGuardado.className = 'hero-val ' + (sobra >= 0 ? 'pos' : 'neg');
  $('#meta-falta').textContent = sobra > 0
    ? (ehEla()
      ? `R$ 100 mil em ${textoPrazo(mesesPara(100000 - patrimonioTotal(), sobra))} · ${fmtBRL.format(sobra)}/mês guardados`
      : `R$ 100 mil em ${textoPrazo(mesesPara(100000 - patrimonioTotal(), sobra))} · nos últimos 3 meses você guardou ${fmtBRL.format(guardado)}/mês`)
    : 'as caixinhas passam do salário';

  hostCaixas.replaceChildren();
  if (!caixas.length) {
    hostCaixas.append(hE('div', 'empty', 'Nenhuma caixinha ainda — toca em Nova.'));
  }
  if (o.junto && !ehEla()) {
    const row = hE('button', 'caixa-row caixa-casa');
    row.type = 'button';
    const info = hE('div', 'caixa-info');
    info.append(hE('div', 'desc-main', 'Casa com ela'));
    info.append(hE('div', 'desc-sub', `${fmtBRL.format(o.casa.voce)}/mês · ${o.s.pct}% das contas`));
    row.append(info, hE('span', 'caixa-seta', '›'));
    row.addEventListener('click', () => mostrarView('simular'));
    hostCaixas.append(row);
  }
  for (const c of [...caixas].sort((a, b) => b.valor - a.valor)) {
    const sai = o.junto && ehCaixaPai(c);
    const row = hE('div', 'caixa-row' + (sai ? ' caixa-off' : ''));
    const info = hE('div', 'caixa-info');
    info.append(hE('div', 'desc-main', c.nome));
    info.append(hE('div', 'desc-sub', sai
      ? `${fmtBRL.format(c.valor)}/mês · sai em ${mesCurto(o.s.inicio)}`
      : `${fmtBRL.format(c.valor)}/mês`));
    if (c.derivada) {
      // "Casa" vem da simulação: não se apaga, se ajusta lá
      row.classList.add('caixa-casa');
      row.append(info, hE('span', 'caixa-seta', '›'));
      row.addEventListener('click', () => mostrarView('simular'));
      hostCaixas.append(row);
      continue;
    }
    const del = hE('button', 'caixa-del', '×');
    del.type = 'button';
    del.setAttribute('aria-label', `Remover ${c.nome}`);
    del.addEventListener('click', async () => {
      if (confirm(`Remover a caixinha "${c.nome}"?`)) await removerCaixinha(c.chave);
    });
    row.append(info, del);
    hostCaixas.append(row);
  }
}

// ---------- Cortar: análise do histórico ----------
// Lê como um relatório: plano × real → de onde vem a diferença → o que tem no
// Lazer → comer fora → quando gasto → plano de corte. Números de
// APP/js/analise.js (puro, testado). Saúde/terapia/estudo nunca são corte.
function mesAtualISO() {
  const d = new Date();
  const hoje = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return state.ciclos ? state.ciclos.cicloDe(hoje) : hoje.slice(0, 7);
}
// sem centavos nesta tela (leitura rápida)
const fmt0 = v => fmtBRL.format(Math.round(v)).replace(/,00$/, '');
const mesAbrev = m => MESES[Number(m.slice(5)) - 1].slice(0, 3).toLowerCase();
const CORES_LIVRE = {
  'Comer fora': 'var(--s2)', 'Delivery': '#d9730a', 'Café e lanche': '#e0a458', 'Compras': '#6b5ca5',
  'Pix p/ pessoas': '#3b7dd8', 'Mercado': '#3fa37a', 'Apps e IA': '#8a8f98', 'Saque': '#5b6068',
  'Impostos e IOF': '#a9aeb6', 'Saídas': '#c04d7a', 'Outros': '#c9c9c3',
};
const CHAVE_CORTES = 'financas_cortes_v1';
const lerCortes = () => { try { return JSON.parse(localStorage.getItem(CHAVE_CORTES)) || {}; } catch { return {}; } };

function renderCortar() {
  const host = $('#ct-plano');
  if (!host) return;
  const mesAtual = mesAtualISO();
  const plano = orcamentoDoMes(mesAtual);
  const junto = moraJuntoEm(mesAtual);
  const caixas = caixinhas().filter(c => !(junto && ehCaixaPai(c))).map(c => ({ cat: c.nome, meta: c.valor }));
  const r = analisarHistorico(state.txs, {
    natureza: naturezaEfetiva, ehAlmoco, caixaDoGasto, caixas,
    planoGuarda: plano.poupa, planoRenda: plano.renda, mesAtual,
    taxaMes: taxasDoAno(new Date().getFullYear() + 1).rendMes,
  });
  if (!r.rec.length) { $('#ct-veredito').textContent = 'Sem meses completos ainda.'; return; }
  const per = `${mesAbrev(r.rec[0])}–${mesAbrev(r.rec[r.rec.length - 1])}`;

  // 1) veredito
  $('#ct-veredito').textContent = fmt0(r.real.guardou);
  $('#ct-veredito-sub').textContent = `guardou por mês em ${per} · o plano diz ${fmt0(r.plano.guarda)}`;
  const pct = r.plano.guarda > 0 ? Math.max(0, Math.min(100, r.real.guardou / r.plano.guarda * 100)) : 0;
  $('#ct-veredito-barra').firstElementChild.style.width = pct.toFixed(1) + '%';
  $('#ct-gap').textContent = r.gap > 0 ? `faltam ${fmt0(r.gap)}/mês` : 'no plano';
  const mm = $('#ct-meses');
  mm.replaceChildren();
  const maxG = Math.max(1, ...r.porMes.map(p => Math.abs(p.guardou)), r.plano.guarda);
  for (const p of r.porMes) {
    const col = hE('div', 'ct-mes' + (r.rec.includes(p.mes) ? ' rec' : ''));
    const area = hE('div', 'ct-mes-area');
    const b = hE('i', p.guardou >= 0 ? 'pos' : 'neg');
    b.style.height = (Math.abs(p.guardou) / maxG * 100).toFixed(1) + '%';
    area.append(b);
    const linha = hE('b', 'ct-mes-meta');
    linha.style.bottom = (r.plano.guarda / maxG * 100).toFixed(1) + '%';
    area.append(linha);
    col.append(hE('span', 'ct-mes-v ' + (p.guardou >= 0 ? '' : 'neg'), fmtK(p.guardou)), area, hE('span', 'ct-mes-l', mesAbrev(p.mes)));
    mm.append(col);
  }

  // 2) de onde vem a diferença
  const dv = $('#ct-desvios');
  dv.replaceChildren();
  const maxD = Math.max(1, ...r.desvios.map(d => Math.abs(d.dif)));
  for (const d of r.desvios) {
    const row = hE('div', 'ct-dv ' + d.tipo + (d.dif < 0 ? ' menos' : ''));
    const topo = hE('div', 'ct-dv-topo');
    topo.append(hE('span', 'ct-dv-nome', d.nome));
    topo.append(hE('span', 'ct-dv-num', (d.dif > 0 ? '+' : '−') + fmt0(Math.abs(d.dif))));
    row.append(topo);
    const barra = hE('div', 'ct-dv-barra');
    const i = hE('i');
    i.style.width = (Math.abs(d.dif) / maxD * 100).toFixed(1) + '%';
    barra.append(i);
    row.append(barra);
    const sub = d.tipo === 'renda'
      ? `${fmt0(d.real)} recebido · plano ${fmt0(d.meta)}`
      : `${fmt0(d.real)} real · meta ${fmt0(d.meta)}`
        + (d.dif > 0 ? (d.tipo === 'meta' ? ' · meta curta' : ' · hábito') : '')
        + (d.voltou ? ' · voltou à meta em ' + mesAbrev(r.rec[r.rec.length - 1]) : '');
    row.append(hE('div', 'ct-dv-sub', sub));
    dv.append(row);
  }
  const metaCurta = r.desvios.filter(d => d.tipo === 'meta' && d.dif > 0 && !d.voltou).reduce((s, d) => s + d.dif, 0);
  const habito = r.desvios.filter(d => d.tipo === 'habito' && d.dif > 0).reduce((s, d) => s + d.dif, 0);
  $('#ct-desvios-resumo').textContent = `${fmt0(habito)} é hábito · ${fmt0(metaCurta)} é meta curta`;
  $('#btn-ct-ajustar').hidden = metaCurta < 30;
  $('#btn-ct-ajustar').onclick = () => ajustarMetasCurtas(r.desvios);

  // 3) dentro do Lazer
  $('#ct-lazer-titulo').textContent = `Dentro do ${r.lazer.nome}`;
  const lz = $('#ct-lazer');
  lz.replaceChildren();
  const maxL = Math.max(r.lazer.meta, ...r.lazer.porMes.map(m => m.total), 1);
  for (const m of r.lazer.porMes) {
    const row = hE('div', 'ct-lz');
    row.append(hE('span', 'ct-lz-mes', mesAbrev(m.mes)));
    const trilho = hE('div', 'ct-lz-trilho');
    for (const g of GRUPOS_LIVRE) {
      const v = m.partes[g];
      if (v < 1) continue;
      const s = hE('i');
      s.style.width = (v / maxL * 100).toFixed(2) + '%';
      s.style.background = CORES_LIVRE[g];
      s.title = `${g}: ${fmt0(v)}`;
      trilho.append(s);
    }
    const meta = hE('b', 'ct-lz-meta');
    meta.style.left = (r.lazer.meta / maxL * 100).toFixed(2) + '%';
    trilho.append(meta);
    row.append(trilho, hE('span', 'ct-lz-v' + (m.total > r.lazer.meta ? ' neg' : ''), fmtK(m.total)));
    lz.append(row);
  }
  const lg = $('#ct-lazer-grupos');
  lg.replaceChildren();
  for (const g of r.lazer.grupos.slice(0, 7)) {
    const row = hE('div', 'ct-lg');
    const dot = hE('i');
    dot.style.background = CORES_LIVRE[g.grupo];
    row.append(dot, hE('span', 'ct-lg-nome', g.grupo));
    const tend = g.antes > 0 ? g.recente / g.antes : null;
    const seta = tend == null ? '' : tend >= 1.3 ? ' ↑' : tend <= 0.7 ? ' ↓' : '';
    row.append(hE('span', 'ct-lg-antes', fmt0(g.antes)));
    row.append(hE('span', 'ct-lg-v' + (seta === ' ↑' ? ' neg' : seta === ' ↓' ? ' pos' : ''), fmt0(g.recente) + seta));
    lg.append(row);
  }

  // 4) comer fora
  const cf = $('#ct-fora');
  cf.replaceChildren();
  const maxV = Math.max(1, ...r.comerFora.map(c => c.vezes));
  for (const c of r.comerFora) {
    const col = hE('div', 'ct-cf');
    const pontos = hE('div', 'ct-cf-pontos');
    for (let k = 0; k < c.vezes; k++) pontos.append(hE('i'));
    col.append(hE('span', 'ct-cf-n', String(c.vezes) + '×'), pontos, hE('span', 'ct-cf-l', mesAbrev(c.mes)), hE('span', 'ct-cf-t', fmt0(c.ticket)));
    col.style.setProperty('--h', (c.vezes / maxV).toFixed(3));
    cf.append(col);
  }
  const ult = r.comerFora[r.comerFora.length - 1], pri = r.comerFora[0];
  $('#ct-fora-sub').textContent = pri && ult ? `${fmt0(pri.total)} em ${mesAbrev(pri.mes)} → ${fmt0(ult.total)} em ${mesAbrev(ult.mes)}` : '';
  const lf = $('#ct-fora-lugares');
  lf.replaceChildren();
  for (const l of r.lugaresFora) {
    const row = hE('div', 'proj-row');
    row.append(hE('span', 'evo-mes', `${l.nome} · ${l.vezes}×`), hE('span', 'evo-num', fmt0(l.total)));
    lf.append(row);
  }

  // 5) quando gasto
  const sw = $('#ct-semana');
  sw.replaceChildren();
  const DIAS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
  const ordem = [1, 2, 3, 4, 5, 6, 0];
  const maxS = Math.max(1, ...r.semana);
  for (const d of ordem) {
    const col = hE('div', 'ct-sem' + ([5, 6, 0].includes(d) ? ' fds' : ''));
    const area = hE('div', 'ct-sem-area');
    const b = hE('i');
    b.style.height = (r.semana[d] / maxS * 100).toFixed(1) + '%';
    area.append(b);
    col.append(hE('span', 'ct-sem-v', fmt0(r.semana[d]).replace(',00', '')), area, hE('span', 'ct-sem-l', DIAS[d]));
    sw.append(col);
  }
  const fds = r.semana[5] + r.semana[6] + r.semana[0];
  const tot = r.semana.reduce((a, b) => a + b, 0) || 1;
  $('#ct-semana-sub').textContent = `${Math.round(fds / tot * 100)}% do gasto livre é de sexta a domingo`;

  // 6) plano de corte (toque liga/desliga; guarda no aparelho)
  const marcados = lerCortes();
  host.replaceChildren();
  const atualizarTotal = () => {
    const sel = r.acoes.filter(a => marcados[a.id] !== false);
    const v = sel.reduce((s, a) => s + a.economia, 0);
    $('#ct-plano-total').textContent = '+' + fmt0(v) + '/mês';
    $('#ct-plano-10').textContent = `${fmt0(r.em10anos(v))} em 10 anos rendendo CDI`;
    const novoGuarda = r.real.guardou + v;
    $('#ct-plano-novo').textContent = `guardaria ${fmt0(novoGuarda)}/mês`;
  };
  for (const a of r.acoes) {
    const b = hE('button', 'ct-acao');
    b.type = 'button';
    b.setAttribute('aria-pressed', String(marcados[a.id] !== false));
    const txt = hE('span', 'ct-acao-txt');
    txt.append(hE('span', 'ct-acao-t', a.titulo), hE('span', 'ct-acao-d', a.detalhe));
    b.append(hE('span', 'ct-check'), txt, hE('span', 'ct-acao-v', '+' + fmt0(a.economia)));
    b.addEventListener('click', () => {
      marcados[a.id] = marcados[a.id] === false;
      localStorage.setItem(CHAVE_CORTES, JSON.stringify(marcados));
      b.setAttribute('aria-pressed', String(marcados[a.id] !== false));
      atualizarTotal();
    });
    host.append(b);
  }
  atualizarTotal();
}

// "1.234" / "-0,8k" pra rótulos curtos de gráfico
function fmtK(v) {
  const a = Math.abs(v), s = v < 0 ? '−' : '';
  return a >= 1000 ? s + (Math.round(a / 100) / 10).toLocaleString('pt-BR') + 'k' : s + Math.round(a);
}

// Sobe as metas curtas (essenciais que sempre custam mais) pro valor real.
async function ajustarMetasCurtas(desvios) {
  const lista = desvios.filter(d => d.tipo === 'meta' && d.dif > 0 && !d.voltou);
  if (!lista.length) return;
  const txt = lista.map(d => `${d.nome}: ${fmt0(d.meta)} → ${fmt0(Math.round(d.real))}`).join('\n');
  if (!confirm('Subir estas metas pro real?\n\n' + txt)) return;
  for (const d of lista) {
    const c = caixinhas().find(x => x.nome === d.nome);
    if (!c || !c.chave) continue;
    await store.excluirCategoriaCustom(c.chave);
    await store.salvarCategoriaCustom(pfx(`${PREFIXO_CAIXA}${d.nome}::${Math.round(d.real)}`));
  }
  state.categoriasCustom = await store.listarCategoriasCustom();
  agendarSincronizacao();
  render();
}

// ---------- Caminho pro milhão (Evolução) ----------
// Realista = parte do que ele GUARDA DE VERDADE (média dos últimos 3 meses
// completos), não do plano. Cenários: ritmo de hoje · com os cortes da aba
// Cortar · plano cheio · plano + guardar metade de cada aumento (Save More
// Tomorrow). Taxa: Focus (CDI, IR 15%) e, à parte, o Tesouro IPCA+ travado.
// Fontes no CHANGELOG (13/12/2026).
const TESOURO_IPCA = { taxa: 0.0721, venc: 2040, data: '11/12/2026' };
const AUMENTO_REAL = 0.02; // aumento ACIMA da inflação por ano (conservador pra engenheiro em início de carreira)
const RESERVA_MESES = 6;

function renderMilhao() {
  const host = $('#mi-cenarios');
  if (!host || ehEla()) return;
  const mesAtual = mesAtualISO();
  const inicio = somarMesesApp(mesAtual, 1);
  const base = patrimonioTotal();
  const sim = lerSim();
  const oSep = orcamento(false), oJun = orcamento(true);
  const orcDe = m => (moraJuntoEm(m) ? oJun : oSep);
  const entrada = m => (sim.ativo && m === sim.inicio ? oJun.casa.entrada : 0);
  const taxasFocus = m => taxasDoAno(Number(m.slice(0, 4)));

  // real (Cortar): quanto guardou nos últimos 3 meses completos
  const junto = moraJuntoEm(mesAtual);
  const caixas = caixinhas().filter(c => !(junto && ehCaixaPai(c))).map(c => ({ cat: c.nome, meta: c.valor }));
  const a = analisarHistorico(state.txs, { natureza: naturezaEfetiva, ehAlmoco, caixaDoGasto, caixas,
    planoGuarda: oSep.poupa, planoRenda: oSep.renda, mesAtual });
  const marcados = lerCortes();
  const cortes = a.acoes.filter(x => marcados[x.id] !== false).reduce((s, x) => s + x.economia, 0);
  // morar junto muda o custo fixo: o "real" muda junto com o plano
  const realDe = m => a.real.guardou + (orcDe(m).poupa - oSep.poupa);

  // aumento real (acima da inflação) a cada janeiro: metade vai pro investimento
  const anoIni = Number(inicio.slice(0, 4));
  const extraAumento = m => {
    const anos = Number(m.slice(0, 4)) - anoIni;
    if (anos <= 0) return 0;
    return orcDe(m).renda * (Math.pow(1 + AUMENTO_REAL, anos) - 1) * 0.5;
  };

  const cenarios = [
    { id: 'hoje', nome: 'No ritmo de hoje', desc: `guardando ${fmt0(a.real.guardou)}/mês como set–nov`, aporte: realDe },
    { id: 'cortes', nome: 'Com os cortes', desc: `+${fmt0(cortes)}/mês do plano da aba Cortar`, aporte: m => realDe(m) + cortes },
    { id: 'plano', nome: 'Seguindo as caixinhas', desc: `guardando ${fmt0(orcDe(inicio).poupa)}/mês`, aporte: m => orcDe(m).poupa },
    { id: 'aumento', nome: 'Caixinhas + metade dos aumentos', desc: 'aumento real de 2% ao ano, metade investida', aporte: m => orcDe(m).poupa + extraAumento(m) },
  ];
  const MARCOS = [100000, 250000, 500000];
  const res = cenarios.map(c => ({ ...c, r: projetar({ base, mesInicio: inicio, aporte: c.aporte, entrada, taxas: taxasFocus, marcos: MARCOS }) }));
  const idade = k => k == null ? null : IDADE_HOJE + (k + 1) / 12;
  const maxIdade = Math.max(...res.map(x => idade(x.r.meses) || 60));
  const minIdade = IDADE_HOJE;

  host.replaceChildren();
  for (const c of res) {
    const row = hE('div', 'mi-row mi-' + c.id);
    const id = idade(c.r.meses);
    const topo = hE('div', 'mi-topo');
    topo.append(hE('span', 'mi-nome', c.nome), hE('span', 'mi-idade', id == null ? '—' : `${Math.floor(id)} anos`));
    row.append(topo);
    const trilho = hE('div', 'mi-trilho');
    const barra = hE('i');
    barra.style.width = (id == null ? 100 : (id - minIdade) / (maxIdade - minIdade) * 100).toFixed(1) + '%';
    trilho.append(barra);
    row.append(trilho);
    const ano = c.r.meses == null ? '' : ' · ' + somarMesesApp(inicio, c.r.meses - 1).slice(0, 4);
    row.append(hE('div', 'mi-desc', c.desc + ano));
    host.append(row);
  }
  const hoje = res[0], comCortes = res[1];
  const ganho = hoje.r.meses && comCortes.r.meses ? (hoje.r.meses - comCortes.r.meses) / 12 : 0;
  $('#mi-titulo').textContent = comCortes.r.meses ? `${Math.floor(idade(comCortes.r.meses))} anos` : '—';
  $('#mi-sub').textContent = comCortes.r.meses
    ? `com os cortes · ${ganho >= 1 ? `${Math.round(ganho)} anos antes que no ritmo de hoje` : 'no ritmo de hoje'}`
    : '';

  // próximos marcos (cenário com cortes)
  const mk = $('#mi-marcos');
  mk.replaceChildren();
  for (const v of [...MARCOS, 1e6]) {
    const k = comCortes.r.marcos[v];
    const row = hE('div', 'proj-row');
    row.append(hE('span', 'evo-mes', rotuloMilhar(v)));
    row.append(hE('span', 'evo-num', k == null ? '—' : `${mesLabel(somarMesesApp(inicio, k - 1))} · ${Math.floor(idade(k))} anos`));
    mk.append(row);
  }

  // regras (pesquisa) com o número dele
  const custoMes = a.real.gasto;
  const reserva = custoMes * RESERVA_MESES;
  const temReserva = patrimonio().filter(p => /caixinha|reserva|cdb|selic/i.test(p.nome)).reduce((s, p) => s + p.valor, 0);
  const tesouro = projetar({ base, mesInicio: inicio, aporte: m => realDe(m) + cortes, entrada,
    taxas: m => ({ rendMes: rendMesIpcaMais(TESOURO_IPCA.taxa, taxasDoAno(Number(m.slice(0, 4))).inflMes * 12), inflMes: taxasDoAno(Number(m.slice(0, 4))).inflMes }) });
  const regras = [
    { t: 'Separar no dia do salário', d: `${fmt0(Math.max(0, oSep.poupa))} pro investimento antes de gastar — o app avisa quando o salário cair` },
    { t: `Reserva de ${RESERVA_MESES} meses: ${fmt0(reserva)}`, d: temReserva >= reserva ? `já tem ${fmt0(temReserva)} em caixinha — o resto pode ir pro longo prazo` : `tem ${fmt0(temReserva)} · faltam ${fmt0(reserva - temReserva)} em CDB 100% CDI ou Tesouro Selic` },
    { t: 'Metade de cada aumento', d: 'quando o salário subir, metade vai direto pro investimento' },
    { t: 'Compra acima de R$ 300: esperar 48 h', d: 'cortou ~25% das compras por impulso em teste da Wharton' },
    { t: `Tesouro IPCA+ ${TESOURO_IPCA.venc}: IPCA + ${String(TESOURO_IPCA.taxa * 100).replace('.', ',')}%`,
      d: tesouro.meses ? `travando a taxa de ${TESOURO_IPCA.data}, o milhão vem aos ${Math.floor(idade(tesouro.meses))} anos (com cortes) — só se não vender antes` : '' },
  ];
  const rg = $('#mi-regras');
  rg.replaceChildren();
  regras.forEach((r, i) => {
    const row = hE('div', 'mi-regra');
    row.append(hE('span', 'ct-n', String(i + 1)));
    const txt = hE('div');
    txt.append(hE('div', 'mi-regra-t', r.t), hE('div', 'mi-regra-d', r.d));
    row.append(txt);
    rg.append(row);
  });
}
function somarMesesApp(mes, n) {
  const [y, m] = mes.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

// ---------- Lazer: quanto ainda dá pra gastar no mês ----------
// Era "fim de semana" (só sexta a domingo), mas o usuário gasta Lazer em
// qualquer dia da semana também — o pote é o mesmo, então contar só
// sexta-domingo escondia gasto e mostrava sobra maior do que a real. Agora
// mostra o pote inteiro do mês, gasto até agora, o que falta, dividido pelos
// dias que faltam pro fim do ciclo. Usa a MESMA separação (claros+confirmados)
// do Lazer no Início — pendentes não contam até o usuário marcar.
const dois = n => String(n).padStart(2, '0');
const isoDia = d => `${d.getFullYear()}-${dois(d.getMonth() + 1)}-${dois(d.getDate())}`;
const diaMes = iso => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const somaAbs = l => l.reduce((s, t) => s + Math.abs(t.valor), 0);

function diasRestantesCiclo() {
  const fim = state.ciclos.fimDe(state.mes);
  const hoje = new Date();
  const isoHoje = isoDia(hoje);
  if (isoHoje > fim) return 1;
  return Math.max(1, Math.round((Date.parse(fim) - Date.parse(isoHoje)) / 864e5) + 1);
}

function renderFds() {
  const kVal = $('#fds-valor');
  if (!kVal) return;
  const lazer = caixinhas().find(c => /^lazer/i.test(c.nome));
  const pote = lazer ? lazer.valor : 0;
  const doMes = state.txs.filter(t => t.mes === state.mes && naturezaEfetiva(t) === 'gasto'
    && caixaDoGasto(t, caixinhas().map(c => ({ cat: c.nome, meta: c.valor })))?.cat.match(/lazer/i));
  const { claros, confirmados, pendentes } = separarLazer(doMes);
  const contam = new Set([...claros, ...confirmados]);
  const gastoItens = doMes.filter(t => contam.has(t));
  const gasto = somaAbs(gastoItens);
  const restam = diasRestantesCiclo();
  const emCurso = state.mes === mesAtualISO();
  const livre = pote - gasto;
  const porDia = emCurso ? Math.max(0, livre) / restam : 0;

  $('#fds-label').textContent = emCurso ? 'Pode gastar com Lazer este mês' : `Lazer de ${mesLabel(state.mes)}`;
  kVal.textContent = (livre < 0 ? '−' : '') + fmtBRL.format(Math.abs(livre));
  kVal.className = 'hero-val ' + (livre >= 0 ? 'pos' : 'neg');
  const pct = pote > 0 ? Math.min(100, (gasto / pote) * 100) : (gasto > 0 ? 100 : 0);
  const barra = $('#fds-barra');
  barra.className = 'fds-barra' + (livre < 0 ? ' neg' : pct >= 80 ? ' quase' : '');
  barra.firstElementChild.style.width = pct.toFixed(1) + '%';
  $('#fds-sub').textContent = lazer
    ? `gastou ${fmtBRL.format(gasto)} de ${fmtBRL.format(pote)}` + (emCurso ? ` · ${fmtBRL.format(porDia)}/dia até fechar o mês` : '')
    : 'crie uma caixinha "Lazer" na Meta';

  $('#fds-pote').textContent = fmtBRL.format(pote);
  $('#fds-usado').textContent = fmtBRL.format(gasto);
  $('#fds-restam').textContent = emCurso ? String(restam) : '—';

  const host = $('#fds-lista');
  host.replaceChildren();
  const recentes = gastoItens.slice().sort((a, b) => b.data.localeCompare(a.data));
  if (!recentes.length) host.append(hE('div', 'empty', 'Nada gasto ainda neste mês.'));
  for (const t of recentes) {
    const row = hE('div', 'proj-row');
    const info = hE('span', 'evo-mes', `${diaMes(t.data)} · ${t.contraparte || '—'}`);
    if (String(t.descricao || '').includes('(pendente)')) info.append(hE('small', 'proj-rend', ' pendente'));
    row.append(info, hE('span', 'evo-num neg', fmtBRL.format(Math.abs(t.valor))));
    host.append(row);
  }

  const hostM = $('#fds-mes');
  hostM.replaceChildren();
  if (pendentes.length) {
    hostM.append(hE('div', 'empty', `${pendentes.length} sem certeza se é lazer — marca na aba Início.`));
  }
}

// ---------- simulação: morar junto ----------
// Cenário: sai a caixinha do pai, entra a parte dele nas contas da casa.
// Rascunho por aparelho (localStorage) — mexer no slider não pode gerar
// escrita no banco a cada movimento.
// Valores-base levantados em 12/2026 (Caxias do Sul / RS):
//   energia RGE R$ 1,21/kWh com impostos (200 kWh) · água SAMAE mínima 10 m³
//   R$ 50,58 (+ esgoto) · botijão 13 kg RS R$ 118,40 (ANP) · cesta básica
//   DIEESE Porto Alegre nov/2026 R$ 970,48 por adulto.
const CHAVE_SIM = 'financas_sim_morar_v3';
const SIM_PADRAO = {
  pct: 63,
  rendaEla: 3500,
  linhas: [
    { g: 'Moradia', nome: 'Aluguel', valor: 1500, quem: 'div', base: 'o que ela paga hoje' },
    { g: 'Moradia', nome: 'Condomínio', valor: 200, quem: 'div', base: 'ajustado pro total real de R$ 3.500 que ela gasta hoje' },
    { g: 'Moradia', nome: 'IPTU', valor: 40, quem: 'div', base: '~R$ 720/ano parcelado' },
    { g: 'Moradia', nome: 'Seguro incêndio', valor: 15, quem: 'div', base: 'obrigatório no contrato de aluguel' },
    { g: 'Contas', nome: 'Luz', valor: 200, quem: 'div', base: '~165 kWh × R$ 1,21 (RGE com impostos)' },
    { g: 'Contas', nome: 'Água e esgoto', valor: 70, quem: 'div', base: 'SAMAE: mínima 10 m³ R$ 50,58 + esgoto' },
    { g: 'Contas', nome: 'Gás', valor: 60, quem: 'div', base: 'botijão R$ 118 a cada ~45 dias' },
    { g: 'Contas', nome: 'Internet', valor: 100, quem: 'div', base: 'fibra 500 Mb' },
    { g: 'Comida e casa', nome: 'Mercado (comida)', valor: 1050, quem: 'div', base: '2 pessoas, você almoça fora nos dias úteis; ajustado pro total de R$ 3.500 que ela gasta hoje' },
    { g: 'Comida e casa', nome: 'Limpeza e higiene', valor: 150, quem: 'div', base: 'produtos de limpeza, higiene, papel' },
    { g: 'Comida e casa', nome: 'Delivery da casa', valor: 80, quem: 'div', base: '~4 pedidos/mês juntos' },
    { g: 'Comida e casa', nome: 'Manutenção e utensílios', valor: 35, quem: 'div', base: 'lâmpada, panela, conserto' },
  ],
  entrada: [
    { nome: 'Mudança', valor: 600 },
    { nome: 'Móveis e eletro', valor: 3000 },
  ],
};
const QUEM_ROTULO = { div: 'dividido', eu: 'só eu', ela: 'só ela' };
const QUEM_PROX = { div: 'eu', eu: 'ela', ela: 'div' };

function lerSim() {
  try {
    const s = JSON.parse(localStorage.getItem(CHAVE_SIM));
    if (s && Array.isArray(s.linhas) && Array.isArray(s.entrada)) {
      if (s.ativo == null) s.ativo = true;
      if (!s.inicio) s.inicio = inicioPlano();
      // 65/35 saiu das opções: quem estava nela cai no meio-termo (63/37)
      if (Number(s.pct) === 65) s.pct = 63;
      return s;
    }
  } catch { /* usa o padrão */ }
  return { ...structuredClone(SIM_PADRAO), ativo: true, inicio: inicioPlano() };
}
function gravarSim(s) { localStorage.setItem(CHAVE_SIM, JSON.stringify(s)); }

function campoValor(valor, attrs) {
  const inp = hE('input', 'sim-inp');
  inp.type = 'number'; inp.inputMode = 'decimal'; inp.min = '0'; inp.step = '10';
  inp.value = valor;
  Object.assign(inp.dataset, attrs);
  return inp;
}

// Monta as linhas uma vez só: re-render a cada tecla tiraria o foco do campo.
function montarSim() {
  const host = $('#sim-linhas');
  if (!host || host.childElementCount) return;
  const s = lerSim();
  let grupo = null;
  s.linhas.forEach((l, i) => {
    if (l.g !== grupo) {
      grupo = l.g;
      const h = hE('div', 'sim-grupo');
      h.append(hE('span', null, grupo), hE('span', 'sim-grupo-total', ''));
      h.dataset.g = grupo;
      host.append(h);
    }
    const row = hE('div', 'sim-row');
    row.append(hE('span', 'sim-nome', l.nome));
    const chip = hE('button', 'sim-quem-chip q-' + l.quem, QUEM_ROTULO[l.quem]);
    chip.type = 'button';
    chip.dataset.i = i;
    chip.setAttribute('aria-label', `${l.nome}: quem paga`);
    row.append(chip, campoValor(l.valor, { i }));
    host.append(row);
  });
  const hostE = $('#sim-entrada');
  s.entrada.forEach((e, j) => {
    const row = hE('div', 'sim-row');
    row.append(hE('span', 'sim-nome', e.nome), campoValor(e.valor, { e: j }));
    hostE.append(row);
  });
  const fontes = $('#sim-fontes');
  for (const l of s.linhas) {
    const li = hE('li');
    li.append(hE('b', null, l.nome + ': '), document.createTextNode(l.base));
    fontes.append(li);
  }
  $('#sim-pct').value = s.pct;
  $('#sim-renda-ela').value = s.rendaEla;
}

function calcCasa(s) {
  const pct = s.pct / 100;
  let div = 0, soEu = 0, soEla = 0;
  const porGrupo = {};
  for (const l of s.linhas) {
    const v = Number(l.valor) || 0;
    porGrupo[l.g] = (porGrupo[l.g] || 0) + v;
    if (l.quem === 'eu') soEu += v; else if (l.quem === 'ela') soEla += v; else div += v;
  }
  const casa = div + soEu + soEla;
  const voce = div * pct + soEu;
  const ela = div * (1 - pct) + soEla;
  const entrada = s.entrada.reduce((t, e) => t + (Number(e.valor) || 0), 0);
  return { casa, voce, ela, entrada, porGrupo };
}

function calcSim(s) {
  const sep = orcamento(false), jun = orcamento(true);
  const renda = sep.renda;
  const rendaEla = Number(s.rendaEla) || 0;
  const c = jun.casa;
  return {
    ...c, renda, rendaEla, pai: sep.pai,
    poupaHoje: sep.poupa,
    poupaJunto: jun.poupa,
    pctRendaVoce: renda ? c.voce / renda : 0,
    pctRendaEla: rendaEla ? c.ela / rendaEla : 0,
    pctJusto: rendaEla > 0 ? Math.round((renda / (renda + rendaEla)) * 100) : null,
  };
}

function renderSimulacao() {
  if (!$('#sim-poupa')) return;
  montarSim();
  const s = lerSim();
  const r = calcSim(s);
  const tog = $('#sim-ativo');
  if (tog) tog.checked = !!s.ativo;
  const kIni = $('#sim-inicio-txt');
  if (kIni) kIni.textContent = mesCurto(s.inicio);
  const sinal = v => (v < 0 ? '−' : '+') + fmtBRL.format(Math.abs(v));
  const pctTxt = v => `${Math.round(v * 100)}%`;
  const dif = r.poupaJunto - r.poupaHoje;

  const kP = $('#sim-poupa');
  kP.textContent = sinal(r.poupaJunto);
  kP.className = 'hero-val ' + (r.poupaJunto >= 0 ? 'pos' : 'neg');
  const kVs = $('#sim-vs');
  kVs.textContent = `${sinal(dif)}/mês vs. hoje · sai o pai ${fmtBRL.format(r.pai)}, entra sua parte ${fmtBRL.format(r.voce)}`;
  kVs.className = 'hero-sub ' + (dif >= 0 ? 'pos' : 'neg');
  const kMeta = $('#sim-meta');
  const falta100 = Math.max(0, 100000 - patrimonioTotal());
  const prazoJ = mesesPara(falta100, r.poupaJunto), prazoH = mesesPara(falta100, r.poupaHoje);
  kMeta.textContent = `R$ 100 mil em ${textoPrazo(prazoJ)} (hoje: ${textoPrazo(prazoH)})`;
  kMeta.className = 'hero-sub ' + (r.poupaJunto >= r.poupaHoje ? 'pos' : 'neg');

  $('#sim-hoje').textContent = fmtBRL.format(r.poupaHoje);
  $('#sim-junto').textContent = fmtBRL.format(r.poupaJunto);
  const ano = patrimonioTotal() + r.poupaJunto * 12 - r.entrada;
  const kAno = $('#sim-ano');
  kAno.textContent = fmtBRL.format(ano);
  kAno.className = 'stat-val ' + (ano >= 0 ? 'pos' : 'neg');

  // divisão
  $('#sim-pct-txt').textContent = `${s.pct} / ${100 - s.pct}`;
  $('#sim-voce').textContent = fmtBRL.format(r.voce);
  $('#sim-ela').textContent = fmtBRL.format(r.ela);
  $('#sim-voce-pct').textContent = `${pctTxt(r.pctRendaVoce)} do salário`;
  $('#sim-ela-pct').textContent = r.rendaEla
    ? `${pctTxt(r.pctRendaEla)} da renda · sobra ${fmtBRL.format(r.rendaEla - r.ela)}`
    : '';
  // presets: 50/50 · meio-termo · proporcional à renda (os dois pesam igual)
  const bJusto = $('#sim-preset-justo');
  const bMeio = $('#sim-preset-meio');
  if (r.pctJusto != null) {
    const meio = Math.round((50 + r.pctJusto) / 2);
    bJusto.dataset.p = r.pctJusto;
    bJusto.textContent = `${r.pctJusto}/${100 - r.pctJusto}`;
    bMeio.dataset.p = meio;
    bMeio.textContent = `${meio}/${100 - meio}`;
    bJusto.hidden = bMeio.hidden = false;
  } else {
    bJusto.hidden = bMeio.hidden = true;
  }
  for (const b of document.querySelectorAll('#sim-presets button')) {
    b.setAttribute('aria-pressed', String(Number(b.dataset.p) === s.pct));
  }
  const kVer = $('#sim-veredito');
  const gap = r.pctRendaEla - r.pctRendaVoce;
  if (!r.rendaEla) {
    kVer.textContent = '';
  } else if (Math.abs(gap) < 0.02) {
    kVer.textContent = `Equilibrado: os dois comprometem ~${pctTxt(r.pctRendaVoce)} do que ganham.`;
    kVer.className = 'sim-veredito ok';
  } else if (gap > 0) {
    kVer.textContent = `Pesa mais pra ela: ${pctTxt(r.pctRendaEla)} da renda dela contra ${pctTxt(r.pctRendaVoce)} da sua. Pra pesar igual seria ${r.pctJusto}/${100 - r.pctJusto}.`;
    kVer.className = 'sim-veredito alerta';
  } else {
    kVer.textContent = `Pesa mais pra você: ${pctTxt(r.pctRendaVoce)} do seu salário contra ${pctTxt(r.pctRendaEla)} da renda dela.`;
    kVer.className = 'sim-veredito';
  }

  // totais
  $('#sim-casa').textContent = fmtBRL.format(r.casa);
  for (const h of document.querySelectorAll('.sim-grupo')) {
    h.querySelector('.sim-grupo-total').textContent = fmtBRL.format(r.porGrupo[h.dataset.g] || 0);
  }
  $('#sim-entrada-total').textContent = fmtBRL.format(r.entrada);
}

let simRenderT;
function cascataSim() {
  renderSimulacao();
  clearTimeout(simRenderT);
  simRenderT = setTimeout(render, 350); // Meta/Plano/Evolução dependem daqui
}

function ligarSimulacao() {
  const view = $('#view-simular');
  if (!view) return;
  const tog = $('#sim-ativo');
  if (tog) tog.addEventListener('change', () => {
    const s = lerSim();
    s.ativo = tog.checked;
    gravarSim(s);
    render();
  });
  view.addEventListener('input', e => {
    const t = e.target;
    const s = lerSim();
    if (t.id === 'sim-pct') s.pct = Number(t.value);
    else if (t.id === 'sim-renda-ela') s.rendaEla = Number(t.value) || 0;
    else if (t.dataset.i != null) s.linhas[Number(t.dataset.i)].valor = Number(t.value) || 0;
    else if (t.dataset.e != null) s.entrada[Number(t.dataset.e)].valor = Number(t.value) || 0;
    else return;
    gravarSim(s);
    cascataSim();
  });
  view.addEventListener('click', e => {
    const chip = e.target.closest('.sim-quem-chip');
    if (chip) {
      const s = lerSim();
      const l = s.linhas[Number(chip.dataset.i)];
      l.quem = QUEM_PROX[l.quem] || 'div';
      chip.textContent = QUEM_ROTULO[l.quem];
      chip.className = 'sim-quem-chip q-' + l.quem;
      gravarSim(s);
      cascataSim();
      return;
    }
    const preset = e.target.closest('#sim-presets button[data-p]');
    if (preset) {
      const s = lerSim();
      s.pct = Number(preset.dataset.p);
      $('#sim-pct').value = s.pct;
      gravarSim(s);
      cascataSim();
      return;
    }
    if (e.target.id === 'sim-reset') {
      if (!confirm('Voltar todos os valores da simulação pro padrão?')) return;
      localStorage.removeItem(CHAVE_SIM);
      for (const id of ['#sim-linhas', '#sim-entrada', '#sim-fontes']) $(id).replaceChildren();
      cascataSim();
    }
  });
}

// ---------- navegação ----------
function mostrarView(view) {
  state.view = view;
  for (const b of document.querySelectorAll('.tab')) {
    b.setAttribute('aria-selected', String(b.dataset.view === view));
  }
  for (const v of ['resumo', 'meta', 'cortar', 'fds', 'evolucao', 'simular', 'importar', 'revisar', 'regras', 'backup']) {
    $('#view-' + v).hidden = v !== view;
  }
  render();
}

function ligarNavegacao() {
  for (const b of document.querySelectorAll('.tab')) {
    b.addEventListener('click', () => mostrarView(b.dataset.view));
  }
  const move = delta => {
    const meses = mesesNavegaveis();
    const i = meses.indexOf(state.mes);
    const novo = meses[i + delta];
    if (novo) { state.mes = novo; render(); }
  };
  $('#mes-prev').addEventListener('click', () => move(-1));
  $('#mes-next').addEventListener('click', () => move(1));
  $('#tx-filtro-cat').addEventListener('change', e => {
    state.filtroCategoria = e.target.value;
    renderTabela();
  });
  const bPatri = $('#btn-patri-novo');
  if (bPatri) bPatri.addEventListener('click', novoPatrimonio);
  const evoPeriodo = $('#evo-periodo');
  if (evoPeriodo) {
    evoPeriodo.addEventListener('click', e => {
      const b = e.target.closest('button[data-p]');
      if (!b) return;
      state.evoPeriodo = Number(b.dataset.p);
      if (!ehEla()) renderEvolucao();
    });
  }
  for (const btn of document.querySelectorAll('.th-sort')) {
    btn.addEventListener('click', () => {
      const campo = btn.dataset.campo;
      if (state.ordenacao.campo === campo) {
        state.ordenacao.direcao = state.ordenacao.direcao === 'asc' ? 'desc' : 'asc';
      } else {
        state.ordenacao = { campo, direcao: 'desc' };
      }
      renderTabela();
    });
  }
  for (const btn of document.querySelectorAll('.rev-sort')) {
    btn.addEventListener('click', () => {
      const campo = btn.dataset.campo;
      if (state.ordenacaoRevisar.campo === campo) {
        state.ordenacaoRevisar.direcao = state.ordenacaoRevisar.direcao === 'asc' ? 'desc' : 'asc';
      } else {
        state.ordenacaoRevisar = { campo, direcao: 'desc' };
      }
      renderRevisar();
    });
  }
  const tRev = $('#tile-revisar');
  tRev.addEventListener('click', () => mostrarView('revisar'));
  tRev.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); mostrarView('revisar'); }
  });
  const btnCaixa = $('#btn-nova-caixinha');
  if (btnCaixa) {
    btnCaixa.addEventListener('click', async () => {
      const nome = prompt('Caixinha (ex.: Pai, Psicólogo, Remédio, Gasolina, Guardar)');
      if (!nome) return;
      const valor = prompt(`Quanto por mês pra "${nome}"? (ex.: 2000)`);
      if (valor == null) return;
      await salvarCaixinha(nome, valor);
    });
  }
  let rzT;
  addEventListener('resize', () => {
    clearTimeout(rzT);
    rzT = setTimeout(() => { renderChart(); renderProgressoCiclo(); renderEvolucao(); renderProjecao(); }, 150);
  });
}

// ---------- ciclo de vida ----------
async function recarregar(rerender = true) {
  state.txsOriginais = await store.listarTransacoes();
  state.regras = await store.listarRegras();
  state.categoriasCustom = await store.listarCategoriasCustom();
  const comRateio = realocarAssinaturas(expandirRateios(state.txsOriginais, rateiosComAuto(state.txsOriginais, state.categoriasCustom)));
  state.txs = aplicarCiclo(comRateio);
  const meses = mesesNavegaveis();
  if (!state.mes || !meses.includes(state.mes)) state.mes = mesPadrao(meses);
  if (rerender) render();
}

// aplica o perfil na interface: botão ativo, Início escondido pra ela
document.addEventListener('click', e => {
  if (e.target.closest && e.target.closest('#sync-topo')) mostrarView('backup');
});

function renderPerfil() {
  const ela = ehEla();
  for (const b of document.querySelectorAll('#perfil-seg button')) {
    b.setAttribute('aria-pressed', String(b.dataset.perfil === (ela ? 'ela' : 'eu')));
  }
  const tabInicio = document.querySelector('.tab[data-view="resumo"]');
  if (tabInicio) tabInicio.hidden = ela;
  const tabFds = document.querySelector('.tab[data-view="fds"]');
  if (tabFds) tabFds.hidden = ela;
  const real = $('#evo-real');
  if (real) real.hidden = ela;
  for (const id of ['#mi-card', '#mi-card-marcos', '#mi-card-regras']) { const c = $(id); if (c) c.hidden = ela; }
}

function render() {
  renderPerfil();
  const meses = mesesNavegaveis();
  const i = meses.indexOf(state.mes);
  $('#mes-label').textContent = state.mes ? mesLabel(state.mes) : 'Sem dados';
  const per = $('#mes-periodo');
  if (per) per.textContent = state.mes ? periodoCiclo(state.mes) : '';
  $('#mes-prev').disabled = i <= 0;
  $('#mes-next').disabled = i < 0 || i >= meses.length - 1;
  renderKpis();
  renderChart();
  renderProgressoCiclo();
  if (!ehEla()) renderEvolucao();
  renderProjecao();
  renderSimulacao();
  renderTabela();
  renderMeta();
  if (!ehEla()) { renderFds(); renderMilhao(); }
  renderRevisar();
  renderRegras();
  renderBackupInfo();
}

async function init() {
  if (DEMO) $('#demo-badge').hidden = false;
  ligarNavegacao();
  ligarImportacao();
  ligarRegras();
  ligarBackup();
  ligarSincronizacao();
  ligarSimulacao();
  ligarNotificacoes();
  const segPerfil = $('#perfil-seg');
  if (segPerfil) {
    segPerfil.addEventListener('click', e => {
      const b = e.target.closest('button[data-perfil]');
      if (b) trocarPerfil(b.dataset.perfil);
    });
  }
  try {
    await recarregar(false);
  } catch (err) {
    document.querySelector('main').replaceChildren(
      hE('div', 'aviso',
        'Não foi possível abrir o armazenamento local deste navegador (' + err.message + '). ' +
        'Isso costuma acontecer em modo de navegação privada/anônima ou com o armazenamento bloqueado. ' +
        'Tente numa janela normal do navegador.'));
    return;
  }
  if (!DEMO && sync.autenticado()) await sincronizarSeLogado(false);
  if (!state.txs.length && !DEMO) mostrarView('importar');
  else render();

  // Sincronização "passiva": pega o que outro aparelho mandou, sem precisar
  // clicar em nada — quando a aba volta a ficar visível (trocou de app e
  // voltou) e a cada 2min enquanto fica aberta.
  if (!DEMO) {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') sincronizarSeLogado(false);
    });
    // app instalado no celular volta do segundo plano sem recarregar a página:
    // pageshow/focus/online cobrem os casos em que visibilitychange não dispara
    addEventListener('pageshow', () => sincronizarSeLogado(false));
    addEventListener('focus', () => sincronizarSeLogado(false));
    addEventListener('online', () => sincronizarSeLogado(false));
    setInterval(() => sincronizarSeLogado(false), 2 * 60 * 1000);
  }

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
}

init();
