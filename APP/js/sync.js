// Cliente de sincronização com o backend (Cloudflare Pages Functions + D1).
// O CSP do site (APP/_headers) só libera chamadas pro próprio domínio
// (connect-src 'self') — nunca pra fora.
import * as store from './db.js';

const CHAVE_TOKEN = 'financas_token';

export function autenticado() {
  return !!localStorage.getItem(CHAVE_TOKEN);
}

export function sair() {
  localStorage.removeItem(CHAVE_TOKEN);
}

export async function pedirCodigo(email) {
  const r = await fetch('/api/auth/request-code', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email }),
  });
  if (!r.ok) throw new Error('Não foi possível pedir o código agora. Tente de novo.');
}

export async function confirmarCodigo(email, codigo) {
  const r = await fetch('/api/auth/verify', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, codigo }),
  });
  if (!r.ok) throw new Error('Código inválido ou expirado.');
  const { token } = await r.json();
  localStorage.setItem(CHAVE_TOKEN, token);
}

async function chamar(path, opts = {}) {
  const token = localStorage.getItem(CHAVE_TOKEN);
  const r = await fetch(path, { ...opts, headers: { ...(opts.headers || {}), authorization: `Bearer ${token}` } });
  if (r.status === 401) { sair(); throw new Error('Sessão expirada — entre de novo.'); }
  if (!r.ok) throw new Error('Falha ao sincronizar.');
  return r.json();
}

// Puxa o que tem no servidor e mescla local, depois manda o que só existe
// local (ou é mais novo local) pro servidor. Nessa ordem: se um dado só
// existe local (nunca sincronizado), o pull não o apaga (pull só faz upsert
// e aplica lápides — nunca apaga por "não ter vindo").
export async function sincronizar() {
  const doServidor = await chamar('/api/sync/pull');
  await store.mesclarDoServidor(doServidor);
  const local = await store.paraSincronizar();
  await chamar('/api/sync/push', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(local),
  });
  store.limparExclusoesPendentes();
}

// Pede pro servidor buscar transações novas no banco (Pluggy). Não traz nada
// pro aparelho: grava no D1, e o sincronizar() seguinte puxa.
export async function puxarBanco() {
  return chamar('/api/pluggy/sync', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}',
  });
}

// ---------- notificações nativas ----------
const VAPID_PUBLIC = 'BNYI5lcIIBgZZJM_gnB4OZAsxVdJbreES5tTqjhfrVcup4AtGoI7vJfFbWblBVMAgAr-OK5HyZ-hyIYuA2NGqtA';
function chaveBytes(b64u) {
  const s = atob(b64u.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - b64u.length % 4) % 4));
  return Uint8Array.from(s, c => c.charCodeAt(0));
}
export function suportaNotificacao() {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}
export async function ativarNotificacoes() {
  if (!suportaNotificacao()) throw new Error('Este navegador não suporta notificação. Instale o app na tela inicial.');
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error('Permissão negada. Libere nas configurações do app.');
  const reg = await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription())
    || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: chaveBytes(VAPID_PUBLIC) });
  await chamar('/api/push/inscrever', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ endpoint: sub.endpoint }),
  });
}
export async function notificacaoAtiva() {
  if (!suportaNotificacao() || Notification.permission !== 'granted') return false;
  const reg = await navigator.serviceWorker.ready;
  return !!(await reg.pushManager.getSubscription());
}
export async function testarNotificacao() {
  return chamar('/api/push/teste', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
}
