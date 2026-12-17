import { sessaoValida, jsonResponse, notificar } from '../../_shared.js';

// Manda uma notificação de teste (o "dia do salário" com as caixinhas reais).
// Aceita {titulo, corpo} no corpo pra mandar uma mensagem livre.
export async function onRequestPost({ request, env }) {
  if (!(await sessaoValida(request, env))) return jsonResponse({ error: 'Não autenticado' }, 401);
  let body = {};
  try { body = await request.json(); } catch { /* vazio */ }
  if (body.titulo && body.corpo) {
    const status = await notificar(env, { titulo: String(body.titulo).slice(0, 80), corpo: String(body.corpo).slice(0, 300), url: '/' });
    return jsonResponse({ ok: true, aparelhos: status.length, status });
  }
  const nomes = (await env.DB.prepare("SELECT nome FROM categorias WHERE nome LIKE 'caixa::%' OR nome LIKE 'renda::%'").all())
    .results.map(r => r.nome);
  const renda = Number((nomes.find(n => n.startsWith('renda::')) || 'renda::0').split('::')[1]) || 0;
  const caixas = nomes.filter(n => n.startsWith('caixa::') && !/^caixa::guardar/i.test(n))
    .map(n => { const [, nome, v] = n.split('::'); return { nome, valor: Number(v) || 0 }; })
    .sort((a, b) => b.valor - a.valor);
  const brl = v => 'R$ ' + Math.round(v).toLocaleString('pt-BR');
  const total = caixas.reduce((s, c) => s + c.valor, 0);
  const corpo = [
    ...caixas.slice(0, 5).map(c => `${c.nome}: ${brl(c.valor)}`),
    caixas.length > 5 ? `+ ${caixas.length - 5} caixinhas: ${brl(caixas.slice(5).reduce((s, c) => s + c.valor, 0))}` : null,
    `Guardar: ${brl(renda - total)}`,
  ].filter(Boolean).join('\n');
  const status = await notificar(env, { titulo: `Caiu o salário: ${brl(renda)} (teste)`, corpo, url: '/' });
  return jsonResponse({ ok: true, aparelhos: status.length, status });
}
