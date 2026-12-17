// Testes do parser do extrato (REQ-001). Rodar a partir da raiz do projeto:
// node --test  (ou, listando os arquivos: node --test "TESTS/*.test.mjs")
// Fixtures sintéticas — somente nomes de empresas fictícias ou órgãos públicos.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  dividirCSV, linhaEmBranco, dataParaISO, extrairContraparte, derivarNatureza, ehSaque, parseExtratoCSV,
} from '../APP/js/parser-extrato.js';

const CAB = 'Data,Valor,Identificador,Descrição';

test('dataParaISO converte DD/MM/AAAA', () => {
  assert.equal(dataParaISO('03/07/2026'), '2026-07-03');
  assert.equal(dataParaISO('31/12/2025'), '2025-12-31');
  assert.equal(dataParaISO('2026-07-03'), null);
  assert.equal(dataParaISO('99/99/2026'), null);
  assert.equal(dataParaISO(''), null);
});

test('dividirCSV respeita aspas e quebras de linha', () => {
  const linhas = dividirCSV('a,b\n"x, y",z\n"com ""aspas""",w');
  assert.deepEqual(linhas, [['a', 'b'], ['x, y', 'z'], ['com "aspas"', 'w']]);
});

test('dividirCSV ignora BOM e preserva linhas em branco (para a numeração de linha bater)', () => {
  const linhas = dividirCSV('﻿a,b\r\n\r\nc,d\r\n');
  assert.deepEqual(linhas, [['a', 'b'], [''], ['c', 'd']]);
  assert.equal(linhaEmBranco(linhas[1]), true);
  assert.equal(linhaEmBranco(linhas[0]), false);
});

test('dataParaISO rejeita datas inexistentes (31/02, 31/04)', () => {
  assert.equal(dataParaISO('31/02/2026'), null);
  assert.equal(dataParaISO('31/04/2026'), null);
  assert.equal(dataParaISO('29/02/2028'), '2028-02-29'); // 2028 é bissexto
  assert.equal(dataParaISO('29/02/2026'), null); // 2026 não é bissexto
});

test('extrairContraparte: forma completa com CNPJ', () => {
  const r = extrairContraparte('Transferência enviada pelo Pix - RECEITA FEDERAL - 00.394.460/0058-87 - BCO DO BRASIL S.A. (0001) Agência: 1607 Conta: 333666-2');
  assert.equal(r.contraparte, 'RECEITA FEDERAL');
  assert.equal(r.documento, '00.394.460/0058-87');
});

test('extrairContraparte: forma curta', () => {
  const r = extrairContraparte('Transferência enviada pelo Pix - PIZZARIA EXEMPLO LTDA (Transferência enviada)');
  assert.equal(r.contraparte, 'PIZZARIA EXEMPLO LTDA');
  assert.equal(r.documento, null);
});

test('extrairContraparte: recebida com CPF mascarado', () => {
  const r = extrairContraparte('Transferência recebida pelo Pix - FULANO EXEMPLO - •••.806.370-•• - BCO EXEMPLO S.A. (0033) Agência: 1516 Conta: 1026352-0');
  assert.equal(r.contraparte, 'FULANO EXEMPLO');
  assert.equal(r.documento, '•••.806.370-••');
});

test('extrairContraparte: casos internos do Nubank', () => {
  assert.equal(extrairContraparte('Pagamento de fatura').contraparte, 'Nubank — fatura do cartão');
  assert.equal(extrairContraparte('Aplicação RDB').contraparte, 'Nubank — Aplicação RDB');
  assert.equal(extrairContraparte('Resgate RDB').contraparte, 'Nubank — Resgate RDB');
  assert.equal(extrairContraparte('Transferência de saldo NuInvest').contraparte, 'Nubank — saldo NuInvest');
});

test('extrairContraparte: TED "Transferência Recebida" (sem "pelo Pix", maiúscula) — achado de 2026-08-16', () => {
  const r = extrairContraparte('Transferência Recebida - Fulano de Tal - •••.252.730-•• - NU PAGAMENTOS - IP (0260) Agência: 1 Conta: 16973315-5');
  assert.equal(r.contraparte, 'Fulano de Tal');
  assert.equal(r.documento, '•••.252.730-••');
});

