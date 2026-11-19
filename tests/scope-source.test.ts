import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiClient } from '../src/api-client.js';
import { ScopeChecker } from '../src/scopes.js';
import { registerAuthTools } from '../src/tools/auth.js';

const whoami = (scopes: string[] | null, extra: Record<string, unknown> = {}) => ({
  user: { id: 'u1', email: 'a@b.test', firstName: 'Ada', lastName: 'Lovelace', roles: ['user'], isActive: true },
  authType: scopes ? 'api-key' : 'jwt',
  key: scopes ? { id: 'key-1', projectId: 'proj-1', scopes } : null,
  ...extra,
});

function fakeApi(result: unknown, credentialKey = 'cred-a') {
  return {
    get: vi.fn().mockResolvedValue(result),
    getCredentialContextKey: vi.fn(() => credentialKey),
  };
}

describe('ScopeChecker scope source', () => {
  it('reads the key scopes from /auth/whoami, never /auth/mcp-scopes', async () => {
    const api = fakeApi(whoami(['tasks:read']));
    const checker = new ScopeChecker(api as unknown as ApiClient);

    await checker.checkScope('tasks:read');

    expect(api.get).toHaveBeenCalledTimes(1);
    expect(api.get).toHaveBeenCalledWith('/auth/whoami');
  });

  it('accepts search:read when the key holds it', async () => {
    const api = fakeApi(whoami(['search:read']));
    await expect(new ScopeChecker(api as unknown as ApiClient).checkScope('search:read')).resolves.toBeUndefined();
  });

  it('rejects a missing scope locally with an accurate, token-free message', async () => {
    const api = fakeApi(whoami(['tasks:read']));
    const checker = new ScopeChecker(api as unknown as ApiClient);

    const error = await checker.checkScope('tasks:write').catch(e => e as Error);

    expect(error).toBeInstanceOf(Error);
    expect(error.message).toContain('tasks:write');
    expect(error.message).toContain('/api-keys');
    expect(error.message).not.toContain('plan');
  });

  it('does not block locally when the identity is not an API key (server is authoritative)', async () => {
    const api = fakeApi(whoami(null));
    await expect(new ScopeChecker(api as unknown as ApiClient).checkScope('tasks:write')).resolves.toBeUndefined();
  });

  it('isolates the cache per credential context', async () => {
    let credential = 'cred-a';
    const api = {
      get: vi.fn()
        .mockResolvedValueOnce(whoami(['tasks:read']))
        .mockResolvedValueOnce(whoami(['tasks:write'])),
      getCredentialContextKey: vi.fn(() => credential),
    };
    const checker = new ScopeChecker(api as unknown as ApiClient);

    await checker.checkScope('tasks:read');
    credential = 'cred-b';
    await expect(checker.checkScope('tasks:read')).rejects.toThrow('tasks:read');
    await checker.checkScope('tasks:write');
    credential = 'cred-a';
    await checker.checkScope('tasks:read');

    expect(api.get).toHaveBeenCalledTimes(2);
  });
});

describe('taskhub_whoami output', () => {
  afterEach(() => vi.restoreAllMocks());

  it('shows the key real scopes and safe metadata, never a token', async () => {
    const api = fakeApi(whoami(['search:read', 'tasks:read']));
    const handlers: Array<() => Promise<{ content: { text: string }[] }>> = [];
    const server = { tool: (...args: unknown[]) => handlers.push(args.at(-1) as never) };
    registerAuthTools(server as never, api as unknown as ApiClient, new ScopeChecker(api as unknown as ApiClient));

    const text = (await handlers[0]()).content[0].text;

    expect(api.get).toHaveBeenCalledWith('/auth/whoami');
    expect(text).toContain('search:read, tasks:read');
    expect(text).toContain('key-1');
    expect(text).toContain('proj-1');
    expect(text).toContain('api-key');
    expect(text).not.toMatch(/thk_|bearer|authorization|mcp-scopes/i);
  });
});

// Needs the sibling backend checkout (monorepo dev layout); skipped in a standalone clone.
const BACKEND_CATALOG = new URL('../../backend/src/modules/api-keys/api-key.constants.ts', import.meta.url);

describe('scope catalog contract', () => {
  it.skipIf(!existsSync(BACKEND_CATALOG))('every checkScope literal in src/tools is in the backend API_KEY_SCOPES catalog', () => {
    const backend = readFileSync(BACKEND_CATALOG, 'utf8');
    const block = backend.match(/export const API_KEY_SCOPES = \[([\s\S]*?)\] as const/);
    expect(block).not.toBeNull();
    const catalog = new Set([...block![1].matchAll(/'([^']+)'/g)].map(m => m[1]));
    expect(catalog.size).toBeGreaterThan(0);

    const directory = new URL('../src/tools/', import.meta.url);
    const used = new Set<string>();
    for (const file of readdirSync(directory).filter(name => name.endsWith('.ts'))) {
      const source = readFileSync(new URL(file, directory), 'utf8');
      for (const m of source.matchAll(/checkScope\(\s*['"`]([^'"`]+)['"`]\s*\)/g)) used.add(m[1]);
    }

    expect(used.size).toBeGreaterThan(0);
    expect([...used].filter(scope => !catalog.has(scope))).toEqual([]);
  });
});
