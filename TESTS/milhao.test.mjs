import { test } from 'node:test';
import assert from 'node:assert/strict';
import { projetar, rendMesIpcaMais } from '../APP/js/milhao.js';

const semJuros = () => ({ rendMes: 0, inflMes: 0 });

test('sem juros: 100 mil + 10 mil/mês chega em 1 mi no mês 90', () => {
  const r = projetar({ base: 100000, mesInicio: '2027-01', aporte: () => 10000, taxas: semJuros, marcos: [500000] });
  assert.equal(r.meses, 90);
  assert.equal(r.marcos[500000], 40);
});

test('inflação come o alvo: com 1%/mês de inflação e 0 de rendimento, demora mais', () => {
  const r = projetar({ base: 0, mesInicio: '2027-01', aporte: () => 10000, taxas: () => ({ rendMes: 0, inflMes: 0.001 }) });
  assert.ok(r.meses > 100);
});

test('entrada do apê sai uma vez', () => {
  const a = projetar({ base: 0, mesInicio: '2027-01', aporte: () => 10000, taxas: semJuros });
  const b = projetar({ base: 0, mesInicio: '2027-01', aporte: () => 10000, taxas: semJuros, entrada: m => m === '2027-01' ? 10000 : 0 });
  assert.equal(b.meses, a.meses + 1);
});

test('aporte sobe com a inflação: o valor em R$ de hoje cresce igual a sem inflação', () => {
  const sem = projetar({ base: 0, mesInicio: '2027-01', aporte: () => 10000, taxas: semJuros });
  const com = projetar({ base: 0, mesInicio: '2027-01', aporte: () => 10000, taxas: () => ({ rendMes: 0.003, inflMes: 0.003 }) });
  assert.equal(com.meses, sem.meses);
});

test('nunca chega: devolve null', () => {
  const r = projetar({ base: 0, mesInicio: '2027-01', aporte: () => 0, taxas: semJuros, maxMeses: 24 });
  assert.equal(r.meses, null);
});

test('IPCA+ 7,21% com IPCA 4% dá ~5,3% real líquido ao ano', () => {
  const m = rendMesIpcaMais(0.0721, 0.04);
  const real = Math.pow(1 + m, 12) / 1.04 - 1;
  assert.ok(real > 0.050 && real < 0.056, real);
});
