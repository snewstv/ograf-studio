# Souv cloud layer (fork-only, additive)

Editor-side additions live in this folder plus minimal hooks elsewhere
(`main.tsx` import, `Menubar.tsx` Souv menu, `TemplateSaveDialog[.css]` Souv
destination, `PreviewExportPanel.tsx` cloud status, `projectStore.ts`
`volkBinding` union). Upstream flows stay intact and mergeable.

## Files

- `souvAuth.ts` — Souv login (account `/signin?continue=` → `?auth=` token,
  HttpOnly cookie fallback), tab-scoped token (`sessionStorage`),
  `requireSouvLogin()`, plus multi-account selection (`get/setSouvAccID`,
  `onSouvAccountChange`, persisted in `localStorage` — an id, not a secret).
  Token never goes to `.ogs`, logs, or zip.
- `souvProjects.ts` — S1/S2/E1-nuvem GraphQL client (`POST {SOUV_API}/api/graphql`).
  Reuses local `.ogs` JSON + certified export bytes, preserving `v_volk`.
  Every operation takes the selected `accID` (personal account when unset);
  `listSouvAccounts()` (`userAccounts(withMe: true)`) feeds the selectors,
  and `copyCloudProjectToAccount()` clones source + package across accounts.
- `volkFields.ts` — Volk catalog client (`GET {VITE_VOLK_API}/api/ograf/sources`,
  backend é fonte única; cache 10min; sem lista local).
- `webmcpHost.ts` — imperative WebMCP host (`document.modelContext.registerTool`)
  and shared handlers for the existing internal tab bridge.
- `mount.tsx` — side-effect mount (login callback, WebMCP, gateway bridge).

## Local run (Bun — package manager and runner of this fork)

```powershell
# from E:\projetos\ograf-studio
bun install
$env:VITE_SOUV_API = "https://api.souv.live:8787"
$env:VITE_SOUV_ACCOUNT_URL = "https://account.souv.live:8787"
$env:VITE_VOLK_API = "https://volk.souv.dev" # local Volk: visao `wrangler dev` URL
$env:VITE_CLOUD_SAVE = "1"
# optional local-only bypass (never production):
# $env:VITE_SOUV_DEV_TOKEN = "<paste a souv auth token>"
bun run dev
```

Without `VITE_CLOUD_SAVE=1` the editor behaves exactly like upstream
(the Souv menu is hidden, WebMCP registration is a no-op where unsupported).

## Native Souv flows (no popup-card needed)

- **Menubar → Souv**: login/logout/status + account selector (personal +
  invited accounts; saves/exports/lists target the selected one, picked in
  the `AccountSelectDialog` modal from the Souv menu) + project
  manager + link to the Souv account. The tab
  logout clears only the tab token; the browser (cookie) session stays until
  you log out in the Souv account. The account selection is per-browser
  (`localStorage`) by design: tab logout also resets it in every tab, so the
  next login never inherits the previous user's selected account.
- **Save Project dialog**: destination radio **This computer / Souv cloud**
  (login-gated). **Export .ograf.zip dialog**: same destination radio;
  Souv publishes the certified zip.

> Security note: the `?souv_token=`/`#souv_token=` login callback puts a bearer
> token in the URL (history, and potentially referer headers/logs). Prefer
> short-lived Souv tokens; the token itself is kept in memory + `sessionStorage`
> only and never lands in `.ogs`, logs, or the exported zip.

## MCP gateway tab bridge (opt-in)

```powershell
$env:VITE_MCP_GATEWAY = "1"
# optional: point the tab socket elsewhere (default: same host, /bridge).
# NOTE: the deployed CSP only allows same-host sockets ('self'); a custom
# URL such as ws://127.0.0.1:4321 is not supported (same-host only).
```

With a Souv token in session, the tab keeps `wss://<host>/bridge?token=`
open so the worker gateway (`workers/ograf-editor`) can forward MCP
`tools/call` from an external client holding the same token. Executions reuse
the WebMCP handlers (`webmcpFallbackBridge`). Covered by
`gatewayCatalog.test.ts` (catalog parity) and worker `mcpRouter.test.ts`
(`bun test` in `workers/ograf-editor`).

## Native WebMCP

The editor detects `document.modelContext.registerTool` and registers 14 tools
with executable callbacks, input schemas and read-only/untrusted-content hints.
No browser API means no native registration. Registration is idempotent per
document; an AbortSignal releases the tools on disposal/HMR. A failed batch is
released and reported instead of announcing a working partial registration.

The native descriptions reflect the current local handlers: scene query/inspect
return the full project, timeline lists composition ids/names, design review
returns the compiled data schema, and capabilities lists the tab tools. These
are narrower than the standalone MCP server's features. Native authoring exposes
undoable `apply` only; `expectedRevision` is currently validated as an integer,
not compared against a local revision. Native proposal/preview/dry-run modes
are rejected because this handler does not stage an Accept/Reject proposal.

`webmcpRegistration.test.ts` exercises the browser-facing registration callbacks
and lifecycle in isolation. Discovery by a real WebMCP browser agent and DOM
capture/text measurement still require a supporting browser and a foreground
editor tab; unit tests do not establish that end-to-end compatibility.
