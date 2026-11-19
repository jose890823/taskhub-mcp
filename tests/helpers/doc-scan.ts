/**
 * Documentation/example scanner (task 5.1).
 *
 * Detects secret-looking values and absolute user paths in published docs and
 * example configs, and validates JSON/JSONC code blocks embedded in Markdown.
 * Findings never echo the full matched value (redacted preview only).
 * This file is intentionally duplicated in taskhub-mcp and taskboard-plugin
 * because the repositories are independent.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

export interface Finding {
  rule: string;
  line: number;
  preview: string;
}

export interface ScanOptions {
  /** Check absolute user paths (published docs: true; local .mcp.json: false). */
  checkPaths?: boolean;
}

/** Placeholder users that may appear in documented absolute paths. */
export const PATH_USER_ALLOWLIST = ['user', 'username', 'you', 'youruser', 'your-user', 'name', 'me'];

/** A value is a placeholder when ANY of these match. Explicit allowlist. */
export const PLACEHOLDER_PATTERNS: RegExp[] = [
  /^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/, // ${TASKHUB_API_TOKEN}
  /^\$[A-Za-z_][A-Za-z0-9_]*$/, // $TASKHUB_API_TOKEN
  /^\{env:[A-Za-z_][A-Za-z0-9_]*\}$/, // {env:TASKHUB_API_TOKEN}
  /^<[^<>\s][^<>]*>$/, // <your-api-key>
  /x{3,}/i, // tk_xxxxxxxx
  /\.{3}|\u2026/, // thk_...
  /\*{3,}/, // ********
  /example|placeholder|your[-_]|changeme|redacted|dummy|fake|sample/i,
  /^(.)\1+$/, // aaaaaaaa
];

export function isPlaceholder(value: string): boolean {
  const v = value.trim().replace(/^["'`]+|["'`,;]+$/g, '');
  return PLACEHOLDER_PATTERNS.some((p) => p.test(v));
}

function redact(value: string): string {
  return value.length <= 8 ? '***' : `${value.slice(0, 4)}***(${value.length} chars)`;
}

const API_KEY_RE = /\bthk_[A-Za-z0-9]{16,}(?:_[A-Za-z0-9]{16,})?/g; // real: thk_<64 hex>_<64 hex>
const JWT_RE = /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g;
const BEARER_RE = /\bBearer\s+([A-Za-z0-9._~+/=-]{20,})/g;
const ASSIGN_RE =
  /([A-Za-z0-9_]*(?:TOKEN|KEY|SECRET|PASSWORD)[A-Za-z0-9_]*)["']?\s*[:=]\s*["']?([^\s"',}\]]+)/gi;
const PRIVATE_KEY_RE = /-----BEGIN [A-Z ]*PRIVATE KEY-----/;
const UNIX_PATH_RE = /(?:^|[^A-Za-z0-9_.])\/(?:home|Users)\/([A-Za-z0-9._-]+)\//g;
const WIN_PATH_RE = /[A-Za-z]:\\{1,2}Users\\{1,2}/g;

export function scanText(text: string, opts: ScanOptions = {}): Finding[] {
  const checkPaths = opts.checkPaths ?? true;
  const findings: Finding[] = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((lineText, i) => {
    const line = i + 1;
    const add = (rule: string, value: string) => findings.push({ rule, line, preview: redact(value) });

    for (const m of lineText.matchAll(API_KEY_RE)) if (!isPlaceholder(m[0])) add('api-key', m[0]);
    for (const m of lineText.matchAll(JWT_RE)) if (!isPlaceholder(m[0])) add('jwt', m[0]);
    for (const m of lineText.matchAll(BEARER_RE)) if (!isPlaceholder(m[1])) add('bearer-token', m[1]);
    for (const m of lineText.matchAll(ASSIGN_RE)) {
      const value = m[2];
      const isPassword = /PASSWORD/i.test(m[1]);
      const minLength = isPassword ? 8 : 20;
      if (
        value.length >= minLength &&
        /[A-Za-z]/.test(value) &&
        /[0-9]/.test(value) &&
        !isPlaceholder(value)
      ) {
        add('secret-assignment', value);
      }
    }
    if (PRIVATE_KEY_RE.test(lineText)) add('private-key', lineText.trim());
    if (checkPaths) {
      for (const m of lineText.matchAll(UNIX_PATH_RE)) {
        if (!PATH_USER_ALLOWLIST.includes(m[1].toLowerCase())) add('absolute-path', m[0].trim());
      }
      for (const m of lineText.matchAll(WIN_PATH_RE)) add('absolute-path', m[0]);
    }
  });
  return findings;
}

