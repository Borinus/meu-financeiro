// Integração com TODAS as faturas reais do cartão (ficam em DATA/, fora do
// git). Agrega vários arquivos (um por mês fechado) — o teste soma todos em
// vez de validar um só, para não depender de qual arquivo o glob acha primeiro
// (achado de 2026-08-16: com múltiplas faturas no diretório, o antigo teste de
// "primeiro arquivo encontrado" ficava instável). Números reais só conferidos
// via fixture local não versionado.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { parseFaturaCSV } from '../APP/js/parser-fatura.js';

const AQUI = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = join(AQUI, '..', 'DATA');
const arquivosFatura = existsSync(DATA_DIR)
  ? readdirSync(DATA_DIR).filter(n => /^Nubank_\d{8}.*\.csv$/i.test(n)).sort()
  : [];
const CANONICO = join(DATA_DIR, 'canonico-fatura.json');
const canonico = existsSync(CANONICO) ? JSON.parse(readFileSync(CANONICO, 'utf8')) : null;

function parseTodas() {
  return arquivosFatura.flatMap(nome => {
    const { transacoes, erros } = parseFaturaCSV(readFileSync(join(DATA_DIR, nome), 'utf8'));
    return transacoes.map(t => ({ ...t, __arquivo: nome, __erros: erros }));
  });
}

test('faturas reais: sem erros em nenhum arquivo, ids únicos e estáveis entre reimportações', { skip: !arquivosFatura.length }, () => {
  for (const nome of arquivosFatura) {
    const texto = readFileSync(join(DATA_DIR, nome), 'utf8');
    const { transacoes, erros } = parseFaturaCSV(texto);
    assert.equal(erros.length, 0, `${nome} teve erro(s)`);
    assert.ok(transacoes.length > 0, `${nome} não gerou transações`);
    const denovo = parseFaturaCSV(texto).transacoes;
    assert.deepEqual(transacoes.map(t => t.id), denovo.map(t => t.id), `${nome} não é estável entre reimportações`);
  }
  const todas = parseTodas();
  assert.equal(new Set(todas.map(t => t.id)).size, todas.length, 'ids duplicados entre arquivos de fatura diferentes');
});

test('faturas reais: natureza sempre gasto, interna ou renda (nunca sem classificação)', { skip: !arquivosFatura.length }, () => {
  for (const t of parseTodas()) {
    assert.ok(['gasto', 'interna', 'renda'].includes(t.natureza), `natureza inesperada em ${t.__arquivo}: ${t.natureza}`);
  }
});

// Números agregados de TODAS as faturas — só roda se DATA/canonico-fatura.json existir localmente.
test('faturas reais: soma de todos os arquivos bate com o fixture canônico local (se existir)', { skip: !arquivosFatura.length || !canonico }, () => {
  const todas = parseTodas();
  const soma = arr => Math.round(arr.reduce((s, t) => s + t.valor, 0) * 100) / 100;
  assert.equal(todas.length, canonico.totalTransacoes);
  assert.equal(todas.filter(t => t.natureza === 'gasto').length, canonico.qtdGastos);
  assert.equal(todas.filter(t => t.natureza === 'interna').length, canonico.qtdInternas);
  assert.equal(todas.filter(t => t.natureza === 'renda').length, canonico.qtdRenda ?? 0);
  assert.equal(soma(todas.filter(t => t.natureza === 'gasto')), canonico.somaGastos);
  assert.equal(soma(todas.filter(t => t.natureza === 'interna')), canonico.somaInternas);
});
