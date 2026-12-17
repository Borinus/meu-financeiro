import { jsonResponse, notificar } from '../../_shared.js';

// "Pague-se primeiro": quando o salário entra, avisa no celular quanto separar
// ANTES de gastar (a sobra do plano) e como fica cada caixinha. Chamado pelo
// agendador (financas-cron, a cada 2 h) com x-cron-key; manda 1 vez por mês
// (tabela avisos). Salário = entrada >= 70% da renda do plano nos últimos 3 dias.
export async function onRequestPost({ request, env }) {
  if (!env.CRON_KEY || request.headers.get('x-cron-key') !== env.CRON_KEY) return jsonResponse({ error: 'não' }, 403);
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS avisos (chave TEXT PRIMARY KEY, enviado_em TEXT NOT NULL)').run();

  const nomes = (await env.DB.prepare("SELECT nome FROM categorias WHERE nome LIKE 'caixa::%' OR nome LIKE 'renda::%'").all())
    .results.map(r => r.nome);
  const renda = Number((nomes.find(n => n.startsWith('renda::')) || 'renda::0').split('::')[1]) || 0;
  if (renda <= 0) return jsonResponse({ ok: true, motivo: 'sem renda no plano' });

  const desde = new Date(Date.now() - 3 * 864e5).toISOString().slice(0, 10);
  const sal = await env.DB.prepare(
    "SELECT data, valor FROM transacoes WHERE valor >= ? AND data >= ? AND COALESCE(categoria,'') NOT IN ('Movimentações internas','Empréstimos') ORDER BY data DESC LIMIT 1"
  ).bind(renda * 0.7, desde).first();
  if (!sal) return jsonResponse({ ok: true, motivo: 'salário ainda não entrou' });

  const chave = 'salario-' + sal.data.slice(0, 7);
  const ja = await env.DB.prepare('SELECT 1 FROM avisos WHERE chave = ?').bind(chave).first();
  if (ja) return jsonResponse({ ok: true, motivo: 'já avisado', chave });

  const caixas = nomes.filter(n => n.startsWith('caixa::') && !/^caixa::guardar/i.test(n))
    .map(n => { const [, nome, v] = n.split('::'); return { nome, valor: Number(v) || 0 }; })
    .sort((a, b) => b.valor - a.valor);
  const brl = v => 'R$ ' + Math.round(v).toLocaleString('pt-BR');
  const total = caixas.reduce((s, c) => s + c.valor, 0);
  const guardar = sal.valor - total;
  const corpo = [
    `1º separe ${brl(guardar)} pro investimento, antes de gastar.`,
    `Lazer do mês: ${brl((caixas.find(c => /lazer/i.test(c.nome)) || { valor: 0 }).valor)}`,
    `Caixinhas: ${brl(total)}`,
  ].join('\n');
  const status = await notificar(env, { titulo: `Caiu o salário: ${brl(sal.valor)}`, corpo, url: '/' });
  await env.DB.prepare('INSERT INTO avisos (chave, enviado_em) VALUES (?, ?)').bind(chave, new Date().toISOString()).run();
  return jsonResponse({ ok: true, chave, aparelhos: status.length, status });
}
