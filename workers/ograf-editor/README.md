# workers/ograf-editor — Cloudflare host (develop live, production ready)

Static host for the fork. Everything runs from the repo root — never `cd`.
Deploy scripts ALWAYS rebuild first (`worker:build` = editor build + dist copy),
so there is nothing to remember before deploying:

```powershell
bun run worker:build              # editor build + copy dist (+ _headers)
bun run worker:dev                 # wrangler dev --local (preview, no deploy)
bun run worker:deploy:develop      # rebuild + deploy to ograf.souv.dev
bun run worker:deploy:production   # rebuild + deploy to ograf.souv.tv
```

## Local (Bun)

```powershell
# 1) editor (Vite, cloud panel on)
$env:VITE_SOUV_API = "https://api.souv.live:8787"
$env:VITE_SOUV_ACCOUNT_URL = "https://account.souv.live:8787"
$env:VITE_CLOUD_SAVE = "1"
bun run dev

# 2) preview the exact deploy bundle (no deploy)
bun run worker:build
bun run worker:dev
```

## Deploy

| env        | comando                            | domínio        | Souv API             | workers.dev |
| ---------- | ---------------------------------- | -------------- | -------------------- | ----------- |
| develop    | `bun run worker:deploy:develop`    | ograf.souv.dev | https://api.souv.dev | sim         |
| production | `bun run worker:deploy:production` | ograf.souv.tv  | https://api.souv.tv  | não         |

Ambos repetem os bindings no toml (bindings não são herdados por env):
GATEWAY (Durable Object) + AI + ASSETS; `GIT_REV` é injetado pelo
`scripts/wrangler.mjs` a cada deploy e aparece no `/health`.
Para validar a configuração antes da publicação, rode o dry-run na raiz do repositório.

```powershell
bun workers/ograf-editor/scripts/wrangler.mjs deploy --env production --dry-run
```

Nota de ambiente: o build Vite exige Node 20+ no PATH (o Node 16 do sistema
quebra o `vite build` com `node:util has no export styleText`); use o
Node 24 do nvm. Builds/deploys sempre via Bun (`bun run`), nunca npm/tsx.

## Gateway smoke (no deploy)

```powershell
# terminal 1 (worker + gateway, Souv reachable for auth-positive checks):
bun workers/ograf-editor/scripts/wrangler.mjs dev --local --port 4321 --var SOUV_API:https://api.souv.dev
# terminal 2:
bun workers/ograf-editor/scripts/smoke-gateway.mjs
# with a fake tab roundtrip:
$env:WITH_TAB = "1"; bun workers/ograf-editor/scripts/smoke-gateway.mjs
# where the sandbox blocks workerd outbound (auth unverifiable locally):
$env:EXPECT_AUTH_FAIL = "1"; bun workers/ograf-editor/scripts/smoke-gateway.mjs
```

Notes: `dist/` is generated (git-ignored). `/health` is served by
`src/worker.ts`; everything else comes from Static Assets with SPA fallback.
The tab bridge (`/bridge?token=`) carries the Souv token in the query string
(WebSocket upgrades cannot set headers) — prefer short-lived tokens.

## AI chat (default-on, no deploy)

`POST /ai/chat` (SSE) runs the Workers AI model (`ai` binding,
`AI_MODEL`, default DeepSeek Flash) with the
14 MCP tools as functions; tool calls fan out to the ORIGIN TAB's
GatewayDO stub (`/internal/tool-call`, routed by `tabId`) so concurrent
tabs on different projects never mix. Same Souv Bearer gate as `/mcp`.

```powershell
# terminal 1 (worker):
bun run worker:dev
# terminal 2 (editor and Worker on the same origin):
bun workers/ograf-editor/scripts/smoke-ai.mjs
```

After Souv login, the editor opens a same-origin WebSocket to the Worker. Both the AI assistant and external MCP clients edit the originating tab. The editor exposes its Streamable HTTP URL in **Souv → Copy MCP URL**. Configure that URL and a Souv Bearer credential in the external client. The token is separate from the copied URL.

The Worker returns tool errors to the client when an edit fails or the target tab is unavailable. The assistant reports its execution limits. Configure `AI_MODEL` per environment in `wrangler.toml`.
