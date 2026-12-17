// Agendador opcional (a cada 2 h, mesmo com o celular desligado):
// 1) pede pro app buscar o banco (Pluggy);
// 2) se o salário entrou, manda o aviso "separe R$ X antes de gastar" (1×/mês).
//
// Isto é um Cloudflare Worker SEPARADO do site (Pages). Deploy:
//   npx wrangler deploy
// (dentro desta pasta cron/, depois de editar SEU_DOMINIO_AQUI abaixo e
// preencher account_id no wrangler.toml)
const DOMINIO = 'SEU_SITE.pages.dev'; // troque pelo domínio do seu deploy do Pages

export default {
  async scheduled(_evt, env, ctx) {
    ctx.waitUntil(rodar(env));
  },
  // GET manual (com a chave) pra testar sem esperar o cron
  async fetch(request, env) {
    if (request.headers.get('x-cron-key') !== env.CRON_KEY) return new Response('não', { status: 403 });
    return new Response(JSON.stringify(await rodar(env)), { headers: { 'content-type': 'application/json' } });
  },
};

async function chamar(env, caminho) {
  const r = await fetch(`https://${DOMINIO}` + caminho, {
    method: 'POST',
    headers: {
      'x-cron-key': env.CRON_KEY,
      'content-type': 'application/json',
      'user-agent': 'Mozilla/5.0 (meu-financeiro-cron)',
    },
    body: '{}',
  });
  const corpo = await r.text();
  console.log(caminho, r.status, corpo.slice(0, 300));
  return { status: r.status, corpo: corpo.slice(0, 300) };
}

async function rodar(env) {
  const banco = await chamar(env, '/api/pluggy/sync');
  const salario = await chamar(env, '/api/push/salario');
  return { banco, salario };
}
