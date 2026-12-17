import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analisarHistorico, grupoLivre } from '../APP/js/analise.js';

const tx = (mes, dia, valor, contraparte, categoria, nat = 'gasto') =>
  ({ id: `${mes}-${dia}-${contraparte}-${valor}`, mes, data: `${mes}-${String(dia).padStart(2, '0')}`, valor, contraparte, categoria, nat });
const MESES = ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'];
const caixas = [{ cat: 'Psicólogo', meta: 320 }, { cat: 'Lazer', meta: 1000 }];
const caixaDoGasto = (t, l) => /alex/i.test(t.contraparte) ? l[0] : l[1];
const ehAlmoco = t => /restaurantefixo/i.test(t.contraparte);
const rodar = txs => analisarHistorico(txs, { natureza: t => t.nat, ehAlmoco, caixaDoGasto, caixas,
  planoGuarda: 8000 - 1320, planoRenda: 8000, mesAtual: '2026-12' });

function historico() {
  const l = [];
  MESES.forEach((m, i) => {
    l.push(tx(m, 10, 8000, 'Salário', 'Renda', 'renda'));
    l.push(tx(m, 5, -480, 'Alex', 'Saúde'));                 // psicólogo: real 480 x meta 320
    const vezes = i < 3 ? 4 : 12;                             // comer fora triplicou
    for (let k = 0; k < vezes; k++) l.push(tx(m, 1 + k, -100, 'Pizzaria', 'Alimentação fora'));
    l.push(tx(m, 20, -30, 'Restaurantefixo', 'Alimentação fora'));
  });
  return l;
}

test('plano × real e a diferença fecham com os desvios', () => {
  const r = rodar(historico());
  assert.deepEqual(r.rec, ['2026-09', '2026-10', '2026-11']);
  assert.equal(r.real.renda, 8000);
  assert.equal(r.real.gasto, 480 + 1200 + 30);
  assert.equal(r.real.guardou, 8000 - 1710);
  assert.equal(r.gap, 6680 - 6290);
  const soma = r.desvios.reduce((s, d) => s + d.dif, 0);
  assert.equal(Math.round(soma), Math.round(r.gap));
  const psi = r.desvios.find(d => d.nome === 'Psicólogo');
  assert.equal(psi.tipo, 'meta');
  assert.equal(psi.real, 480);
});

test('dentro do Lazer separa comer fora do almoço; comer fora mostra vezes e ticket', () => {
  const r = rodar(historico());
  const nov = r.lazer.porMes.find(m => m.mes === '2026-11');
  assert.equal(nov.partes['Comer fora'], 1200);
  assert.equal(nov.partes['Café e lanche'], 0);
  const cf = r.comerFora.find(m => m.mes === '2026-11');
  assert.equal(cf.vezes, 12);
  assert.equal(cf.ticket, 100);
});

test('plano de corte: comer fora 2× por semana economiza (12 − 8) × ticket', () => {
  const a = rodar(historico()).acoes.find(x => x.id === 'comer-fora');
  assert.equal(a.economia, 400);
});

test('saúde nunca vira ação de corte', () => {
  const r = rodar(historico());
  assert.ok(!r.acoes.some(a => /psic|sa[uú]de|alex/i.test(a.titulo)));
});

test('grupoLivre', () => {
  assert.equal(grupoLivre({ categoria: 'Alimentação fora', contraparte: 'iFood - NuPay', valor: -80 }, ehAlmoco), 'Delivery');
  assert.equal(grupoLivre({ categoria: 'Alimentação fora', contraparte: 'Minascafeteria', valor: -9 }, ehAlmoco), 'Café e lanche');
  assert.equal(grupoLivre({ categoria: 'Transferências pessoais', contraparte: 'X', valor: -50 }, ehAlmoco), 'Pix p/ pessoas');
});
