// Testes do parser da fatura do cartão (REQ-008). Fixtures fictícias.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFaturaCSV, valorFaturaParaNumero, tituloEParcela, DISPONIVEL } from '../APP/js/parser-fatura.js';
import { extrairContraparte, derivarNatureza } from '../APP/js/parser-extrato.js';
import { aplicarRegras } from '../APP/js/regras.js';

test('parser da fatura está ativado', () => {
  assert.equal(DISPONIVEL, true);
});

test('valorFaturaParaNumero: formato brasileiro', () => {
  assert.equal(valorFaturaParaNumero('6,50'), 6.5);
  assert.equal(valorFaturaParaNumero('4.155,22'), 4155.22);
  assert.equal(valorFaturaParaNumero('- 557,96'), -557.96);
  assert.equal(valorFaturaParaNumero('30,00'), 30);
  assert.ok(Number.isNaN(valorFaturaParaNumero('abc')));
  assert.ok(Number.isNaN(valorFaturaParaNumero('')));
});

// Regressão: o Nubank já exporta o cabeçalho em en-US (`date,title,amount`).
// Se o valor vier com ponto decimal, remover todos os pontos multiplicava o
// gasto por 100 silenciosamente ('155.22' -> 15522).
test('valorFaturaParaNumero: ponto decimal (en-US) não vira 100x', () => {
  assert.equal(valorFaturaParaNumero('155.22'), 155.22);
  assert.equal(valorFaturaParaNumero('12.50'), 12.5);
  assert.equal(valorFaturaParaNumero('-0.50'), -0.5);
  assert.equal(valorFaturaParaNumero('- 0.50'), -0.5);
});

test('valorFaturaParaNumero: milhar com ponto continua milhar', () => {
  // com vírgula presente, o ponto é sempre separador de milhar
  assert.equal(valorFaturaParaNumero('1.234,56'), 1234.56);
  assert.equal(valorFaturaParaNumero('12.345.678,90'), 12345678.9);
});

test('valorFaturaParaNumero: formato ambíguo é rejeitado', () => {
  // '1.234' pode ser mil e duzentos e trinta e quatro OU 1,234 — não adivinhar
  assert.ok(Number.isNaN(valorFaturaParaNumero('1.234')));
  assert.ok(Number.isNaN(valorFaturaParaNumero('1.2345')));
  // notação científica e hexadecimal não são valores monetários
  assert.ok(Number.isNaN(valorFaturaParaNumero('1e3')));
  assert.ok(Number.isNaN(valorFaturaParaNumero('0x10')));
});

test('tituloEParcela extrai parcelamento', () => {
  assert.deepEqual(tituloEParcela('Loja Exemplo - Parcela 2/6'), { contraparte: 'Loja Exemplo', parcela: '2/6' });
  assert.deepEqual(tituloEParcela('Loja Exemplo'), { contraparte: 'Loja Exemplo', parcela: null });
});

test('parseFaturaCSV: compra vira gasto com sinal invertido', () => {
  const csv = 'date,title,amount\n2026-07-25,"Restaurante Exemplo","32,99"';
  const { transacoes, erros } = parseFaturaCSV(csv);
  assert.equal(erros.length, 0);
  assert.equal(transacoes.length, 1);
  const t = transacoes[0];
  assert.equal(t.valor, -32.99);
  assert.equal(t.natureza, 'gasto');
  assert.equal(t.mes, '2026-07');
  assert.equal(t.origem, 'fatura');
  assert.equal(t.contraparte, 'Restaurante Exemplo');
});

