/**
 * Cloud mount (additive only). Imported once from `main.tsx` as a side effect.
 * - Consumes a `?souv_token=` / `?auth=` login callback if present.
 * - Registers WebMCP tools when the browser exposes the API.
 * - Starts the opt-in MCP gateway tab bridge.
 * Souv UI lives in the native flows (Menubar Souv menu, Save/Export dialogs).
 * No existing editor module is modified by this file.
 */
import { consumeTokenFromLocation, isSouvLoggedIn, checkCookieSession } from './souvAuth';
import { disposeWebMCPTools, registerWebMCPTools } from './webmcpHost';
import { startGatewayBridge } from './gatewaySocket';
import { startAiAssistantBridge } from '../state/agentBridge';

if (typeof window !== 'undefined') {
  consumeTokenFromLocation();
  // A cookie session from another tab isn't visible until probed once.
  if (!isSouvLoggedIn()) void checkCookieSession();
  void registerWebMCPTools().catch(() => {
    // Keep registration failures visible without logging tool inputs or tokens.
    console.error('WebMCP registration failed. Reload the editor to try again.');
  });
  startGatewayBridge();
  startAiAssistantBridge();
}

// Vite replaces this side-effect module during development; release the old
// document-scoped registrations before the replacement registers them again.
if (import.meta.hot) import.meta.hot.dispose(disposeWebMCPTools);
