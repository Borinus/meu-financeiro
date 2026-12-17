// Testes das funções puras de validação em db.js (usadas ao restaurar backup —
// arquivo editável fora do app, nunca confiar sem checar). REQ-009.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { transacaoValida, regraValida, categoriaCustomValida, separarNovas } from '../APP/js/db.js';

const txOk = () => ({
  id: 't1', data: '2026-07-10', mes: '2026-07', valor: -50, natureza: 'gasto',
  descricao: 'x', contraparte: 'x', categoria: null, categoriaOrigem: null,
});

test('transacaoValida aceita um registro bem formado', () => {
  assert.equal(transacaoValida(txOk()), true);
});

test('transacaoValida rejeita campos ausentes ou inconsistentes', () => {
  assert.equal(transacaoValida(null), false);
  assert.equal(transacaoValida({ ...txOk(), id: '' }), false);
  assert.equal(transacaoValida({ ...txOk(), data: '10/07/2026' }), false); // formato errado
  assert.equal(transacaoValida({ ...txOk(), mes: '2026-08' }), false); // não bate com data
  assert.equal(transacaoValida({ ...txOk(), valor: 0 }), false);
  assert.equal(transacaoValida({ ...txOk(), valor: NaN }), false);
  assert.equal(transacaoValida({ ...txOk(), natureza: 'lucro' }), false); // fora do enum
});

test('regraValida aceita e rejeita', () => {
  assert.equal(regraValida({ id: 'r1', padrao: 'loja', categoria: 'Compras' }), true);
  assert.equal(regraValida(null), false);
  assert.equal(regraValida({ id: '', padrao: 'x', categoria: 'y' }), false);
  assert.equal(regraValida({ id: 'r1', padrao: '   ', categoria: 'y' }), false);
  assert.equal(regraValida({ id: 'r1', padrao: 'x', categoria: '' }), false);
});

test('categoriaCustomValida aceita nomes razoáveis e rejeita o resto', () => {
  assert.equal(categoriaCustomValida('Minha Empresa Ltda'), true);
  assert.equal(categoriaCustomValida(''), false);
  assert.equal(categoriaCustomValida('   '), false);
  assert.equal(categoriaCustomValida(null), false);
  assert.equal(categoriaCustomValida(123), false);
  assert.equal(categoriaCustomValida('x'.repeat(61)), false);
  assert.equal(categoriaCustomValida('x'.repeat(60)), true);
});

test('separarNovas deduplica por id (REQ-004)', () => {
  const { novas, duplicadas } = separarNovas(['a', 'b'], [{ id: 'a' }, { id: 'c' }, { id: 'c' }, { id: 'd' }]);
  assert.deepEqual(novas.map(t => t.id), ['c', 'd']);
  assert.deepEqual(duplicadas.map(t => t.id), ['a', 'c']);
});
