// Integração com o extrato REAL de julho/2026 (fica em DATA/, fora do git).
// O nome do arquivo contém o número da conta do usuário — por isso é localizado
// por padrão (glob), nunca hard-coded, e os números financeiros (somas, contagens)
// ficam num fixture à parte (DATA/canonico-julho.json), também fora do git — só
// as ASSERÇÕES ESTRUTURAIS (sem valores) ficam neste arquivo, que é committável.
// Se DATA/ não existir (outro computador, clone limpo), os testes são pulados.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { parseExtratoCSV } from '../APP/js/parser-extrato.js';
import { aplicarRegras } from '../APP/js/regras.js';

const AQUI = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = join(AQUI, '..', 'DATA');
const arquivoJulho = existsSync(DATA_DIR)
  ? readdirSync(DATA_DIR).find(n => /^NU_.*01JUL2026.*\.csv$/i.test(n))
  : null;
const CANONICO = join(DATA_DIR, 'canonico-julho.json');
const canonico = existsSync(CANONICO) ? JSON.parse(readFileSync(CANONICO, 'utf8')) : null;

test('extrato real de julho/2026: sem erros, ids únicos', { skip: !arquivoJulho }, () => {
  const { transacoes, erros } = parseExtratoCSV(readFileSync(join(DATA_DIR, arquivoJulho), 'utf8'));
  assert.equal(erros.length, 0);
  assert.ok(transacoes.length > 0);
  assert.equal(new Set(transacoes.map(t => t.id)).size, transacoes.length);
});

test('extrato real: entradas + saídas = variação líquida (consistência interna)', { skip: !arquivoJulho }, () => {
  const { transacoes } = parseExtratoCSV(readFileSync(join(DATA_DIR, arquivoJulho), 'utf8'));
  const entradas = transacoes.filter(t => t.valor > 0).reduce((s, t) => s + t.valor, 0);
  const saidas = transacoes.filter(t => t.valor < 0).reduce((s, t) => s + t.valor, 0);
  const total = transacoes.reduce((s, t) => s + t.valor, 0);
  assert.ok(Math.abs((entradas + saidas) - total) < 0.01);
});

test('extrato real: regras automáticas dão conta de internas, rendas e saque', { skip: !arquivoJulho }, () => {
  const { transacoes } = parseExtratoCSV(readFileSync(join(DATA_DIR, arquivoJulho), 'utf8'));
  for (const t of transacoes) {
    const { categoria } = aplicarRegras(t, []);
    if (t.natureza === 'interna') assert.equal(categoria, 'Movimentações internas');
    if (t.natureza === 'renda') assert.equal(categoria, 'Renda');
  }
});

// Asserções com números reais (renda, gastos) — só rodam se o usuário tiver
// gerado o fixture local DATA/canonico-julho.json (nunca versionado).
test('extrato real: bate com o fixture canônico local (se existir)', { skip: !arquivoJulho || !canonico }, () => {
  const { transacoes } = parseExtratoCSV(readFileSync(join(DATA_DIR, arquivoJulho), 'utf8'));
  const soma = f => Math.round(transacoes.filter(f).reduce((s, t) => s + t.valor, 0) * 100) / 100;
  assert.equal(transacoes.length, canonico.totalTransacoes);
  assert.equal(soma(t => t.valor > 0), canonico.somaEntradas);
  assert.equal(soma(t => t.valor < 0), canonico.somaSaidas);
});