test('parseFaturaCSV: "Estorno de X" e "Desconto Antecipação X" viram renda, não interna (achado de 2026-08-16)', () => {
  const csv = [
    'date,title,amount',
    '2026-01-17,"Estorno de ""Mercadolivre*6produto""","- 71,15"',
    '2026-05-12,Desconto Antecipação Claro Lj Iguat,"- 16,89"',
  ].join('\n');
  const { transacoes } = parseFaturaCSV(csv);
  assert.equal(transacoes[0].valor, 71.15);
  assert.equal(transacoes[0].natureza, 'renda');
  assert.equal(transacoes[1].valor, 16.89);
  assert.equal(transacoes[1].natureza, 'renda');
});

test('parseFaturaCSV: "Limite convertido em saldo" vira movimentação interna, não renda (é tipo empréstimo)', () => {
  const csv = 'date,title,amount\n2026-05-12,Limite convertido em saldo na sua conta do Nubank,"6.923,67"';
  const { transacoes } = parseFaturaCSV(csv);
  assert.equal(transacoes[0].valor, -6923.67); // já vem positivo bruto (crédito), não precisa inverter sinal na leitura
  assert.equal(transacoes[0].natureza, 'interna');
  assert.equal(transacoes[0].contraparte, 'Nubank — limite convertido em saldo');
});

test('parseFaturaCSV: "Pagamento recebido" vira movimentação interna', () => {
  const csv = 'date,title,amount\n2026-07-10,Pagamento recebido,"- 4.155,22"';
  const { transacoes } = parseFaturaCSV(csv);
  assert.equal(transacoes[0].valor, 4155.22);
  assert.equal(transacoes[0].natureza, 'interna');
  assert.equal(aplicarRegras(transacoes[0], []).categoria, 'Movimentações internas');
});

test('parseFaturaCSV: ids determinísticos e únicos para linhas idênticas', () => {
  const csv = 'date,title,amount\n2026-07-18,Bar Exemplo,"2,50"\n2026-07-18,Bar Exemplo,"2,50"';
  const a = parseFaturaCSV(csv).transacoes;
  const b = parseFaturaCSV(csv).transacoes;
  assert.notEqual(a[0].id, a[1].id);
  assert.equal(a[0].id, b[0].id);
  assert.equal(a[1].id, b[1].id);
});

test('parseFaturaCSV: cabeçalho errado rejeitado', () => {
  const { transacoes, erros } = parseFaturaCSV('Data,Valor,Identificador,Descrição\n01/07/2026,-1,x,y');
  assert.equal(transacoes.length, 0);
  assert.match(erros[0].motivo, /Cabeçalho inesperado/);
});

test('IOF cai em Impostos e taxas mesmo citando a loja', () => {
  const csv = 'date,title,amount\n2026-07-25,"IOF de ""Loja Exemplo""","0,72"';
  const { transacoes } = parseFaturaCSV(csv);
  assert.equal(transacoes[0].contraparte, 'IOF de "Loja Exemplo"');
  assert.equal(aplicarRegras(transacoes[0], []).categoria, 'Impostos e taxas');
});

test('extrato: "Compra no débito" extrai o estabelecimento', () => {
  assert.equal(extrairContraparte('Compra no débito - RestauranteExemplo').contraparte, 'RestauranteExemplo');
  assert.equal(extrairContraparte('Compra no débito via NuPay - iFood').contraparte, 'iFood');
  assert.equal(derivarNatureza('Compra no débito - RestauranteExemplo', -30), 'gasto');
});

test('regras novas: cafeteria/restaurante/parcelas categorizam', () => {
  const t = c => ({ contraparte: c, descricao: c, natureza: 'gasto' });
  assert.equal(aplicarRegras(t('MinasCafeteria'), []).categoria, 'Alimentação fora');
  assert.equal(aplicarRegras(t('Restaurante Exemplo'), []).categoria, 'Alimentação fora');
  assert.equal(aplicarRegras(t('Supermercado Andreazza'), []).categoria, 'Mercado');
  assert.equal(aplicarRegras(t('Panvel Filial'), []).categoria, 'Saúde');
  assert.equal(aplicarRegras(t('Google Youtube'), []).categoria, 'Lazer');
});
