import { describe, expect, it, vi } from 'vitest';
import { ScopeChecker, MissingScopeError } from '../src/scopes.js';
import { errorResult } from '../src/tools/helpers.js';

describe('a missing scope is reported, not hidden', () => {
  it('names the scope and how to fix it', async () => {
    const api = { get: vi.fn().mockResolvedValue({ id: 'u', key: { scopes: ['tasks:read'] } }) };
    const checker = new ScopeChecker(api as never);
    const error = await checker.checkScope('requirements:read').catch((e) => e);
    expect(error).toBeInstanceOf(MissingScopeError);
    const text = errorResult(error).content[0].text;
    expect(text).toContain('requirements:read');
    expect(text).toContain('/api-keys');
  });
  it('other plain errors stay generic', () => {
    expect(errorResult(new Error('https://secret.host/x?token=abc')).content[0].text).not.toContain('secret');
  });
});
