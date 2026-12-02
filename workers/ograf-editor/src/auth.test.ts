import { afterEach, describe, expect, test } from 'bun:test';
import { bearerToken, verifySouvToken } from './auth';

describe('bearerToken parsing (P2 hardening)', () => {
  const req = (authorization?: string) =>
    new Request('https://worker.test/mcp', {
      headers: authorization ? { Authorization: authorization } : {},
    });
  test('accepts the standard shape and trims padding', () => {
    expect(bearerToken(req('Bearer abc123'))).toBe('abc123');
    expect(bearerToken(req('Bearer   abc123  '))).toBe('abc123');
  });
  test('is case-insensitive on the scheme', () => {
    expect(bearerToken(req('bearer abc123'))).toBe('abc123');
    expect(bearerToken(req('BEARER abc123'))).toBe('abc123');
  });
  test('rejects missing, empty and spaced tokens', () => {
    expect(bearerToken(req())).toBeNull();
    expect(bearerToken(req('Bearer '))).toBeNull();
    expect(bearerToken(req('Bearer abc 123'))).toBeNull();
    expect(bearerToken(req('Basic abc123'))).toBeNull();
  });
});

const ENV = { SOUV_API: 'https://api.example.test' };
const previousFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = previousFetch;
});

describe('verifySouvToken schema handling', () => {
  test('accepts a token the Souv API confirms', async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ data: { ografProjects: { edges: [] } } }), {
        status: 200,
      })) as typeof fetch;
    try {
      const hash = await verifySouvToken(ENV, 'good-token-verify-test');
      expect(typeof hash).toBe('string');
    } finally {
      globalThis.fetch = previousFetch;
    }
  });

  test('rejects on schema-mismatch errors without throwing', async () => {
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          errors: [{ message: 'Cannot query field "ografProjects" on type "Query".' }],
        }),
        { status: 200 },
      )) as typeof fetch;
    try {
      await expect(verifySouvToken(ENV, 'stale-backend-verify-test')).resolves.toBeNull();
    } finally {
      globalThis.fetch = previousFetch;
    }
  });

  test('rejects malformed or incomplete successful HTTP responses', async () => {
    for (const body of ['not json', '{}', '{"data":null}', '{"data":{"ografProjects":null}}']) {
      globalThis.fetch = (async () => new Response(body, { status: 200 })) as typeof fetch;
      expect(await verifySouvToken(ENV, 'incomplete-token')).toBeNull();
    }
  });
});
