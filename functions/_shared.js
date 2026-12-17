// Helpers compartilhados pelas Pages Functions (rodam no Cloudflare Workers
// runtime — Web Crypto e fetch nativos, sem precisar de biblioteca externa).

export async function sha256Hex(texto) {
  const dados = new TextEncoder().encode(texto);
  const hash = await crypto.subtle.digest('SHA-256', dados);
  return [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export function gerarCodigo6() {
  const n = crypto.getRandomValues(new Uint32Array(1))[0] % 1000000;
  return String(n).padStart(6, '0');
}

export function gerarToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
}

export function jsonResponse(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json' } });
}

// Verifica o header "Authorization: Bearer <token>" contra a tabela sessions.
// Só compara o hash do token (nunca guardamos o token cru no banco).
export async function sessaoValida(request, env) {
  const auth = request.headers.get('authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : null;
  if (!token) return false;
  const tokenHash = await sha256Hex(token);
  const row = await env.DB.prepare('SELECT expira_em FROM sessions WHERE token_hash = ?').bind(tokenHash).first();
  if (!row) return false;
  return new Date(row.expira_em) > new Date();
}

// D1 aceita um número limitado de statements por batch — quebra em pedaços
// pra não estourar em backups grandes.
export async function executarEmLotes(db, statements, tamanho = 80) {
  for (let i = 0; i < statements.length; i += tamanho) {
    const lote = statements.slice(i, i + tamanho);
    if (lote.length) await db.batch(lote);
  }
}

// ---------- Web Push (notificação nativa do celular) ----------
// Push SEM conteúdo: só "acorda" o service worker do aparelho, que busca a
// mensagem em /api/push/pendente. Assim não precisa criptografar o payload
// (RFC 8291) — basta assinar o JWT VAPID (ES256) com a chave do servidor.
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf)))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const b64uTexto = s => b64u(new TextEncoder().encode(s));

async function jwtVapid(env, aud) {
  const key = await crypto.subtle.importKey('jwk', JSON.parse(env.VAPID_PRIVATE_JWK),
    { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const cab = b64uTexto(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const corpo = b64uTexto(JSON.stringify({
    // Troque pelo seu e-mail — é exigido pelo padrão Web Push (RFC 8292),
    // usado pelo serviço de push do navegador pra te contatar se algo falhar.
    aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: 'mailto:SEU_EMAIL_AQUI@exemplo.com',
  }));
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key,
    new TextEncoder().encode(`${cab}.${corpo}`));
  return `${cab}.${corpo}.${b64u(sig)}`;
}

// Grava a mensagem e acorda todos os aparelhos inscritos. Inscrição que o
// serviço de push diz não existir mais (404/410) é apagada.
export async function notificar(env, { titulo, corpo, url = '/' }) {
  await env.DB.prepare('INSERT INTO push_msgs (titulo, corpo, url, criado_em) VALUES (?, ?, ?, ?)')
    .bind(titulo, corpo, url, new Date().toISOString()).run();
  const subs = (await env.DB.prepare('SELECT endpoint FROM push_subs').all()).results;
  const resultado = [];
  for (const { endpoint } of subs) {
    const jwt = await jwtVapid(env, new URL(endpoint).origin);
    const r = await fetch(endpoint, {
      method: 'POST',
      headers: { TTL: '86400', Urgency: 'high', Authorization: `vapid t=${jwt}, k=${env.VAPID_PUBLIC}` },
    });
    if (r.status === 404 || r.status === 410) {
      await env.DB.prepare('DELETE FROM push_subs WHERE endpoint = ?').bind(endpoint).run();
    }
    resultado.push(r.status);
  }
  return resultado;
}
