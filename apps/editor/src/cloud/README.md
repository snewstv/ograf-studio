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
bun run dev
```

`VITE_CLOUD_SAVE` controls the Souv file destinations. Native WebMCP registration
depends on browser support. The gateway connects using the signed-in tab.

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

## Connect an external MCP client

Sign in to Souv in the editor tab containing the template. Open **Souv → Copy MCP URL** and use that URL with an MCP client supporting Streamable HTTP. Configure the Souv token separately in the client's `Authorization: Bearer` header. Keep the tab open. A second tab has its own URL and revision history.

## Edit the live template

Native WebMCP, the external gateway and the in-app assistant execute the same 14 tools against the open document. Native tools register through `document.modelContext.registerTool` in supporting browsers. Registration is scoped to the document and disposed through an AbortSignal.

1. Call `ograf_query_scene` with a filter such as `{"elementTypes":["text"],"nameContains":"Headline"}`. Use the returned revision, composition and layer IDs. Use `ograf_inspect_scene` for the layer's content, visual properties and bindings.
2. For unfamiliar edits, call `ograf_get_capabilities` with `{"operationTypes":["update_element"]}` to see the accepted fields. To change a text layer, send `ograf_apply_operations` with the revision and an operation shaped like `{"type":"update_element","layerId":"<returned id>","patch":{"content":"New headline"}}`.
3. Read the layer again to confirm the requested value. A stale revision rejects the entire batch. Read the current state before retrying. `ograf_undo` reverses an applied batch in one step.
4. Use `dry-run` to validate a batch, `preview` to render its projected result, and `propose` to let the operator accept or reject that exact change in the editor. A proposal becomes stale if its base changes.

The active composition is the default for a layer edit. Use an explicit `compositionId` to target another composition. `ograf_get_project` returns project metadata, a layer list and data fields by default. Request `include` sections for detailed elements, tracks, library assets or review data. Captures and strips return images to external clients. A capture can compare its rendered frame with a supplied reference picture.
