import { test } from 'node:test';
import assert from 'node:assert/strict';
import { somarMeses, mesmaDataEm, lerRateios, chaveRateio, expandirRateios, realocarAssinaturas } from '../APP/js/rateio.js';

test('somarMeses vira o ano', () => {
  assert.equal(somarMeses('2026-12', 1), '2027-01');
  assert.equal(somarMeses('2026-11', 3), '2027-02');
});

test('mesmaDataEm limita ao fim do mês', () => {
  assert.equal(mesmaDataEm('2026-12-31', '2027-02'), '2027-02-28');
  assert.equal(mesmaDataEm('2026-12-10', '2027-01'), '2027-01-10');
});

test('lerRateios aceita id com :: e ignora lixo', () => {
  const m = lerRateios([chaveRateio('fatura|2026-12-10|X::Y|270|0', 2), 'rateio::abc::1', 'caixa::Lazer::1000', 'rateio::z::99']);
  assert.equal(m.size, 1);
  assert.equal(m.get('fatura|2026-12-10|X::Y|270|0').n, 2);
});

test('remédio de R$ 270 em 2 meses vira 2 × 135, dez e jan', () => {
  const tx = { id: 'a', mes: '2026-12', data: '2026-12-10', valor: -270, categoria: 'Saúde' };
  const out = expandirRateios([tx, { id: 'b', mes: '2026-12', data: '2026-12-11', valor: -5 }], lerRateios([chaveRateio('a', 2)]));
  assert.equal(out.length, 3);
  const partes = out.filter(t => t._rateio);
  assert.deepEqual(partes.map(t => [t.mes, t.data, t.valor]), [['2026-12', '2026-12-10', -135], ['2027-01', '2027-01-10', -135]]);
  assert.equal(partes[1].categoria, 'Saúde');
  assert.equal(partes[0]._rateio.de, 'a');
});

test('facul: 2 parcelas pagas em dez com -2 viram nov + dez', () => {
  const tx = { id: 'f', mes: '2026-12', data: '2026-12-08', valor: -1310.29 };
  const out = expandirRateios([tx], lerRateios([chaveRateio('f', -2)]));
  assert.deepEqual(out.map(t => [t.mes, t.data]), [['2026-11', '2026-11-08'], ['2026-12', '2026-12-08']]);
  assert.equal(Math.round(out.reduce((s, t) => s + t.valor, 0) * 100), -131029);
  assert.ok(out.every(t => t._rateio.mesOrigem === '2026-12' && t._rateio.sentido === -1));
});

test('YouTube: out vazio e nov com 2 → a primeira de nov conta em out', () => {
  const yt = (id, data) => ({ id, mes: data.slice(0, 7), data, valor: -16.9, contraparte: 'Google Youtube' });
  const txs = [yt('a', '2026-09-04'), { id: 'x', mes: '2026-10', data: '2026-10-10', valor: -5, contraparte: 'Padaria' },
    yt('b', '2026-11-04'), yt('c', '2026-11-30')];
  const out = realocarAssinaturas(txs);
  const b = out.find(t => t.id === 'b');
  assert.equal(b.mes, '2026-10');
  assert.equal(b.data, '2026-10-04');
  assert.equal(b._rateio.mesOrigem, '2026-11');
  assert.equal(out.find(t => t.id === 'c').mes, '2026-11');
  assert.equal(out.find(t => t.id === 'a')._rateio, undefined);
});

test('assinatura: mês vazio sem mês dobrado depois não mexe; IOF fica fora', () => {
  const txs = [
    { id: 'a', mes: '2026-05', data: '2026-05-28', valor: -16.9, contraparte: 'Google Youtube' },
    { id: 'z', mes: '2026-06', data: '2026-06-10', valor: -5, contraparte: 'Padaria' },
    { id: 'b', mes: '2026-07', data: '2026-07-04', valor: -16.9, contraparte: 'Google Youtube' },
    { id: 'i1', mes: '2026-07', data: '2026-07-04', valor: -4, contraparte: 'IOF de "Anthropic* Claude Sub"' },
    { id: 'i2', mes: '2026-07', data: '2026-07-05', valor: -4, contraparte: 'IOF de "Anthropic* Claude Sub"' },
  ];
  assert.equal(realocarAssinaturas(txs), txs);
});

test('centavos fecham a soma exata', () => {
  const out = expandirRateios([{ id: 'c', mes: '2026-12', data: '2026-12-01', valor: -100 }], lerRateios([chaveRateio('c', 3)]));
  assert.deepEqual(out.map(t => t.valor), [-33.33, -33.33, -33.34]);
  assert.equal(Math.round(out.reduce((s, t) => s + t.valor, 0) * 100), -10000);
});
