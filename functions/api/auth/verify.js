import { sha256Hex, gerarToken, jsonResponse } from '../../_shared.js';

// Confirma o código de 6 dígitos e devolve um token de sessão (90 dias).
// Código é de uso único (apagado após confirmar) e tem no máximo 5 tentativas.
export async function onRequestPost({ request, env }) {
  let body;
  try { body = await request.json(); } catch { return jsonResponse({ error: 'JSON inválido' }, 400); }
  const email = String(body.email || '').trim().toLowerCase();
  const codigo = String(body.codigo || '').trim();
  const autorizado = String(env.AUTHORIZED_EMAIL || '').trim().toLowerCase();
  const erro = () => jsonResponse({ error: 'Código inválido ou expirado' }, 401);
  if (!email || email !== autorizado || !/^\d{6}$/.test(codigo)) return erro();

  const row = await env.DB.prepare('SELECT code_hash, expira_em, tentativas FROM auth_codes WHERE email = ?').bind(email).first();
  if (!row || new Date(row.expira_em) < new Date() || row.tentativas >= 5) {
    await env.DB.prepare('DELETE FROM auth_codes WHERE email = ?').bind(email).run();
    return erro();
  }

  const hash = await sha256Hex(codigo);
  if (hash !== row.code_hash) {
    await env.DB.prepare('UPDATE auth_codes SET tentativas = tentativas + 1 WHERE email = ?').bind(email).run();
    return erro();
  }

  await env.DB.prepare('DELETE FROM auth_codes WHERE email = ?').bind(email).run();
  const token = gerarToken();
  const tokenHash = await sha256Hex(token);
  const agora = new Date().toISOString();
  const expiraEm = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString();
  await env.DB.prepare('INSERT INTO sessions (token_hash, criado_em, expira_em) VALUES (?, ?, ?)').bind(tokenHash, agora, expiraEm).run();

  return jsonResponse({ token });
}
