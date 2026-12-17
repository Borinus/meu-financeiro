import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  dataLocal, documentoNoFormatoDoExtrato, contaParaTransacao, cartaoParaTransacao,
  converterPluggy, separarJaImportadas,
} from '../APP/js/parser-pluggy.js';

test('dataLocal converte UTC pra data do Brasil', () => {
  assert.equal(dataLocal('2026-11-29T01:45:54.462Z'), '2026-11-28');
  assert.equal(dataLocal('2026-11-29T15:00:00.000Z'), '2026-11-29');
  assert.equal(dataLocal('lixo'), null);
});

test('documento: CPF vira máscara do extrato, CNPJ formatado', () => {
  assert.equal(documentoNoFormatoDoExtrato({ type: 'CPF', value: '12345678901' }), '•••.456.789-••');
  assert.equal(documentoNoFormatoDoExtrato({ type: 'CNPJ', value: '12345678000199' }), '12.345.678/0001-99');
  assert.equal(documentoNoFormatoDoExtrato(null), null);
});

test('conta: Pix enviado vira formato do extrato e pega documento', () => {
  const tx = contaParaTransacao({
    id: 'abc', date: '2026-11-06T01:16:58.484Z', amount: -80,
    description: 'Transferência enviada pelo Pix|LOJA EXEMPLO LTDA',
    paymentData: { receiver: { documentNumber: { type: 'CNPJ', value: '12345678000199' } } },
  });
  assert.equal(tx.id, 'pluggy|abc');
  assert.equal(tx.data, '2026-11-05');
  assert.equal(tx.descricao, 'Transferência enviada pelo Pix - LOJA EXEMPLO LTDA');
  assert.equal(tx.contraparte, 'LOJA EXEMPLO LTDA');
  assert.equal(tx.documento, '12.345.678/0001-99');
  assert.equal(tx.natureza, 'gasto');
  assert.equal(tx.origem, 'extrato');
});

test('conta: RDB, fatura e investimentos são internos', () => {
  for (const d of ['Aplicação RDB', 'Resgate RDB', 'Pagamento de fatura', 'Valor recebido de Investimentos', 'Compra de Renda Variável']) {
    const tx = contaParaTransacao({ id: 'x', date: '2026-11-10T15:00:00Z', amount: d.startsWith('Valor') || d.startsWith('Resgate') ? 100 : -100, description: d });
    assert.equal(tx.natureza, 'interna', d);
  }
});

test('cartão: inverte o sinal, usa data da fatura e reais em compra em dólar', () => {
  const tx = cartaoParaTransacao({
    id: 'k1', date: '2026-11-16T10:00:00Z', amount: 19.01, amountInAccountCurrency: 114.4, currencyCode: 'USD',
    description: 'Anthropic* Claude Sub', creditCardMetadata: { billPostDate: '2026-11-17' },
  });
  assert.equal(tx.valor, -114.4);
  assert.equal(tx.data, '2026-11-17');
  assert.equal(tx.natureza, 'gasto');
  assert.equal(tx.origem, 'fatura');
  assert.equal(tx.contraparte, 'Anthropic* Claude Sub');
});

test('cartão: pagamento recebido é interno; estorno é renda; parcela vem do metadata', () => {
  const pag = cartaoParaTransacao({ id: 'p', date: '2026-11-10T12:00:00Z', amount: -1934.57, description: 'Pagamento recebido', creditCardMetadata: { billPostDate: '2026-11-10' } });
  assert.equal(pag.natureza, 'interna');
  assert.equal(pag.contraparte, 'Nubank — pagamento de fatura');
  const est = cartaoParaTransacao({ id: 'e', date: '2026-11-10T12:00:00Z', amount: -20, description: 'Estorno de Uber - NuPay', creditCardMetadata: {} });
  assert.equal(est.natureza, 'renda');
  const parc = cartaoParaTransacao({ id: 'c', date: '2026-11-10T12:00:00Z', amount: 100, description: 'Loja', creditCardMetadata: { installmentNumber: 2, totalInstallments: 6 } });
  assert.equal(parc.parcela, '2/6');
});

test('converterPluggy ignora pendentes', () => {
  const lista = [
    { id: '1', status: 'POSTED', date: '2026-11-10T12:00:00Z', amount: 10, description: 'A' },
    { id: '2', status: 'PENDING', date: '2026-11-10T12:00:00Z', amount: 10, description: 'B' },
  ];
  assert.equal(converterPluggy(lista, 'CREDIT').length, 1);
});

test('separarJaImportadas: casa com CSV por data+valor, conta repetidos, tolera ±1 dia', () => {
  const existentes = [
    { id: 'csv1', origem: 'fatura', data: '2026-11-28', valor: -14 },
    { id: 'csv2', origem: 'fatura', data: '2026-11-28', valor: -14 },
    { id: 'uuid-extrato', origem: 'extrato', data: '2026-11-26', valor: -4613.11 },
  ];
  const novas = [
    { id: 'pluggy|a', origem: 'fatura', data: '2026-11-28', valor: -14 },
    { id: 'pluggy|b', origem: 'fatura', data: '2026-11-28', valor: -14 },
    { id: 'pluggy|c', origem: 'fatura', data: '2026-11-28', valor: -14 }, // 3º café: novo
    { id: 'pluggy|d', origem: 'extrato', data: '2026-11-27', valor: -4613.11 }, // 1 dia depois
    { id: 'pluggy|e', origem: 'extrato', data: '2026-12-05', valor: -50 },
  ];
  const { inserir, duplicadas } = separarJaImportadas(novas, existentes);
  assert.deepEqual(inserir.map(t => t.id), ['pluggy|c', 'pluggy|e']);
  assert.equal(duplicadas.length, 3);
});

test('separarJaImportadas: rodar de novo não duplica (id pluggy já existe)', () => {
  const existentes = [{ id: 'pluggy|e', origem: 'extrato', data: '2026-12-05', valor: -50 }];
  const { inserir } = separarJaImportadas([{ id: 'pluggy|e', origem: 'extrato', data: '2026-12-05', valor: -50 }], existentes);
  assert.equal(inserir.length, 0);
});
