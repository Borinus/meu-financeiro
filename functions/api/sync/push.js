import { sessaoValida, jsonResponse, executarEmLotes } from '../../_shared.js';

// Recebe o estado local de um aparelho e mescla no servidor. Cada UPDATE só
// vale se o registro que chegou for mais novo que o que já está salvo
// (atualizadoEm) — assim dois aparelhos sincronizando não se atropelam.
export async function onRequestPost({ request, env }) {
  if (!(await sessaoValida(request, env))) return jsonResponse({ error: 'Não autenticado' }, 401);
  let body;
  try { body = await request.json(); } catch { return jsonResponse({ error: 'JSON inválido' }, 400); }
  const transacoes = Array.isArray(body.transacoes) ? body.transacoes : [];
  const regras = Array.isArray(body.regras) ? body.regras : [];
  const categorias = Array.isArray(body.categorias) ? body.categorias : [];
  const regrasExcluidas = Array.isArray(body.regrasExcluidas) ? body.regrasExcluidas : [];
  const categoriasExcluidas = Array.isArray(body.categoriasExcluidas) ? body.categoriasExcluidas : [];

  const stmts = [];
  for (const t of transacoes) {
    if (!t || typeof t.id !== 'string' || typeof t.atualizadoEm !== 'string') continue;
    stmts.push(env.DB.prepare(
      `INSERT INTO transacoes (id, data, mes, valor, natureza, descricao, contraparte, documento, origem, categoria, categoriaOrigem, essencial, lazerMarca, atualizadoEm)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         data=excluded.data, mes=excluded.mes, valor=excluded.valor, natureza=excluded.natureza,
         descricao=excluded.descricao, contraparte=excluded.contraparte, documento=excluded.documento,
         origem=excluded.origem, categoria=excluded.categoria, categoriaOrigem=excluded.categoriaOrigem,
         essencial=excluded.essencial, lazerMarca=excluded.lazerMarca, atualizadoEm=excluded.atualizadoEm
       WHERE excluded.atualizadoEm > transacoes.atualizadoEm`
    ).bind(t.id, t.data, t.mes, t.valor, t.natureza, t.descricao ?? null, t.contraparte ?? null,
      t.documento ?? null, t.origem ?? null, t.categoria ?? null, t.categoriaOrigem ?? null,
      t.essencial ? 1 : 0, t.lazerMarca ?? null, t.atualizadoEm));
  }
  for (const r of regras) {
    if (!r || typeof r.id !== 'string' || typeof r.atualizadoEm !== 'string') continue;
    stmts.push(env.DB.prepare(
      `INSERT INTO regras (id, campo, padrao, categoria, prioridade, origem, essencial, criadaEm, atualizadoEm)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         campo=excluded.campo, padrao=excluded.padrao, categoria=excluded.categoria,
         prioridade=excluded.prioridade, origem=excluded.origem, essencial=excluded.essencial,
         criadaEm=excluded.criadaEm, atualizadoEm=excluded.atualizadoEm
       WHERE excluded.atualizadoEm > regras.atualizadoEm`
    ).bind(r.id, r.campo ?? null, r.padrao, r.categoria, r.prioridade ?? null, r.origem ?? null,
      r.essencial ? 1 : 0, r.criadaEm ?? null, r.atualizadoEm));
  }
  for (const c of categorias) {
    if (!c || typeof c.nome !== 'string' || typeof c.atualizadoEm !== 'string') continue;
    stmts.push(env.DB.prepare(
      `INSERT INTO categorias (nome, atualizadoEm) VALUES (?, ?)
       ON CONFLICT(nome) DO UPDATE SET atualizadoEm=excluded.atualizadoEm
       WHERE excluded.atualizadoEm > categorias.atualizadoEm`
    ).bind(c.nome, c.atualizadoEm));
  }
  const agora = new Date().toISOString();
  for (const id of regrasExcluidas) {
    if (typeof id !== 'string') continue;
    stmts.push(env.DB.prepare('DELETE FROM regras WHERE id = ?').bind(id));
    stmts.push(env.DB.prepare('INSERT INTO regras_excluidas (id, excluida_em) VALUES (?, ?) ON CONFLICT(id) DO NOTHING').bind(id, agora));
  }
  for (const nome of categoriasExcluidas) {
    if (typeof nome !== 'string') continue;
    stmts.push(env.DB.prepare('DELETE FROM categorias WHERE nome = ?').bind(nome));
    stmts.push(env.DB.prepare('INSERT INTO categorias_excluidas (nome, excluida_em) VALUES (?, ?) ON CONFLICT(nome) DO NOTHING').bind(nome, agora));
  }

  await executarEmLotes(env.DB, stmts);
  return jsonResponse({ ok: true, recebidos: stmts.length });
}
