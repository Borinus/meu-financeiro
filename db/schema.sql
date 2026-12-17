-- Esquema do banco de sincronização (Cloudflare D1). Espelha as object stores
-- do IndexedDB local (db.js), com um campo a mais: atualizadoEm, usado pra
-- resolver conflito entre aparelhos (o registro mais recente vence).

CREATE TABLE IF NOT EXISTS transacoes (
  id TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  mes TEXT NOT NULL,
  valor REAL NOT NULL,
  natureza TEXT NOT NULL,
  descricao TEXT,
  contraparte TEXT,
  documento TEXT,
  origem TEXT,
  categoria TEXT,
  categoriaOrigem TEXT,
  essencial INTEGER DEFAULT 0,
  lazerMarca TEXT,
  atualizadoEm TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_transacoes_mes ON transacoes(mes);

CREATE TABLE IF NOT EXISTS regras (
  id TEXT PRIMARY KEY,
  campo TEXT,
  padrao TEXT NOT NULL,
  categoria TEXT NOT NULL,
  prioridade INTEGER,
  origem TEXT,
  criadaEm TEXT,
  atualizadoEm TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS categorias (
  nome TEXT PRIMARY KEY,
  atualizadoEm TEXT NOT NULL
);

-- "Lápides": quando uma regra ou categoria é excluída num aparelho, guarda
-- aqui pra outros aparelhos saberem (no próximo pull) que devem apagar
-- localmente também, em vez de recriar por engano no próximo push.
CREATE TABLE IF NOT EXISTS regras_excluidas (
  id TEXT PRIMARY KEY,
  excluida_em TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS categorias_excluidas (
  nome TEXT PRIMARY KEY,
  excluida_em TEXT NOT NULL
);

-- Login por código de 6 dígitos mandado por e-mail. Só um e-mail é aceito
-- (checado no código da function, não aqui) — essa tabela guarda o código
-- pendente de confirmação, com expiração curta.
CREATE TABLE IF NOT EXISTS auth_codes (
  email TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL,
  expira_em TEXT NOT NULL,
  tentativas INTEGER NOT NULL DEFAULT 0
);

-- Sessão de longa duração depois do login confirmado (o app manda o token
-- salvo no aparelho em cada chamada; aqui só fica o hash, nunca o token cru).
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  criado_em TEXT NOT NULL,
  expira_em TEXT NOT NULL
);
