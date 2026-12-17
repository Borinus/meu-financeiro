// Camada de acesso ao IndexedDB (ADR-002). Dados nunca saem do navegador (REQ-006).
const DB_NOME = 'financas';
const DB_VERSAO = 2;

let _db = null;

function abrir() {
  if (_db) return Promise.resolve(_db);
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NOME, DB_VERSAO);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('transacoes')) {
        const st = db.createObjectStore('transacoes', { keyPath: 'id' });
        st.createIndex('mes', 'mes', { unique: false });
      }
      if (!db.objectStoreNames.contains('regras')) {
        db.createObjectStore('regras', { keyPath: 'id' });
      }
      // Categorias que o usuário cria (ex.: nome do próprio negócio) — ficam
      // só aqui, no navegador; nunca entram no código público do app.
      if (!db.objectStoreNames.contains('categorias')) {
        db.createObjectStore('categorias', { keyPath: 'nome' });
      }
    };
    req.onsuccess = () => { _db = req.result; resolve(_db); };
    req.onerror = () => reject(req.error);
  });
}

function tx(db, store, modo) {
  return db.transaction(store, modo).objectStore(store);
}

function pedir(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

// PURA (testável em Node): valida o formato mínimo de uma transação vinda de
// um backup (arquivo editável fora do app) antes de deixá-la entrar no banco.
export function transacaoValida(t) {
  return !!t && typeof t === 'object'
    && typeof t.id === 'string' && t.id.length > 0
    && typeof t.data === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(t.data)
    && t.mes === t.data.slice(0, 7)
    && Number.isFinite(t.valor) && t.valor !== 0
    && ['gasto', 'renda', 'interna'].includes(t.natureza);
}

// PURA: idem para uma regra.
export function regraValida(r) {
  return !!r && typeof r === 'object'
    && typeof r.id === 'string' && r.id.length > 0
    && typeof r.padrao === 'string' && r.padrao.trim().length > 0
    && typeof r.categoria === 'string' && r.categoria.trim().length > 0;
}

// PURA: nome de categoria personalizada — string não vazia, tamanho razoável.
export function categoriaCustomValida(nome) {
  return typeof nome === 'string' && nome.trim().length > 0 && nome.trim().length <= 60;
}

// PURA (testável em Node): separa transações novas das já existentes.
export function separarNovas(idsExistentes, transacoes) {
  const novas = [], duplicadas = [];
  const vistos = new Set(idsExistentes);
  for (const t of transacoes) {
    if (vistos.has(t.id)) duplicadas.push(t);
    else { vistos.add(t.id); novas.push(t); }
  }
  return { novas, duplicadas };
}

export async function listarTransacoes() {
  const db = await abrir();
  return pedir(tx(db, 'transacoes', 'readonly').getAll());
}

export async function listarIds() {
  const db = await abrir();
  return pedir(tx(db, 'transacoes', 'readonly').getAllKeys());
}

// Salva apenas as novas (dedup por Identificador — REQ-004). Retorna contagens.
export async function salvarTransacoes(transacoes) {
  const ids = await listarIds();
  const { novas, duplicadas } = separarNovas(ids, transacoes);
  if (novas.length) {
    const agora = new Date().toISOString();
    const db = await abrir();
    const st = tx(db, 'transacoes', 'readwrite');
    await Promise.all(novas.map(t => pedir(st.put({ ...t, atualizadoEm: t.atualizadoEm || agora }))));
  }
  return { novas: novas.length, duplicadas: duplicadas.length };
}

export async function atualizarTransacao(t) {
  const db = await abrir();
  await pedir(tx(db, 'transacoes', 'readwrite').put({ ...t, atualizadoEm: new Date().toISOString() }));
}

export async function listarRegras() {
  const db = await abrir();
  return pedir(tx(db, 'regras', 'readonly').getAll());
}

export async function salvarRegra(r) {
  const db = await abrir();
  await pedir(tx(db, 'regras', 'readwrite').put({ ...r, atualizadoEm: new Date().toISOString() }));
}

export async function excluirRegra(id) {
  const db = await abrir();
  await pedir(tx(db, 'regras', 'readwrite').delete(id));
  marcarExclusaoPendente('regra', id);
}

export async function listarCategoriasCustom() {
  const db = await abrir();
  const itens = await pedir(tx(db, 'categorias', 'readonly').getAll());
  return itens.map(c => c.nome);
}

export async function salvarCategoriaCustom(nome) {
  const db = await abrir();
  await pedir(tx(db, 'categorias', 'readwrite').put({ nome: nome.trim(), atualizadoEm: new Date().toISOString() }));
}

export async function excluirCategoriaCustom(nome) {
  const db = await abrir();
  await pedir(tx(db, 'categorias', 'readwrite').delete(nome));
  marcarExclusaoPendente('categoria', nome);
}

// ---------- sincronização entre aparelhos (Cloudflare D1) ----------
// Exclusões precisam ser lembradas até o próximo push bem-sucedido, senão o
// próximo pull de outro aparelho recria o que foi apagado aqui. Guardado em
// localStorage (não no IndexedDB) por simplicidade — volume é sempre pequeno.
const CHAVE_EXCLUSOES = 'financas_exclusoes_pendentes';

function lerExclusoesPendentes() {
  try {
    const bruto = localStorage.getItem(CHAVE_EXCLUSOES);
    const obj = bruto ? JSON.parse(bruto) : {};
    return { regras: Array.isArray(obj.regras) ? obj.regras : [], categorias: Array.isArray(obj.categorias) ? obj.categorias : [] };
  } catch { return { regras: [], categorias: [] }; }
}

function marcarExclusaoPendente(tipo, chave) {
  const atual = lerExclusoesPendentes();
  const lista = tipo === 'regra' ? atual.regras : atual.categorias;
  if (!lista.includes(chave)) lista.push(chave);
  localStorage.setItem(CHAVE_EXCLUSOES, JSON.stringify(atual));
}

export function limparExclusoesPendentes() {
  localStorage.setItem(CHAVE_EXCLUSOES, JSON.stringify({ regras: [], categorias: [] }));
}

// Registros salvos antes da sincronização existir não têm atualizadoEm — o
// servidor rejeita esses (achado de 2026-08-16: usuário logou com sucesso mas
// 0 transações chegaram no banco, porque tudo que já existia no navegador
// ficava de fora do envio). Carimba com a data de agora, uma vez, e persiste.
async function garantirCarimbos() {
  const db = await abrir();
  const [transacoes, regras, categoriasRaw] = await Promise.all([
    listarTransacoes(), listarRegras(), pedir(tx(db, 'categorias', 'readonly').getAll()),
  ]);
  const agora = new Date().toISOString();
  const semCarimbo = arr => arr.filter(x => typeof x.atualizadoEm !== 'string');
  const txsFaltando = semCarimbo(transacoes);
  if (txsFaltando.length) {
    const st = tx(db, 'transacoes', 'readwrite');
    await Promise.all(txsFaltando.map(t => pedir(st.put({ ...t, atualizadoEm: agora }))));
  }
  const regrasFaltando = semCarimbo(regras);
  if (regrasFaltando.length) {
    const st = tx(db, 'regras', 'readwrite');
    await Promise.all(regrasFaltando.map(r => pedir(st.put({ ...r, atualizadoEm: agora }))));
  }
  const categoriasFaltando = semCarimbo(categoriasRaw);
  if (categoriasFaltando.length) {
    const st = tx(db, 'categorias', 'readwrite');
    await Promise.all(categoriasFaltando.map(c => pedir(st.put({ ...c, atualizadoEm: agora }))));
  }
}

// Tudo que precisa subir pro servidor no próximo push.
export async function paraSincronizar() {
  await garantirCarimbos();
  const [transacoes, regras, categoriasNomes] = await Promise.all([
    listarTransacoes(), listarRegras(), listarCategoriasCustom(),
  ]);
  const db = await abrir();
  const categoriasRaw = await pedir(tx(db, 'categorias', 'readonly').getAll());
  const pendentes = lerExclusoesPendentes();
  return {
    transacoes, regras, categorias: categoriasRaw,
    regrasExcluidas: pendentes.regras, categoriasExcluidas: pendentes.categorias,
  };
}

// Aplica o que veio do servidor (pull): upsert só quando o registro remoto é
// mais novo (ou não existe local ainda), e apaga localmente o que o servidor
// marcou como excluído por outro aparelho.
export async function mesclarDoServidor(dados) {
  const db = await abrir();
  if (Array.isArray(dados.transacoes) && dados.transacoes.length) {
    const locais = new Map((await listarTransacoes()).map(t => [t.id, t]));
    const st = tx(db, 'transacoes', 'readwrite');
    for (const t of dados.transacoes) {
      if (!transacaoValida(t)) continue;
      const local = locais.get(t.id);
      if (!local || new Date(t.atualizadoEm) > new Date(local.atualizadoEm || 0)) await pedir(st.put(t));
    }
  }
  if (Array.isArray(dados.regras) && dados.regras.length) {
    const locais = new Map((await listarRegras()).map(r => [r.id, r]));
    const st = tx(db, 'regras', 'readwrite');
    for (const r of dados.regras) {
      if (!regraValida(r)) continue;
      const local = locais.get(r.id);
      if (!local || new Date(r.atualizadoEm) > new Date(local.atualizadoEm || 0)) await pedir(st.put(r));
    }
  }
  if (Array.isArray(dados.categorias) && dados.categorias.length) {
    const locais = new Map((await pedir(tx(db, 'categorias', 'readonly').getAll())).map(c => [c.nome, c]));
    const st = tx(db, 'categorias', 'readwrite');
    for (const c of dados.categorias) {
      if (!c || typeof c.nome !== 'string') continue;
      const local = locais.get(c.nome);
      if (!local || new Date(c.atualizadoEm) > new Date(local.atualizadoEm || 0)) await pedir(st.put(c));
    }
  }
  if (Array.isArray(dados.regrasExcluidas) && dados.regrasExcluidas.length) {
    const st = tx(db, 'regras', 'readwrite');
    for (const id of dados.regrasExcluidas) await pedir(st.delete(id));
  }
  if (Array.isArray(dados.categoriasExcluidas) && dados.categoriasExcluidas.length) {
    const st = tx(db, 'categorias', 'readwrite');
    for (const nome of dados.categoriasExcluidas) await pedir(st.delete(nome));
  }
}

// Backup completo (REQ-009).
export async function exportarTudo() {
  const [transacoes, regras, categoriasCustom] = await Promise.all([
    listarTransacoes(), listarRegras(), listarCategoriasCustom(),
  ]);
  return { app: 'financas', versao: 1, transacoes, regras, categoriasCustom };
}

// Apaga TODOS os dados locais (transações, regras, categorias). Usado só pelo
// modo "substituir" de importarBackup — mesclar nunca remove nada (achado de
// 2026-08-16: pedir pra excluir um mês da fonte e mandar backup novo não tira
// esse mês de quem já tinha importado antes; sem isso, dado só cresce).
export async function limparTudo() {
  const db = await abrir();
  await Promise.all([
    pedir(tx(db, 'transacoes', 'readwrite').clear()),
    pedir(tx(db, 'regras', 'readwrite').clear()),
    pedir(tx(db, 'categorias', 'readwrite').clear()),
  ]);
  limparExclusoesPendentes();
}

// Restaura um backup. Por padrão mescla por id (cada item é validado antes de
// entrar no banco, já que o arquivo pode ter sido editado fora do app). Para
// transações que já existem localmente, a categoria do backup prevalece quando
// o backup tem categoria e é diferente da local — é assim que "restaurar num
// aparelho novo, já categorizado" funciona (REQ-009), sem clonar o resto do
// registro local. Com `{ substituir: true }`, apaga tudo antes: única forma de
// um backup REMOVER dado que o usuário já tinha (mesclar só soma/atualiza).
export async function importarBackup(obj, { substituir = false } = {}) {
  if (!obj || obj.app !== 'financas' || !Array.isArray(obj.transacoes) || !Array.isArray(obj.regras)) {
    throw new Error('Arquivo não é um backup válido deste app.');
  }
  if (substituir) await limparTudo();
  const txValidas = obj.transacoes.filter(transacaoValida);
  const regrasValidas = obj.regras.filter(regraValida);
  // categoriasCustom é opcional — backups de antes desta funcionalidade não têm o campo
  const categoriasValidas = Array.isArray(obj.categoriasCustom)
    ? [...new Set(obj.categoriasCustom.filter(categoriaCustomValida).map(c => c.trim()))]
    : [];
  const descartadasTx = obj.transacoes.length - txValidas.length;
  const descartadasRegras = obj.regras.length - regrasValidas.length;

  const existentes = new Map((await listarTransacoes()).map(t => [t.id, t]));
  const db = await abrir();
  const st = tx(db, 'transacoes', 'readwrite');
  let novas = 0, atualizadas = 0, duplicadas = 0;
  const agora = new Date().toISOString();
  for (const t of txValidas) {
    const local = existentes.get(t.id);
    if (!local) {
      await pedir(st.put({ ...t, atualizadoEm: t.atualizadoEm || agora }));
      novas++;
    } else if (t.categoria && t.categoria !== local.categoria) {
      await pedir(st.put({ ...local, categoria: t.categoria, categoriaOrigem: t.categoriaOrigem || 'manual', atualizadoEm: agora }));
      atualizadas++;
    } else {
      duplicadas++;
    }
  }

  const existentesRegras = new Set((await listarRegras()).map(r => r.id));
  let regrasNovas = 0;
  for (const r of regrasValidas) {
    if (!existentesRegras.has(r.id)) { await salvarRegra(r); regrasNovas++; }
  }

  const existentesCategorias = new Set(await listarCategoriasCustom());
  let categoriasNovas = 0;
  for (const nome of categoriasValidas) {
    if (!existentesCategorias.has(nome)) { await salvarCategoriaCustom(nome); categoriasNovas++; }
  }

  return {
    transacoesNovas: novas, transacoesAtualizadas: atualizadas, transacoesDuplicadas: duplicadas,
    transacoesDescartadas: descartadasTx, regrasNovas, regrasDescartadas: descartadasRegras,
    categoriasNovas,
  };
}
