import { describe, expect, test } from 'bun:test';
import worker from './worker';

describe('gateway routing', () => {
  test('validates browser origins before routing and accepts same-origin requests', async () => {
    for (const path of ['/mcp', '/bridge']) {
      const request = (origin: string) =>
        new Request('https://editor.test' + path, { headers: { Origin: origin } });
      expect((await worker.fetch(request('https://another.test'), {})).status).toBe(403);
      expect((await worker.fetch(request('https://editor.test'), {})).status).toBe(401);
    }
  });
  test('routes MCP to the same token and tab scope as the bridge, preserving token-only routing', async () => {
    const names: string[] = [];
    const gateway = {
      idFromName(name: string) {
        names.push(name);
        return name;
      },
      get() {
        return { fetch: async () => new Response('ok') };
      },
    };
    const env = { GATEWAY: gateway };
    const request = (path: string, token: string) =>
      new Request(`https://editor.test${path}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
    await worker.fetch(request('/mcp?tabId=tab-a', 'one'), env);
    await worker.fetch(request('/bridge?token=one&tabId=tab-a', 'one'), env);
    await worker.fetch(request('/mcp?tabId=tab-b', 'one'), env);
    await worker.fetch(request('/mcp?tabId=tab-a', 'two'), env);
    await worker.fetch(request('/mcp', 'one'), env);
    await worker.fetch(request('/bridge?token=one', 'one'), env);
    expect(names[0]).toBe(names[1]);
    expect(new Set(names.slice(0, 3)).size).toBe(2);
    expect(names[3]).not.toBe(names[0]);
    expect(names[4]).toBe(names[5]);
    expect(names[4]).not.toBe(names[0]);
  });
});
