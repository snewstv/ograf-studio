/**
 * Tab side of the MCP gateway bridge (OG-028G).
 *
 * The assistant is always available after login: no VITE_* kill-switch,
 * no `?ai_chat=` / `?gateway_url=` query params. When the user is logged
 * in, the tab opens `wss://<editor-host>/bridge?token=` so the worker AI
 * loop (and any external MCP client holding the same Souv token) can
 * drive the 14 WebMCP tools through this tab
 * (`webmcpFallbackBridge.executeTool`, same handlers as WebMCP).
 * No tab state leaves the browser except tool results for the token owner.
 */
import { getSouvToken, onSouvAuthChange } from './souvAuth';
import { webmcpFallbackBridge, type WebMCPToolName } from './webmcpHost';

/**
 * Per-tab id for the worker tool loop (OG-091). One id per tab, kept in
 * `sessionStorage` so reloads in the same tab keep their GatewayDO stub
 * (and concurrent tabs on different projects never share a bridge slot).
 */
const TAB_ID_KEY = 'ograf-studio:tab-id';

let cachedTabId: string | null = null;

export function getTabId(): string {
  if (cachedTabId) return cachedTabId;
  try {
    cachedTabId = sessionStorage.getItem(TAB_ID_KEY);
  } catch {
    cachedTabId = null;
  }
  if (!cachedTabId) {
    cachedTabId =
      typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : Date.now().toString(36) + '-' + Math.floor(Math.random() * 4294967295).toString(36);
    try {
      sessionStorage.setItem(TAB_ID_KEY, cachedTabId);
    } catch {
      // Private mode: the tab keeps its in-memory id for this load.
    }
  }
  return cachedTabId;
}

/** MCP endpoint for this tab. Configure the Souv Bearer token separately. */
export function getGatewayMcpUrl(): string {
  const url = new URL('/mcp', window.location.origin);
  url.searchParams.set('tabId', getTabId());
  return url.toString();
}

/** Consecutive failed bridge attempts without a successful open. */
let consecutiveBridgeFailures = 0;
/** After this many consecutive failures, take a fresh bridge slot. */
const MAX_BRIDGE_FAILURES_BEFORE_ROTATE = 5;

/**
 * Takes a fresh bridge slot (new tabId) after repeated failures. A stub can
 * be left rejecting handshakes (e.g. stranded on a previous worker version
 * after a deploy), and every retry would otherwise hit the same stub
 * forever. Rotating routes to a fresh stub on the current version;
 * in-flight calls on the old stub settle as no-tab errors.
 */
function rotateBridgeSlot(): void {
  consecutiveBridgeFailures = 0;
  cachedTabId = null;
  try {
    sessionStorage.removeItem(TAB_ID_KEY);
  } catch {
    // Private mode: the in-memory id is still replaced below.
  }
  getTabId();
}

function bridgeUrl(token: string): string | null {
  const query =
    'bridge?token=' + encodeURIComponent(token) + '&tabId=' + encodeURIComponent(getTabId());
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return protocol + '//' + window.location.host + '/' + query;
}

let socket: WebSocket | null = null;
let retryTimer: number | null = null;
/** Watchdog for a handshake that never settles (no open, no close). */
let connectingTimer: number | null = null;
let started = false;
/** Set when this tab was replaced by a newer tab: never auto-reconnect. */
let replaced = false;

export type GatewayBridgeStatus = 'off' | 'connecting' | 'connected' | 'replaced';

let bridgeStatus: GatewayBridgeStatus = 'off';
const statusListeners = new Set<(status: GatewayBridgeStatus) => void>();

/** Last bridge failure for on-page diagnostics (no tokens or URLs). */
let lastBridgeError: string | null = null;
let bridgeAttempts = 0;

/** Read-only diagnostics for field debugging (no secrets). */
export interface BridgeDiagnostics {
  status: GatewayBridgeStatus;
  attempts: number;
  consecutiveFailures: number;
  lastError: string | null;
  tabIdPrefix: string;
  hasToken: boolean;
}

export function readBridgeDiagnostics(): BridgeDiagnostics {
  return {
    status: bridgeStatus,
    attempts: bridgeAttempts,
    consecutiveFailures: consecutiveBridgeFailures,
    lastError: lastBridgeError,
    tabIdPrefix: getTabId().slice(0, 8),
    hasToken: !!getSouvToken(),
  };
}

if (typeof window !== 'undefined') {
  (window as unknown as Record<string, unknown>).__ografBridge = { read: readBridgeDiagnostics };
}

function setBridgeStatus(status: GatewayBridgeStatus): void {
  bridgeStatus = status;
  for (const listener of statusListeners) listener(status);
}

export function getGatewayBridgeStatus(): GatewayBridgeStatus {
  return bridgeStatus;
}

export function onGatewayBridgeChange(listener: (status: GatewayBridgeStatus) => void): () => void {
  statusListeners.add(listener);
  return () => {
    statusListeners.delete(listener);
  };
}

