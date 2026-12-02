import { describe, expect, test } from 'bun:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { GatewayDO } from './gatewayDO';
import worker from './worker';

describe('MCP SDK over HTTP', () => {
  test('initializes, lists tools and receives repairable no-tab errors through worker routing', async () => {
    const auth = Bun.serve({
      port: 0,
      fetch: () => Response.json({ data: { ografProjects: { edges: [] } } }),
    });
    const gateways = new Map<string, GatewayDO>();
    const namespace = {
      idFromName: (name: string) => name,
      get: (id: string) => {
        let gateway = gateways.get(id);
        if (!gateway) {
          gateway = new GatewayDO({} as DurableObjectState, { SOUV_API: auth.url.origin });
          gateways.set(id, gateway);
        }
        return { fetch: (request: Request) => gateway!.fetch(request) };
      },
    };
    const server = Bun.serve({
      port: 0,
      fetch: (request) => worker.fetch(request, { GATEWAY: namespace }),
    });
    const transport = new StreamableHTTPClientTransport(new URL('/mcp?tabId=sdk-tab', server.url), {
      requestInit: { headers: { Authorization: 'Bearer sdk-test-token' } },
    });
    const client = new Client({ name: 'gateway-test', version: '1' });
    try {
      await client.connect(transport);
      expect((await client.listTools()).tools.some((tool) => tool.name === 'ograf_undo')).toBe(
        true,
      );
      const result = await client.callTool({ name: 'ograf_undo', arguments: {} });
      expect(result.isError).toBe(true);
      expect(result.content).toEqual([
        { type: 'text', text: expect.stringContaining('No editor tab') },
      ]);
    } finally {
      await client.close();
      server.stop(true);
      auth.stop(true);
    }
  });
});
