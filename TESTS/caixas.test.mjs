import { test } from 'node:test';
import assert from 'node:assert/strict';
import { separarLazer, lazerClaro } from '../APP/js/caixas.js';

const t = (cat, over = {}) => ({ categoria: cat, contraparte: 'X', valor: -10, ...over });

test('Lazer e comer fora (sem almoço) são claros', () => {
  assert.ok(lazerClaro(t('Lazer')));
  assert.ok(lazerClaro(t('Alimentação fora')));
  assert.ok(!lazerClaro(t('Alimentação fora', { contraparte: 'Restaurante Exemplo' })));
});

test('Outros/Compras/Transferências/Mercado/Contas sem marca viram pendente, não contam', () => {
  const gastos = [t('Lazer'), t('Outros'), t('Compras'), t('Transferências pessoais')];
  const r = separarLazer(gastos);
  assert.equal(r.claros.length, 1);
  assert.equal(r.pendentes.length, 3);
  assert.equal(r.confirmados.length, 0);
});

test('marca sim entra como confirmado; marca nao não entra em lugar nenhum', () => {
  const gastos = [t('Outros', { lazerMarca: 'sim' }), t('Outros', { lazerMarca: 'nao' }), t('Outros')];
  const r = separarLazer(gastos);
  assert.equal(r.confirmados.length, 1);
  assert.equal(r.pendentes.length, 1);
});
