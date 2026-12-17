import { sha256Hex, gerarCodigo6, jsonResponse } from '../../_shared.js';

// Manda um código de 6 dígitos por e-mail (Resend) pro único endereço
// autorizado. Sempre responde { ok: true } mesmo se o e-mail não bater, pra
// não revelar se um e-mail é o autorizado ou não.
export async function onRequestPost({ request, env }) {
  let body;
  try { body = await request.json(); } catch { return jsonResponse({ error: 'JSON inválido' }, 400); }
  const email = String(body.email || '').trim().toLowerCase();
  const autorizado = String(env.AUTHORIZED_EMAIL || '').trim().toLowerCase();
  if (!email || email !== autorizado) return jsonResponse({ ok: true });

  // não manda outro código se um ainda bem recente (<1min) já foi pedido
  const existente = await env.DB.prepare('SELECT expira_em FROM auth_codes WHERE email = ?').bind(email).first();
  if (existente && new Date(existente.expira_em) - new Date() > 9 * 60 * 1000) {
    return jsonResponse({ ok: true });
  }

  const codigo = gerarCodigo6();
  const hash = await sha256Hex(codigo);
  const expiraEm = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  await env.DB.prepare(
    `INSERT INTO auth_codes (email, code_hash, expira_em, tentativas) VALUES (?, ?, ?, 0)
     ON CONFLICT(email) DO UPDATE SET code_hash = excluded.code_hash, expira_em = excluded.expira_em, tentativas = 0`
  ).bind(email, hash, expiraEm).run();

  const resp = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      from: 'Finanças <onboarding@resend.dev>',
      to: [email],
      subject: `Seu código de acesso: ${codigo}`,
      text: `Seu código de acesso ao Finanças é: ${codigo}\n\nExpira em 10 minutos. Se você não pediu isso, ignore este e-mail.`,
    }),
  });
  if (!resp.ok) return jsonResponse({ error: 'Falha ao enviar o e-mail. Tente de novo em instantes.' }, 502);
  return jsonResponse({ ok: true });
}
