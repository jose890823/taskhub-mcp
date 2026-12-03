import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthManager } from '../src/auth.js';
import { ApiClient, AuthRequiredError } from '../src/api-client.js';
import { getCredentialStorePath, loadConfig } from '../src/config.js';
import { CredentialStore } from '../src/credential-store.js';
import { errorResult } from '../src/tools/helpers.js';
import { registerAuthTools } from '../src/tools/auth.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function injectMockToken(): string {
  const token = `mock-${randomUUID()}`;
  vi.stubEnv('TASKHUB_API_TOKEN', token);
  return token;
}

describe('default integration test policy', () => {
  it('keeps live coverage outside the default command', () => {
    const packageJson = JSON.parse(
      readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
    ) as { scripts: Record<string, string> };

    expect(packageJson.scripts.test).toContain('--exclude tests/live.test.ts');
    expect(packageJson.scripts['test:live']).toBe(
      'TASKHUB_MCP_LIVE=1 vitest run tests/live.test.ts',
    );
  });

  it('uses an injected token for a mocked read contract', async () => {
    const token = injectMockToken();
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      success: true,
      data: { id: 'user-a' },
    })));
    vi.stubGlobal('fetch', fetchMock);
    const config = loadConfig();

    await expect(new ApiClient(config, new AuthManager(config)).get('/auth/me'))
      .resolves.toEqual({ id: 'user-a' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1]).toMatchObject({
      headers: { Authorization: `Bearer ${token}` },
    });
  });

  it('keeps mocked write contracts local and does not require live opt-in', async () => {
    injectMockToken();
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      success: true,
      data: { id: 'task-a' },
    })));
    vi.stubGlobal('fetch', fetchMock);
    const api = new ApiClient(loadConfig(), new AuthManager(loadConfig()));

    await expect(api.post('/tasks', { title: 'contract fixture' }))
      .resolves.toEqual({ id: 'task-a' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: 'POST' });
  });

  it('fails closed in the default suite when no token is injected', async () => {
    vi.stubEnv('TASKHUB_API_TOKEN', '');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const api = new ApiClient(loadConfig(), new AuthManager(loadConfig()));

    await expect(api.get('/auth/me')).rejects.toBeInstanceOf(AuthRequiredError);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

const projectId = '33333333-3333-4333-8333-333333333333';
const profileToken = 'thk_profile_secret_value';
const envToken = 'thk_env_secret_value';
const legacyAccess = 'legacy-access-jwt-sentinel';
const legacyRefresh = 'legacy-refresh-jwt-sentinel';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), 'taskhub-int-'));
}

function writeLegacyFile(home: string): void {
  mkdirSync(join(home, '.taskhub'), { recursive: true });
  writeFileSync(join(home, '.taskhub', 'credentials.json'), JSON.stringify({
    accessToken: legacyAccess,
    refreshToken: legacyRefresh,
  }));
}

describe('API URL transport policy (strict host check)', () => {
  it.each([
    'http://localhost:3001/api',
    'http://127.0.0.1:3001/api',
    'http://[::1]:3001/api',
    'https://api.example.com/api',
  ])('allows %s', (apiUrl) => {
    expect(() => loadConfig({ TASKHUB_API_URL: apiUrl, HOME: '/home/test-user' })).not.toThrow();
  });

  it.each([
    'http://evil.example/?localhost',
    'http://evil.example/localhost',
    'http://localhost.evil.example/api',
    'http://127.0.0.1.evil.example/api',
    'http://localhost@evil.example/api',
    'http://evil.example/api#127.0.0.1',
    'http://api.example.com/api',
    'ftp://localhost/api',
    'not a url',
  ])('rejects %s over plain HTTP', (apiUrl) => {
    expect(() => loadConfig({ TASKHUB_API_URL: apiUrl, HOME: '/home/test-user' }))
      .toThrow(/HTTPS|valid URL/i);
  });

  it('does not echo credentials embedded in a rejected URL', () => {
    const failure = (() => {
      try {
        loadConfig({ TASKHUB_API_URL: 'http://user:pa55word-secret@evil.example/api?localhost' });
        return null;
      } catch (error) {
        return error as Error;
      }
    })();
    expect(failure).toBeInstanceOf(Error);
    expect(failure?.message).not.toContain('pa55word-secret');
  });
});