test('derivarNatureza e ehSaque', () => {
  assert.equal(derivarNatureza('Pagamento de fatura', -100), 'interna');
  assert.equal(derivarNatureza('Aplicação RDB', -100), 'interna');
  assert.equal(derivarNatureza('Resgate RDB', 100), 'interna');
  assert.equal(derivarNatureza('Transferência de saldo NuInvest', 124.41), 'interna');
  assert.equal(derivarNatureza('Compra de Ações - WEGE3', -925.95), 'interna'); // achado de 2026-08-16: vira posição de investimento, não gasto
  assert.equal(derivarNatureza('Compra de Ações - WEGE3', 10.54), 'interna'); // ajuste de preço de execução, mesmo dia — não é renda
  assert.equal(derivarNatureza('Compra de ETF - IVVB11', -1180.25), 'interna');
  assert.equal(derivarNatureza('Transferência recebida pelo Pix - X', 50), 'renda');
  assert.equal(derivarNatureza('Transferência enviada pelo Pix - X', -50), 'gasto');
  assert.equal(ehSaque('Transferência enviada pelo Pix Saque - SAQUE E PAGUE R - 1 - B'), true);
  assert.equal(ehSaque('Transferência enviada pelo Pix - LOJA'), false);
});

test('parseExtratoCSV: arquivo válido', () => {
  const csv = [
    CAB,
    '03/07/2026,-90.03,id-1,Transferência enviada pelo Pix - RECEITA FEDERAL - 00.394.460/0058-87 - BCO (0001) Agência: 1 Conta: 2',
    '10/07/2026,11275.08,id-2,Transferência recebida pelo Pix - EMPRESA EXEMPLO SA - 33.240.723/0001-17 - BCO (0033) Agência: 4 Conta: 5',
    '10/07/2026,-4155.22,id-3,Pagamento de fatura',
  ].join('\n');
  const { transacoes, erros } = parseExtratoCSV(csv);
  assert.equal(erros.length, 0);
  assert.equal(transacoes.length, 3);
  assert.deepEqual(transacoes.map(t => t.natureza), ['gasto', 'renda', 'interna']);
  assert.equal(transacoes[0].mes, '2026-07');
  assert.equal(transacoes[0].categoria, null);
  assert.equal(transacoes[1].contraparte, 'EMPRESA EXEMPLO SA');
});

test('parseExtratoCSV: cabeçalho errado é rejeitado com mensagem clara', () => {
  const { transacoes, erros } = parseExtratoCSV('date,title,amount\n2026-07-01,X,10');
  assert.equal(transacoes.length, 0);
  assert.match(erros[0].motivo, /Cabeçalho inesperado/);
});

test('parseExtratoCSV: linhas problemáticas viram erros, o resto passa', () => {
  const csv = [
    CAB,
    'xx/07/2026,-10,id-a,Transferência enviada pelo Pix - LOJA A (Transferência enviada)',
    '05/07/2026,abc,id-b,Transferência enviada pelo Pix - LOJA B (Transferência enviada)',
    '05/07/2026,-10,,Transferência enviada pelo Pix - LOJA C (Transferência enviada)',
    '05/07/2026,-10,id-d,Transferência enviada pelo Pix - LOJA D (Transferência enviada)',
  ].join('\n');
  const { transacoes, erros } = parseExtratoCSV(csv);
  assert.equal(transacoes.length, 1);
  assert.equal(transacoes[0].id, 'id-d');
  assert.equal(erros.length, 3);
});

test('parseExtratoCSV: linha em branco no meio não gera erro e não desloca a numeração', () => {
  const csv = [
    CAB,
    '05/07/2026,-10,id-a,Transferência enviada pelo Pix - LOJA A (Transferência enviada)',
    '',
    'xx/07/2026,-10,id-b,Transferência enviada pelo Pix - LOJA B (Transferência enviada)',
  ].join('\n');
  const { transacoes, erros } = parseExtratoCSV(csv);
  assert.equal(transacoes.length, 1);
  assert.equal(transacoes[0].id, 'id-a');
  assert.equal(erros.length, 1);
  assert.equal(erros[0].linha, 4); // linha física real do arquivo, não a 3ª "linha útil"
});

test('parseExtratoCSV: vazio', () => {
  const { transacoes, erros } = parseExtratoCSV('');
  assert.equal(transacoes.length, 0);
  assert.equal(erros.length, 1);
});