/** Remove // and block comments from JSONC without touching string contents. */
export function stripJsonComments(src: string): string {
  let out = '';
  let inString = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    const n = src[i + 1];
    if (inString) {
      out += c;
      if (c === '\\') out += src[++i] ?? '';
      else if (c === '"') inString = false;
    } else if (c === '"') {
      inString = true;
      out += c;
    } else if (c === '/' && n === '/') {
      while (i < src.length && src[i] !== '\n') i++;
      out += '\n';
    } else if (c === '/' && n === '*') {
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) {
        if (src[i] === '\n') out += '\n';
        i++;
      }
      i++;
    } else out += c;
  }
  return out;
}

export interface JsonBlock {
  lang: string;
  startLine: number;
  body: string;
}

export function extractJsonBlocks(markdown: string): JsonBlock[] {
  const blocks: JsonBlock[] = [];
  const re = /^[ \t]*```[ \t]*(json|jsonc)\b[^\n]*\n([\s\S]*?)^[ \t]*```[ \t]*$/gim;
  for (const m of markdown.matchAll(re)) {
    const startLine = markdown.slice(0, m.index).split('\n').length;
    blocks.push({ lang: m[1].toLowerCase(), startLine, body: m[2] });
  }
  return blocks;
}

export function validateJsonBlocks(markdown: string): Finding[] {
  const findings: Finding[] = [];
  for (const block of extractJsonBlocks(markdown)) {
    try {
      JSON.parse(stripJsonComments(block.body));
    } catch (error) {
      findings.push({
        rule: 'invalid-json',
        line: block.startLine,
        preview: error instanceof Error ? error.message.slice(0, 80) : 'parse error',
      });
    }
  }
  return findings;
}

/** Published docs/example files in a repo root (plus docs/ and examples/ dirs). */
export function listPublishedDocs(root: string): string[] {
  const files: string[] = [];
  const isDoc = (name: string) =>
    /\.md$/i.test(name) || /\.example(\.|$)/i.test(name) || /^opencode\.jsonc?$/i.test(name);
  const walk = (dir: string, depth: number) => {
    for (const entry of readdirSync(dir)) {
      if (entry === 'node_modules' || entry === 'dist' || entry === '.git') continue;
      const full = join(dir, entry);
      const st = statSync(full);
      if (st.isDirectory()) {
        if (depth === 0 && (entry === 'docs' || entry === 'examples')) walk(full, depth + 1);
        else if (depth > 0) walk(full, depth + 1);
      } else if (isDoc(entry)) files.push(full);
    }
  };
  walk(root, 0);
  return files.sort();
}

export function scanPublishedFile(file: string, root: string): Finding[] {
  const text = readFileSync(file, 'utf8');
  const findings = scanText(text);
  if (/\.md$/i.test(file)) findings.push(...validateJsonBlocks(text));
  else if (/\.jsonc?$/i.test(file)) {
    try {
      JSON.parse(stripJsonComments(text));
    } catch (error) {
      findings.push({ rule: 'invalid-json', line: 1, preview: String(error).slice(0, 80) });
    }
  }
  return findings.map((f) => ({ ...f, preview: `${relative(root, file)}: ${f.preview}` }));
}

export function fileExists(path: string): boolean {
  return existsSync(path);
}
