import { test } from 'node:test';
import assert from 'node:assert/strict';
import { criarCiclos, datasDeSalario, somarMesCiclo } from '../APP/js/ciclo.js';

const c = criarCiclos(['2026-10-09', '2026-11-10', '2026-12-10']);

test('dia do salário começa o ciclo; véspera fica no anterior', () => {
  assert.equal(c.cicloDe('2026-12-10'), '2026-12');
  assert.equal(c.cicloDe('2026-12-09'), '2026-11');
  assert.equal(c.cicloDe('2026-11-10'), '2026-11');
  assert.equal(c.cicloDe('2026-11-09'), '2026-10');
});

test('salário que caiu dia 9 começa o ciclo no dia 9', () => {
  assert.equal(c.cicloDe('2026-10-09'), '2026-10');
  assert.equal(c.cicloDe('2026-10-08'), '2026-09');
  assert.equal(c.inicioDe('2026-10'), '2026-10-09');
});

test('mês sem salário usa o dia 10; virada de ano', () => {
  assert.equal(c.cicloDe('2027-01-09'), '2026-12');
  assert.equal(c.cicloDe('2027-01-10'), '2027-01');
  assert.equal(c.cicloDe('2026-01-05'), '2025-12');
  assert.equal(c.fimDe('2026-12'), '2027-01-09');
  assert.equal(c.fimDe('2026-09'), '2026-10-08');
});

test('datasDeSalario pega só entrada grande de renda', () => {
  const txs = [
    { data: '2026-12-10', valor: 11275.08, cat: 'Renda' },
    { data: '2026-12-11', valor: 500, cat: 'Renda' },
    { data: '2026-12-12', valor: 9000, cat: 'Movimentações internas' },
  ];
  assert.deepEqual(datasDeSalario(txs, 11275.08, t => t.cat === 'Renda'), ['2026-12-10']);
  assert.deepEqual(datasDeSalario(txs, 0, () => true), []);
});

test('somarMesCiclo', () => {
  assert.equal(somarMesCiclo('2026-12', 1), '2027-01');
  assert.equal(somarMesCiclo('2026-01', -1), '2025-12');
});
