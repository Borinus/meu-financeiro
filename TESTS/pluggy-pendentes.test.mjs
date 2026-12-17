import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pendentesDoCartao, casarPendente, PREFIXO_PEND, MARCA_PEND, cartaoParaTransacao } from '../APP/js/parser-pluggy.js';

const pend = {
  id: 'k9', status: 'PENDING', date: '2026-12-13T21:30:00Z', amount: 83.3,
  description: 'Jnf Foods', creditCardMetadata: { transactionDateTime: '2026-12-13T21:30:00Z' },
};

test('pendente do cartão entra com id próprio, data da compra e marca', () => {
  const [p] = pendentesDoCartao([pend, { ...pend, id: 'x', status: 'POSTED' }]);
  assert.equal(p.id, PREFIXO_PEND + 'k9');
  assert.equal(p.data, '2026-12-13'); // sábado 18h30 no Brasil
  assert.equal(p.valor, -83.3);
  assert.ok(p.descricao.includes(MARCA_PEND));
  assert.equal(p.natureza, 'gasto');
  assert.equal(p.contraparte, 'Jnf Foods');
});

test('compra confirmada acha a pendente pelo id do Pluggy', () => {
  const db = [{ id: PREFIXO_PEND + 'k9', data: '2026-12-13', valor: -83.3, origem: 'fatura', contraparte: 'Jnf Foods' }];
  const postada = cartaoParaTransacao({ ...pend, status: 'POSTED', creditCardMetadata: { billPostDate: '2026-12-15' } });
  assert.equal(casarPendente(postada, db), db[0]);
});

test('sem o mesmo id, casa por valor + lugar em até 35 dias (e não casa duas vezes)', () => {
  const db = [{ id: PREFIXO_PEND + 'outro', data: '2026-12-13', valor: -83.3, origem: 'fatura', contraparte: 'Jnf Foods' }];
  const postada = { id: 'pluggy|novo', data: '2026-12-15', valor: -83.3, origem: 'fatura', contraparte: 'Jnf Foods' };
  const achou = casarPendente(postada, db);
  assert.equal(achou, db[0]);
  achou.usado = true;
  assert.equal(casarPendente(postada, db), null);
  assert.equal(casarPendente({ ...postada, contraparte: 'Outro Lugar' }, [{ ...db[0], usado: false }]), null);
  assert.equal(casarPendente({ ...postada, data: '2027-01-25' }, [{ ...db[0], usado: false }]), null); // 43 dias, fora da janela
});