function scheduleReconnect(): void {
  if (retryTimer !== null || !getSouvToken()) return;
  retryTimer = window.setTimeout(() => {
    retryTimer = null;
    connect();
  }, 3000);
}

function connect(): void {
  const token = getSouvToken();
  if (!token || (socket && socket.readyState <= WebSocket.OPEN)) return;
  const url = bridgeUrl(token);
  if (!url) return;
  let ws: WebSocket;
  try {
    bridgeAttempts += 1;
    ws = new WebSocket(url);
  } catch {
    lastBridgeError = 'construct-throw';
    scheduleReconnect();
    return;
  }
  socket = ws;
  setBridgeStatus('connecting');
  // Watchdog: a handshake that never settles (no open, no close) would
  // otherwise freeze retries forever, because connect() skips while a
  // CONNECTING socket exists. Force it closed so onclose drives the retry.
  if (connectingTimer !== null) window.clearTimeout(connectingTimer);
  connectingTimer = window.setTimeout(() => {
    connectingTimer = null;
    try {
      if (ws.readyState === WebSocket.CONNECTING) ws.close();
    } catch {
      // Already gone; onclose (if it fires) drives the normal retry.
    }
  }, 10000);
  ws.onopen = () => {
    if (connectingTimer !== null) {
      window.clearTimeout(connectingTimer);
      connectingTimer = null;
    }
    consecutiveBridgeFailures = 0;
    lastBridgeError = null;
    setBridgeStatus('connected');
    ws.send(JSON.stringify({ type: 'bridge.hello' }));
  };
  ws.onmessage = (event) => {
    void (async () => {
      let message: {
        type?: string;
        callId?: string;
        name?: WebMCPToolName;
        args?: Record<string, unknown>;
      };
      try {
        message = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (message.type === 'bridge.replaced') {
        // Another tab holds this tabId: take a fresh slot and rejoin
        // instead of fighting over the shared one (rotation moves away
        // from the contested id, so concurrent tabs converge to
        // distinct slots instead of evicting each other in a loop).
        rotateBridgeSlot();
        setBridgeStatus('replaced');
        try {
          ws.close(1000, 'Replaced');
        } catch {
          // Already closing.
        }
        return;
      }
      if (message.type !== 'tool.call' || !message.callId || !message.name) return;
      const sendResult = (payload: unknown) => {
        try {
          ws.send(JSON.stringify(payload));
        } catch {
          // Socket closed mid-call; the DO timeout settles the caller.
        }
      };
      try {
        const result = await webmcpFallbackBridge.executeTool(message.name, message.args ?? {});
        sendResult({ type: 'tool.result', callId: message.callId, ok: true, result });
      } catch (error) {
        sendResult({
          type: 'tool.result',
          callId: message.callId,
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    })();
  };
  ws.onclose = (event) => {
    if (connectingTimer !== null) {
      window.clearTimeout(connectingTimer);
      connectingTimer = null;
    }
    if (socket === ws) socket = null;
    if (replaced) {
      replaced = false;
      return;
    }
    consecutiveBridgeFailures += 1;
    if (consecutiveBridgeFailures >= MAX_BRIDGE_FAILURES_BEFORE_ROTATE) rotateBridgeSlot();
    try {
      const code =
        event && typeof (event as CloseEvent).code === 'number' ? (event as CloseEvent).code : -1;
      const clean =
        event && typeof (event as CloseEvent).wasClean === 'boolean'
          ? (event as CloseEvent).wasClean
          : false;
      lastBridgeError = 'close code=' + code + ' clean=' + clean;
    } catch {
      lastBridgeError = 'close';
    }
    setBridgeStatus('connecting');
    scheduleReconnect();
  };
  ws.onerror = () => {
    lastBridgeError = 'error-event';
    try {
      ws.close();
    } catch {
      // Reconnect is driven by onclose.
    }
  };
}

export function disconnectGatewayBridge(): void {
  if (retryTimer !== null) {
    window.clearTimeout(retryTimer);
    retryTimer = null;
  }
  if (connectingTimer !== null) {
    window.clearTimeout(connectingTimer);
    connectingTimer = null;
  }
  if (socket) {
    try {
      socket.close(1000, 'Logged out');
    } catch {
      // Already closed.
    }
    socket = null;
  }
  setBridgeStatus('off');
}

/** Idempotent: call once from `mount.ts`. */
export function startGatewayBridge(): void {
  if (started) return;
  started = true;
  onSouvAuthChange((token) => {
    if (token) connect();
    else disconnectGatewayBridge();
  });
  if (getSouvToken()) connect();
}

/**
 * Ensures the ORIGIN TAB bridge is connected for the worker AI loop
 * (OG-092). Reuses the single tab socket (same replaced slot as an
 * external MCP client) and routes by `tabId`, so no second connection is
 * opened per turn. The assistant is always available after login.
 */
export function ensureBridgeForAI(): void {
  startGatewayBridge();
  if (getSouvToken()) connect();
}
