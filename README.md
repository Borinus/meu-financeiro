# Meu Financeiro

App pessoal de finanças (PWA) para quem usa Nubank. Guarda os dados em um
banco Cloudflare D1 **seu** (ninguém mais vê), importa transações automaticamente
via Pluggy, organiza em "caixinhas" (orçamento por categoria), projeta
patrimônio e manda notificação nativa no celular quando o salário cai.

**Cada pessoa hospeda a própria cópia.** Isto é um molde, não um serviço —
ninguém além de você acessa seus dados; eles ficam no seu banco Cloudflare.

## O que você precisa ter

- Conta Cloudflare (grátis) — [dash.cloudflare.com](https://dash.cloudflare.com)
- Conta no [Pluggy](https://pluggy.ai) (ou importe extratos manualmente, veja abaixo)
- Node.js instalado
- `npm install -g wrangler` (CLI da Cloudflare)

## Passo a passo

### 1. Clone e instale

```bash
git clone <url-deste-repo> meu-financeiro
cd meu-financeiro
npm install -g wrangler   # se ainda não tiver
wrangler login
```

### 2. Crie o banco de dados (D1)

```bash
npx wrangler d1 create meu-financeiro-db
```

Copie o `database_id` que aparecer e cole em `wrangler.toml`.

Depois rode o schema:

```bash
npx wrangler d1 execute meu-financeiro-db --remote --file=db/schema.sql
```

### 3. Crie o site (Cloudflare Pages)

```bash
npx wrangler pages project create meu-financeiro
npx wrangler pages deploy APP --project-name=meu-financeiro
```

### 4. Configure os segredos

No painel da Cloudflare (Pages → seu projeto → Settings → Environment variables)
ou via `wrangler pages secret put NOME`:

| Variável | Para quê |
|---|---|
| `AUTHORIZED_EMAIL` | o único e-mail que pode logar no seu app |
| `RESEND_API_KEY` (ou outro provedor de e-mail) | manda o código de login por e-mail |
| `VAPID_PUBLIC` / `VAPID_PRIVATE_JWK` | notificação push nativa (gere com `npx web-push generate-vapid-keys`) |
| `PLUGGY_CLIENT_ID` / `PLUGGY_CLIENT_SECRET` / `PLUGGY_ITEM_ID` | importação automática do banco (opcional — veja abaixo) |
| `CRON_KEY` | chave que só o agendador (cron) usa pra chamar o sync sozinho |

Edite também em `functions/_shared.js` a linha `sub: 'mailto:SEU_EMAIL_AQUI@exemplo.com'`
pro seu e-mail (é exigido pelo padrão Web Push).

### 5. Importação automática (Pluggy) — opcional

Sem isso, você ainda consegue importar extratos/faturas manualmente (CSV do
Nubank) direto no app. Com Pluggy, o app puxa sozinho a cada sincronização.

1. Crie conta em [pluggy.ai](https://pluggy.ai), pegue `CLIENT_ID`/`CLIENT_SECRET`.
2. Conecte sua conta bancária lá (fluxo deles, Meu Pluggy).
3. Pegue o `itemId` da conexão e salve como secret `PLUGGY_ITEM_ID`.

Cron automático (opcional, roda sozinho a cada X horas): veja a pasta `cron/`
— é um Cloudflare Worker separado, com seu próprio `wrangler.toml`.

### 6. Personalize as categorias (edite o código, é rápido)

Abra `APP/js/caixas.js` — é o único arquivo com lógica "pessoal": regras tipo
"gasto no restaurante X = almoço", "Pix pra fulano = aluguel". Tem exemplos
comentados; apague o que não usa e troque pelos seus próprios nomes/lugares.

Depois de editar, re-faça o deploy:

```bash
npx wrangler pages deploy APP --project-name=meu-financeiro
```

### 7. Primeiro uso

Abra o site publicado, faça login (recebe o código por e-mail), crie suas
"caixinhas" (orçamento por categoria) na aba Meta, e importe seu primeiro
extrato (CSV do Nubank) ou espere o Pluggy sincronizar.

## Rodando os testes

```bash
node --test TESTS/*.test.mjs
```

## Estrutura

- `APP/` — o app em si (PWA, estático, sem build step)
- `functions/` — backend (Cloudflare Pages Functions): login, sync, push, Pluggy
- `db/schema.sql` — estrutura do banco D1 (rode uma vez, no passo 2)
- `cron/` — Worker opcional pra sincronizar sozinho de tempos em tempos
- `TESTS/` — testes automatizados (Node.js nativo, sem dependências)

## Privacidade

Seus dados financeiros ficam no SEU banco D1 (Cloudflare), na sua conta. Este
repositório não tem — e nunca deve ter — nenhuma transação, valor, ou nome
real de ninguém. Ao personalizar `caixas.js` com seus próprios dados, não
publique essas mudanças de volta num repositório público.
