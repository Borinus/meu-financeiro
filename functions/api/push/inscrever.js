import { sessaoValida, jsonResponse } from '../../_shared.js';

// Registra este aparelho pra receber notificação (endpoint do serviço de push).
export async function onRequestPost({ request, env }) {
  if (!(await sessaoValida(request, env))) return jsonResponse({ error: 'Não autenticado' }, 401);
  let body;
  try { body = await request.json(); } catch { return jsonResponse({ error: 'JSON inválido' }, 400); }
  const endpoint = String(body.endpoint || '');
  if (!/^https:\/\//.test(endpoint)) return jsonResponse({ error: 'endpoint inválido' }, 400);
  await env.DB.prepare('INSERT INTO push_subs (endpoint, criado_em) VALUES (?, ?) ON CONFLICT(endpoint) DO NOTHING')
    .bind(endpoint, new Date().toISOString()).run();
  return jsonResponse({ ok: true });
}
