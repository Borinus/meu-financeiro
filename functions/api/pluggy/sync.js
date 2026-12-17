import { sessaoValida, jsonResponse, executarEmLotes } from '../../_shared.js';
import { converterPluggy, separarJaImportadas, pendentesDoCartao, casarPendente, MARCA_PEND, PREFIXO_PEND } from '../../../APP/js/parser-pluggy.js';
import { aplicarRegras } from '../../../APP/js/regras.js';

// Puxa as transações do Nubank via Pluggy (conector MeuPluggy, uso pessoal) e
// grava as que ainda não existem no D1. Substitui a importação de CSV.
// Segredos (Cloudflare Pages → secrets): PLUGGY_CLIENT_ID, PLUGGY_CLIENT_SECRET,
// PLUGGY_ITEM_ID. O Meu Pluggy atualiza do banco 1x a cada 24 h — chamar mais
// que isso só relê o mesmo dado (o dedup deixa idempotente).
const API = 'https://api.pluggy.ai';

async function pluggy(path, apiKey) {
  const r = await fetch(API + path, { headers: { 'X-API-KEY': apiKey } });
  if (!r.ok) throw new Error(`Pluggy ${path.split('?')[0]} → ${r.status}`);
  return r.json();
}

async function transacoesDaConta(accountId, desde, apiKey) {
  const out = [];
  let url = `/v2/transactions?accountId=${accountId}&dateFrom=${desde}`;
  for (let i = 0; i < 30 && url; i++) {
    const j = await pluggy(url, apiKey);
    out.push(...(j.results || []));
    url = j.next ? '/v2/transactions' + String(j.next).replace(/^[^?]*/, '') : null;
  }
  return out;
}

function diasAtras(n) {
  return new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
}

export async function onRequestPost({ request, env }) {
  // aceita a sessão do app OU a chave do agendador (Worker com cron)
  const cron = env.CRON_KEY && request.headers.get('x-cron-key') === env.CRON_KEY;
  if (!cron && !(await sessaoValida(request, env))) return jsonResponse({ error: 'Não autenticado' }, 401);
  if (!env.PLUGGY_CLIENT_ID || !env.PLUGGY_CLIENT_SECRET || !env.PLUGGY_ITEM_ID) {
    return jsonResponse({ error: 'Pluggy não configurado' }, 501);
  }
  let body = {};
  try { body = await request.json(); } catch { /* corpo opcional */ }
  // padrão: últimos 45 dias (cobre atraso de lançamento e fatura fechando)
  const desde = /^\d{4}-\d{2}-\d{2}$/.test(body.desde || '') ? body.desde : diasAtras(45);

  try {
    const auth = await fetch(API + '/auth', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ clientId: env.PLUGGY_CLIENT_ID, clientSecret: env.PLUGGY_CLIENT_SECRET }),
    });
    const { apiKey } = await auth.json();
    if (!apiKey) return jsonResponse({ error: `Pluggy recusou a credencial (${auth.status})` }, 502);

    const item = await pluggy(`/items/${env.PLUGGY_ITEM_ID}`, apiKey);
    const contas = (await pluggy(`/accounts?itemId=${env.PLUGGY_ITEM_ID}`, apiKey)).results || [];
    const novas = [], pendentes = [];
    for (const c of contas) {
      if (c.type !== 'BANK' && c.type !== 'CREDIT') continue;
      const cru = await transacoesDaConta(c.id, desde, apiKey);
      novas.push(...converterPluggy(cru, c.type));
      if (c.type === 'CREDIT') pendentes.push(...pendentesDoCartao(cru));
    }
    const agora = new Date().toISOString();
    const stmts = [];

    // compras do cartão já mostradas como pendentes: a confirmada ATUALIZA a
    // mesma linha (tira o "(pendente)", acerta o valor, mantém a data da compra)
    const pendDb = (await env.DB.prepare(
      'SELECT id, data, valor, origem, contraparte, descricao FROM transacoes WHERE id LIKE ?'
    ).bind(PREFIXO_PEND + '%').all()).results;
    let confirmadas = 0;
    const naoPendentes = [];
    for (const tx of novas) {
      const par = tx.origem === 'fatura' ? casarPendente(tx, pendDb) : null;
      if (!par) { naoPendentes.push(tx); continue; }
      par.usado = true;
      if (String(par.descricao || '').includes(MARCA_PEND)) {
        confirmadas++;
        stmts.push(env.DB.prepare(
          'UPDATE transacoes SET descricao = ?, valor = ?, natureza = ?, atualizadoEm = ? WHERE id = ?'
        ).bind(tx.descricao, tx.valor, tx.natureza, agora, par.id));
      }
    }
    novas.length = 0;
    novas.push(...naoPendentes);

    // pendente que sumiu do banco sem confirmar (compra cancelada/estornada)
    // há mais de 5 dias: deixa de contar como gasto (não dá pra apagar —
    // exclusão de transação não propaga entre aparelhos)
    const idsPendAgora = new Set(pendentes.map(p => p.id));
    const cincoDias = new Date(Date.now() - 5 * 864e5).toISOString().slice(0, 10);
    let canceladas = 0;
    for (const p of pendDb) {
      if (p.usado || idsPendAgora.has(p.id) || !String(p.descricao || '').includes(MARCA_PEND)) continue;
      if (p.data >= cincoDias || p.data < desde) continue;
      canceladas++;
      stmts.push(env.DB.prepare(
        "UPDATE transacoes SET natureza = 'interna', descricao = REPLACE(descricao, ?, ' (cancelada)'), atualizadoEm = ? WHERE id = ?"
      ).bind(MARCA_PEND, agora, p.id));
    }
    const idsPendDb = new Set(pendDb.map(p => p.id));
    const pendNovas = pendentes.filter(p => !idsPendDb.has(p.id));

    // compara com o que já está no banco (CSV antigo ou sync anterior);
    // 2 dias de folga pela tolerância de ±1 dia do dedup
    const limite = new Date(Date.parse(desde + 'T12:00:00Z') - 2 * 864e5).toISOString().slice(0, 10);
    const existentes = (await env.DB.prepare(
      'SELECT id, data, valor, origem FROM transacoes WHERE data >= ? OR id LIKE ?'
    ).bind(limite, 'pluggy|%').all()).results;
    const { inserir, duplicadas } = separarJaImportadas(novas, existentes);
    inserir.push(...pendNovas);

    const regras = (await env.DB.prepare('SELECT * FROM regras').all()).results;
    stmts.push(...inserir.map(t => {
      const r = aplicarRegras(t, regras);
      return env.DB.prepare(
        `INSERT OR IGNORE INTO transacoes (id, data, mes, valor, natureza, descricao, contraparte, documento, origem, categoria, categoriaOrigem, essencial, atualizadoEm)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
      ).bind(t.id, t.data, t.mes, t.valor, t.natureza, t.descricao, t.contraparte, t.documento,
        t.origem, r.categoria, r.origem, agora);
    }));
    await executarEmLotes(env.DB, stmts);

    return jsonResponse({
      ok: true, desde, novas: inserir.length - pendNovas.length, pendentes: pendNovas.length,
      confirmadas, canceladas, jaExistiam: duplicadas.length,
      bancoAtualizadoEm: item.lastUpdatedAt || null,
      autorizacaoAte: item.consentExpiresAt || null,
      status: item.status,
    });
  } catch (err) {
    return jsonResponse({ error: String(err.message || err) }, 502);
  }
}
