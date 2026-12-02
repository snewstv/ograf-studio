import { describe, expect, test } from 'bun:test';
import { MCP_TOOL_NAMES } from './catalog';
import { respondToMessage } from './mcpRouter';

const callTab = async (name: string, args: Record<string, unknown>) => ({ echo: name, args });

describe('mcp router (OG-028G)', () => {
  test('initialize negotiates a known version, falls back to latest', async () => {
    const known = (await respondToMessage(
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } },
      { callTab },
    )) as { result: { protocolVersion: string; serverInfo: { name: string } } };
    expect(known.result.protocolVersion).toBe('2025-06-18');
    expect(known.result.serverInfo.name).toBe('ograf-studio-gateway');
    const fallback = (await respondToMessage(
      { jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '2099-01-01' } },
      { callTab },
    )) as { result: { protocolVersion: string } };
    expect(fallback.result.protocolVersion).toBe('2025-11-25');
  });

  test('tools/list exposes the 14 catalog tools', async () => {
    const reply = (await respondToMessage(
      { jsonrpc: '2.0', id: 3, method: 'tools/list', params: {} },
      { callTab },
    )) as { result: { tools: Array<{ name: string; inputSchema: unknown }> } };
    expect(reply.result.tools.map((t) => t.name)).toEqual([...MCP_TOOL_NAMES]);
    const apply = reply.result.tools.find((t) => t.name === 'ograf_apply_operations');
    expect(apply?.inputSchema).toMatchObject({ required: ['expectedRevision', 'operations'] });
  });

  test('capabilities and other calls reach the tab', async () => {
    const reply = await respondToMessage(
      { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'ograf_get_capabilities' } },
      { callTab },
    );
    expect(reply?.result).toMatchObject({ structuredContent: { echo: 'ograf_get_capabilities' } });
  });

  test('unknown tool, unknown method and invalid envelopes error cleanly', async () => {
    const unknownTool = (await respondToMessage(
      { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'nope', arguments: {} } },
      { callTab },
    )) as { error: { code: number } };
    expect(unknownTool.error.code).toBe(-32602);
    const unknownMethod = (await respondToMessage(
      { jsonrpc: '2.0', id: 7, method: 'resources/list', params: {} },
      { callTab },
    )) as { error: { code: number } };
    expect(unknownMethod.error.code).toBe(-32601);
    const invalid = (await respondToMessage({ nope: true }, { callTab })) as {
      error: { code: number };
    };
    expect(invalid.error.code).toBe(-32600);
    const notification = await respondToMessage(
      { jsonrpc: '2.0', method: 'notifications/initialized', params: {} },
      { callTab },
    );
    expect(notification).toBeUndefined();
  });

  test('tool failures are repairable MCP results', async () => {
    const reply = await respondToMessage(
      { jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'ograf_undo' } },
      {
        callTab: async () => {
          throw new Error('retry');
        },
      },
    );
    expect(reply?.result).toEqual({ isError: true, content: [{ type: 'text', text: 'retry' }] });
  });

  test('notifications never invoke tools or return a response', async () => {
    let called = false;
    const reply = await respondToMessage(
      { jsonrpc: '2.0', method: 'tools/call', params: { name: 'ograf_undo' } },
      {
        callTab: async () => {
          called = true;
        },
      },
    );
    expect(reply).toBeUndefined();
    expect(called).toBe(false);
  });

  test('preserves a tool result with structured content', async () => {
    const result = {
      content: [{ type: 'text', text: 'details' }],
      structuredContent: { revision: 2 },
      isError: true,
    };
    const reply = await respondToMessage(
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ograf_undo' } },
      { callTab: async () => result },
    );
    expect(reply?.result).toEqual(result);
  });

  test('returns captures, strips and previews as MCP images without duplicating base64', async () => {
    const capture = {
      mimeType: 'image/png',
      data: 'cG5n',
      width: 640,
      height: 360,
      comparison: { mimeType: 'image/png', data: 'ZGlmZg==', meanDifference: 0.1 },
    };
    for (const name of ['ograf_capture', 'ograf_render_strip', 'ograf_apply_operations']) {
      const value =
        name === 'ograf_apply_operations' ? { mode: 'preview', capture, revision: 2 } : capture;
      const reply = await respondToMessage(
        { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name } },
        { callTab: async () => value },
      );
      const result = reply?.result as {
        content: Array<Record<string, unknown>>;
        structuredContent: unknown;
      };
      expect(result.content.slice(1)).toEqual([
        { type: 'image', mimeType: 'image/png', data: 'cG5n' },
        { type: 'image', mimeType: 'image/png', data: 'ZGlmZg==' },
      ]);
      expect(JSON.stringify(result.structuredContent)).not.toContain('cG5n');
      expect(JSON.stringify(result.structuredContent)).not.toContain('ZGlmZg==');
      expect(result.content[0]?.text).not.toContain('cG5n');
      expect(result.content[0]?.text).not.toContain('ZGlmZg==');
      expect(JSON.stringify(result.structuredContent)).toContain('meanDifference');
    }
  });
});
