import type { ApiClient } from './api-client.js';
import type { WhoAmI } from './types.js';

/**
 * Advisory client-side scope preflight. The authoritative source is the
 * authenticated API key itself, read from `GET /auth/whoami` (`key.scopes`).
 * The server still enforces scopes on every route.
 */
/** The API key lacks a scope a tool needs. Its message is safe to show: it names only the scope. */
export class MissingScopeError extends Error {
  constructor(readonly scope: string) {
    super(`The API key does not include the required scope: ${scope}. Create or replace the key with that scope in Admin /api-keys.`);
    this.name = 'MissingScopeError';
  }
}

export class ScopeChecker {
  private readonly cache = new Map<string, { whoami: WhoAmI; cachedAt: number }>();
  private readonly TTL = 5 * 60 * 1000; // 5 minutes; advisory only

  constructor(private api: ApiClient) {}

  async checkScope(scope: string): Promise<void> {
    const scopes = await this.fetchScopes();
    // null => the identity is not an API key (e.g. JWT). Do not block locally;
    // the server is authoritative for that identity.
    if (scopes === null) return;
    if (!scopes.includes(scope)) {
      throw new MissingScopeError(scope);
    }
  }

  /** Returns the key's scopes, or null when the identity is not an API key. */
  async fetchScopes(): Promise<string[] | null> {
    const whoami = await this.fetchWhoAmI();
    return whoami.key ? [...whoami.key.scopes] : null;
  }

  async fetchWhoAmI(): Promise<WhoAmI> {
    const now = Date.now();
    const apiWithIdentity = this.api as ApiClient & {
      getCredentialContextKey?: () => string;
    };
    const cacheKey = apiWithIdentity.getCredentialContextKey?.() || 'default';
    const cached = this.cache.get(cacheKey);
    if (cached && now - cached.cachedAt < this.TTL) return cached.whoami;

    const whoami = await this.api.get<WhoAmI>('/auth/whoami');
    this.cache.set(cacheKey, { whoami, cachedAt: now });
    return whoami;
  }

  invalidateCache(): void {
    this.cache.clear();
  }
}
