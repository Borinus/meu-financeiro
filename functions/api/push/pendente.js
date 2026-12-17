import { jsonResponse } from '../../_shared.js';

// O service worker chama isto quando o push chega. Só responde pra um
// endpoint inscrito (o endpoint é uma URL secreta do aparelho).
export async function onRequestPost({ request, env }) {
  let body = {};
  try { body = await request.json(); } catch { /* vazio */ }
  const endpoint = String(body.endpoint || '');
  const inscrito = endpoint && await env.DB.prepare('SELECT 1 FROM push_subs WHERE endpoint = ?').bind(endpoint).first();
  if (!inscrito) return jsonResponse({ error: 'não inscrito' }, 403);
  const msg = await env.DB.prepare('SELECT titulo, corpo, url FROM push_msgs ORDER BY id DESC LIMIT 1').first();
  return jsonResponse(msg || { titulo: 'Finanças', corpo: '', url: '/' });
}
