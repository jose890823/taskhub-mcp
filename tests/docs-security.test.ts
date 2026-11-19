import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  extractJsonBlocks,
  fileExists,
  isPlaceholder,
  listPublishedDocs,
  scanPublishedFile,
  scanText,
  stripJsonComments,
  validateJsonBlocks,
} from './helpers/doc-scan.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// Fixtures are assembled at runtime so this test file never contains a real-looking key.
const realKey = `thk_${'a1b2c3d4'.repeat(8)}_${'0f9e8d7c'.repeat(8)}`;
const fakeJwt = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxMjM0NTY3ODkwIn0', 'abcDEF123_-sig'].join('.');

describe('doc scanner (detector unit tests)', () => {
  it.each([
    ['api key', `TASKHUB_API_TOKEN=${realKey}`, 'api-key'],
    ['jwt', `token: ${fakeJwt}`, 'jwt'],
    ['bearer', 'Authorization: Bearer abcdef0123456789ABCDEF0123456789', 'bearer-token'],
    ['assignment', 'MY_SECRET="s3cr3tValue1234567890abcd"', 'secret-assignment'],
    ['json password', '{ "password": "hunter2hunter2" }', 'secret-assignment'],
    ['private key', '-----BEGIN RSA PRIVATE KEY-----', 'private-key'],
    ['linux path', 'args: ["/home/alice/proj/dist/index.js"]', 'absolute-path'],
    ['mac path', '/Users/bob/dev/x', 'absolute-path'],
    ['windows path', 'C:\\Users\\carol\\x', 'absolute-path'],
  ])('detects %s', (_name, text, rule) => {
    expect(scanText(text).map((f) => f.rule)).toContain(rule);
  });

  it.each([
    'TASKHUB_API_TOKEN=${TASKHUB_API_TOKEN}',
    '"TASKHUB_API_TOKEN": "{env:TASKHUB_API_TOKEN}"',
    'TASKHUB_API_TOKEN=<project-bound-api-key>',
    'TASKHUB_API_TOKEN=<your-api-key>',
    'TASKHUB_API_TOKEN=thk_xxxxxxxxxxxxxxxxxxxxxxxx',
    'TASKHUB_API_TOKEN=tk_xxxxxxxxxxxxxxxxxxxxxxxx',
    'key: thk_...',
    'Authorization: Bearer <token>',
    'args: ["/absolute/path/to/taskhub-mcp/dist/index.js"]',
    'path: /home/user/project and /Users/you/project',
    'No password, JWT, or refresh-token migration.',
    'Set TASKHUB_API_TOKEN outside source control.',
  ])('does not flag placeholder/prose: %s', (text) => {
    expect(scanText(text)).toEqual([]);
  });

  it('never echoes the full secret in findings', () => {
    const [finding] = scanText(realKey);
    expect(JSON.stringify(finding)).not.toContain(realKey);
  });

  it('can skip path checks (local .mcp.json mode)', () => {
    expect(scanText('"command": "/home/alice/run.sh"', { checkPaths: false })).toEqual([]);
  });

  it('isPlaceholder honors the explicit allowlist', () => {
    expect(isPlaceholder('${X}')).toBe(true);
    expect(isPlaceholder('{env:X}')).toBe(true);
    expect(isPlaceholder(realKey)).toBe(false);
  });

  it('extracts and validates JSON/JSONC blocks', () => {
    const md = ['```json', '{"a": 1}', '```', '', '```jsonc', '{ // c', '  "u": "https://x.y/z" /* b */ }', '```'].join('\n');
    expect(extractJsonBlocks(md)).toHaveLength(2);
    expect(validateJsonBlocks(md)).toEqual([]);
    expect(stripJsonComments('{"u":"a//b"}')).toBe('{"u":"a//b"}');
    const bad = ['```json', '{"a": 1,}', '```'].join('\n');
    expect(validateJsonBlocks(bad).map((f) => f.rule)).toEqual(['invalid-json']);
  });
});

describe('published docs are free of secrets and absolute paths', () => {
  const docs = listPublishedDocs(root);

  it('finds the published docs', () => {
    const names = docs.map((f) => f.slice(root.length + 1));
    expect(names).toEqual(expect.arrayContaining(['README.md', 'SECURITY.md', '.env.example']));
  });

  it.each(docs.map((f) => [f.slice(root.length + 1), f]))('%s', (_name, file) => {
    expect(scanPublishedFile(file, root)).toEqual([]);
  });
});

describe('local monorepo .mcp.json (unpublished, secrets only)', () => {
  const mcpJson = join(root, '..', '.mcp.json');
  it.skipIf(!fileExists(mcpJson))('contains no secret-looking values', () => {
    expect(scanText(readFileSync(mcpJson, 'utf8'), { checkPaths: false })).toEqual([]);
  });
});
