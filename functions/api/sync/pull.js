import { sessaoValida, jsonResponse } from '../../_shared.js';

// Devolve tudo que está no servidor: registros + lápides de exclusão (pra
// quem chama saber o que apagar localmente também).
export async function onRequestGet({ request, env }) {
  if (!(await sessaoValida(request, env))) return jsonResponse({ error: 'Não autenticado' }, 401);
  const [transacoes, regras, categorias, regrasExcluidas, categoriasExcluidas] = await Promise.all([
    env.DB.prepare('SELECT * FROM transacoes').all(),
    env.DB.prepare('SELECT * FROM regras').all(),
    env.DB.prepare('SELECT * FROM categorias').all(),
    env.DB.prepare('SELECT id FROM regras_excluidas').all(),
    env.DB.prepare('SELECT nome FROM categorias_excluidas').all(),
  ]);
  return jsonResponse({
    transacoes: transacoes.results,
    regras: regras.results,
    categorias: categorias.results,
    regrasExcluidas: regrasExcluidas.results.map(r => r.id),
    categoriasExcluidas: categoriasExcluidas.results.map(c => c.nome),
  });
}