describe('credential resolution: profile, environment, and legacy file', () => {
  it('prefers the per-project profile over TASKHUB_API_TOKEN and never sends the env token', async () => {
    const dir = tempDir();
    try {
      const credentialsPath = join(dir, 'credentials.json');
      const store = new CredentialStore(credentialsPath);
      store.setToken(projectId, profileToken);
      const config = loadConfig({
        TASKHUB_API_URL: 'http://localhost:3001/api',
        TASKHUB_API_TOKEN: envToken,
        TASKHUB_CREDENTIALS_FILE: credentialsPath,
      });
      const fetchMock = vi.fn().mockResolvedValue(json({ success: true, data: {} }));
      vi.stubGlobal('fetch', fetchMock);
      const api = new ApiClient(config, new AuthManager(config, store), () => ({ projectId }));

      await api.get('/tasks');

      expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe(`Bearer ${profileToken}`);
      expect(JSON.stringify(fetchMock.mock.calls)).not.toContain(envToken);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('falls back to the env token when the linked project has no profile', async () => {
    const dir = tempDir();
    try {
      const config = loadConfig({
        TASKHUB_API_URL: 'http://localhost:3001/api',
        TASKHUB_API_TOKEN: envToken,
        TASKHUB_CREDENTIALS_FILE: join(dir, 'missing.json'),
      });
      const fetchMock = vi.fn().mockResolvedValue(json({ success: true, data: {} }));
      vi.stubGlobal('fetch', fetchMock);
      const api = new ApiClient(config, new AuthManager(config), () => ({ projectId }));

      await api.get('/tasks');

      expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe(`Bearer ${envToken}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('never uses the legacy ~/.taskhub/credentials.json, even when it is the only credential', async () => {
    const home = tempDir();
    const previousHome = process.env.HOME;
    try {
      writeLegacyFile(home);
      process.env.HOME = home;
      vi.stubEnv('TASKHUB_API_TOKEN', '');
      const config = loadConfig({ TASKHUB_API_URL: 'http://localhost:3001/api', HOME: home });
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);
      const api = new ApiClient(config, new AuthManager(config), () => ({ projectId }));

      const failure = await api.get('/tasks').catch(error => error);

      expect(failure).toBeInstanceOf(AuthRequiredError);
      expect(fetchMock).not.toHaveBeenCalled();
      expect(failure.message).not.toContain(legacyAccess);
      expect(config.credentialsPath).not.toContain('.taskhub');
      expect(getCredentialStorePath({ HOME: home }, 'linux')).toBe(join(home, '.config', 'taskhub', 'credentials.json'));
    } finally {
      if (previousHome === undefined) delete process.env.HOME;
      else process.env.HOME = previousHome;
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('does not use legacy tokens when an env token is present', async () => {
    const home = tempDir();
    try {
      writeLegacyFile(home);
      const config = loadConfig({
        TASKHUB_API_URL: 'http://localhost:3001/api',
        TASKHUB_API_TOKEN: envToken,
        HOME: home,
      });
      const fetchMock = vi.fn().mockResolvedValue(json({ success: true, data: {} }));
      vi.stubGlobal('fetch', fetchMock);

      await new ApiClient(config, new AuthManager(config), () => ({ projectId: null })).get('/auth/me');

      expect(JSON.stringify(fetchMock.mock.calls)).not.toContain(legacyAccess);
      expect(JSON.stringify(fetchMock.mock.calls)).not.toContain(legacyRefresh);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('never calls an auth refresh/login endpoint after a 401', async () => {
    const config = loadConfig({ TASKHUB_API_URL: 'http://localhost:3001/api', TASKHUB_API_TOKEN: envToken });
    const fetchMock = vi.fn().mockResolvedValue(json({
      success: false,
      error: { code: 'API_KEY_INVALID', message: 'expired' },
    }, 401));
    vi.stubGlobal('fetch', fetchMock);
    const api = new ApiClient(config, new AuthManager(config), () => ({ projectId: null }));

    await expect(api.get('/tasks')).rejects.toBeDefined();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const urls = fetchMock.mock.calls.map(call => String(call[0]));
    expect(urls.every(url => !/refresh|login/i.test(url))).toBe(true);
  });
});

describe('secret leakage', () => {
  it('keeps the token out of console output, tool errors, and network-failure messages', async () => {
    const spies = (['log', 'error', 'warn', 'info', 'debug'] as const)
      .map(level => vi.spyOn(console, level).mockImplementation(() => undefined));
    const config = loadConfig({ TASKHUB_API_URL: 'http://localhost:3001/api', TASKHUB_API_TOKEN: envToken });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error(`connect failed Authorization: Bearer ${envToken}`)));
    const api = new ApiClient(config, new AuthManager(config), () => ({ projectId: null }));

    const failure = await api.get('/tasks').catch(error => error);
    const rendered = errorResult(failure).content[0].text;

    expect(rendered).not.toContain(envToken);
    expect(rendered).not.toMatch(/bearer/i);
    expect(JSON.stringify(spies.map(spy => spy.mock.calls))).not.toContain(envToken);
    spies.forEach(spy => spy.mockRestore());
  });

  it('renders AuthRequiredError without a secret and with actionable setup guidance', () => {
    const text = errorResult(new AuthRequiredError(projectId)).content[0].text;
    expect(text).toMatch(/credentials add|TASKHUB_API_TOKEN/);
    expect(text).not.toMatch(/thk_|bearer|password/i);
  });

  it('taskhub_whoami output and failures never contain the token or Authorization', async () => {
    const config = loadConfig({ TASKHUB_API_URL: 'http://localhost:3001/api', TASKHUB_API_TOKEN: envToken });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(json({ success: true, data: { user: { id: 'u', firstName: 'A', lastName: 'B', email: 'a@b.test', roles: ['user'], isActive: true }, authType: 'api-key', key: { id: 'k', projectId: 'p', scopes: ['tasks:read'] } } }))
      .mockResolvedValueOnce(json({ success: false, error: { code: 'API_KEY_INVALID', message: `Bearer ${envToken}` } }, 401));
    vi.stubGlobal('fetch', fetchMock);
    const api = new ApiClient(config, new AuthManager(config), () => ({ projectId: null }));
    const handlers: Array<(input: Record<string, never>) => Promise<{ content: { text: string }[] }>> = [];
    const server = { tool: (...args: unknown[]) => handlers.push(args.at(-1) as never) };
    registerAuthTools(server as never, api, {} as never);

    const ok = await handlers[0]({});
    const denied = await handlers[0]({});

    for (const result of [ok, denied]) {
      expect(result.content[0].text).not.toContain(envToken);
      expect(result.content[0].text).not.toMatch(/authorization|bearer/i);
    }
    expect(denied.content[0].text).toContain('API key is invalid');
  });
});

describe('tool to scope mapping', () => {
  const approvedCatalog = new Set([
    'tasks:read', 'tasks:write', 'comments:read', 'comments:write', 'notifications:read',
    'notifications:write', 'activity:read', 'search:read', 'projects:read', 'projects:write',
    'project-members:read', 'project-members:write', 'project-modules:read', 'project-modules:write',
    'task-statuses:read', 'task-statuses:write', 'organizations:read', 'invitations:read', 'invitations:write',
    'requirements:read', 'requirements:write',
  ]);

  function mapToolScopes(): Record<string, string[]> {
    const directory = new URL('../src/tools/', import.meta.url);
    const mapping: Record<string, string[]> = {};
    for (const file of readdirSync(directory).filter(name => name.endsWith('.ts'))) {
      const parts = readFileSync(new URL(file, directory), 'utf8').split(/server\.tool\(\s*'([a-z_]+)'/);
      for (let index = 1; index < parts.length; index += 2) {
        mapping[parts[index]] = [...parts[index + 1].matchAll(/checkScope\('([^']+)'\)/g)].map(match => match[1]);
      }
    }
    return mapping;
  }

  it('maps representative tools to their read/write scopes', () => {
    const mapping = mapToolScopes();
    expect(mapping).toMatchObject({
      taskhub_tasks_list: ['tasks:read'],
      taskhub_task_get: ['tasks:read'],
      taskhub_task_create: ['tasks:write'],
      taskhub_task_update: ['tasks:write'],
      taskhub_task_complete: ['tasks:write'],
      taskhub_task_delete: ['tasks:write'],
      taskhub_comments: ['comments:read'],
      taskhub_comment_add: ['comments:write'],
      taskhub_notifications: ['notifications:read'],
      taskhub_notification_read: ['notifications:write'],
      taskhub_daily_summary: ['activity:read'],
      taskhub_search: ['search:read'],
      taskhub_project_info: ['projects:read'],
      taskhub_project_members: ['projects:read'],
      taskhub_whoami: [],
      taskhub_requirements_list: ['requirements:read'],
      taskhub_requirements_summary: ['requirements:read'],
      taskhub_requirement_get: ['requirements:read'],
      taskhub_task_requirements: ['requirements:read'],
      taskhub_requirement_create: ['requirements:write'],
      taskhub_requirement_update: ['requirements:write'],
      taskhub_requirement_link_tasks: ['requirements:write'],
      taskhub_requirement_unlink_task: ['requirements:write'],
      taskhub_requirements_import: ['requirements:write'],
    });
  });

  it('only requires scopes from the approved catalog', () => {
    const unknown = Object.entries(mapToolScopes())
      .flatMap(([tool, required]) => required.filter(scope => !approvedCatalog.has(scope)).map(scope => `${tool}:${scope}`));
    expect(unknown).toEqual([]);
  });

  it('does not offer organization creation (admin-only, done from the Admin dashboard)', () => {
    expect(Object.keys(mapToolScopes())).not.toContain('taskhub_org_create');
  });
});
