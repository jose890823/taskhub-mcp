import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ApiClient } from '../api-client.js';
import type { ScopeChecker } from '../scopes.js';
import type { WhoAmI } from '../types.js';
import { getRequestContext } from '../context.js';
import { textResult, errorResult } from './helpers.js';

export function registerAuthTools(
  server: McpServer,
  api: ApiClient,
  _scopes: ScopeChecker,
) {
  // ─── taskhub_whoami ─────────────────────────────────────────────
  server.tool(
    'taskhub_whoami',
    'Show current user info, available scopes, and linked project context.',
    {},
    async () => {
      try {
        const whoami = await api.get<WhoAmI>('/auth/whoami');
        const { user, key } = whoami;
        const context = getRequestContext();
        const role = user.roles?.join(', ') || 'unknown';

        const lines: string[] = [
          `User: ${user.firstName} ${user.lastName}`,
          `Email: ${user.email}`,
          `Role: ${role}`,
          `Active: ${user.isActive}`,
          `Auth type: ${whoami.authType}`,
          ``,
          ...(key
            ? [
                `Key ID: ${key.id}`,
                `Key project: ${key.projectId}`,
                `Scopes (${key.scopes.length}): ${key.scopes.join(', ')}`,
              ]
            : [`Scopes: not applicable (not an API key identity; the server enforces access)`]),
        ];

        if (context.projectId) {
          lines.push(
            ``,
            `Linked Project: ${context.projectName || context.projectId} [${context.systemCode || 'unknown'}]`,
            ...(context.projectSlug ? [`  Slug: ${context.projectSlug}`] : []),
            context.organizationName
              ? `  Organization: ${context.organizationName}`
              : `  Type: Personal project`,
          );
        } else {
          lines.push(``, `No project linked to current directory.`);
        }

        return textResult(lines.join('\n'));
      } catch (e) {
        return errorResult(e);
      }
    },
  );
}
