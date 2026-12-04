import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ApiClient } from '../api-client.js';
import type { ScopeChecker } from '../scopes.js';
import type { Comment } from '../types.js';
import { getRequestContext, readContext, withProjectContext } from '../context.js';
import { textResult, errorResult, formatComment } from './helpers.js';
import { markdownToHtml } from '../markdown.js';

function projectRequest() {
  const linked = readContext();
  const context = getRequestContext();
  if (!linked || !context.projectId) throw new Error('A linked project context is required.');
  if (linked.subProjects && new Set(linked.subProjects.map((sub) => sub.path)).size !== linked.subProjects.length) {
    throw new Error('Ambiguous linked project context.');
  }
  return withProjectContext({}, context);
}

function scopedPath(path: string, params: Record<string, string | undefined>): string {
  return `${path}?projectId=${encodeURIComponent(params.projectId!)}`;
}

export function registerCommentTools(
  server: McpServer,
  api: ApiClient,
  scopes: ScopeChecker,
) {
  // ─── taskhub_comments ───────────────────────────────────────────
  server.tool(
    'taskhub_comments',
    'List comments on a task.',
    {
      taskId: z.string().describe('Task UUID'),
    },
    async ({ taskId }) => {
      try {
        await scopes.checkScope('comments:read');
        const params = projectRequest();
        const comments = await api.get<Comment[]>(`/comments/task/${taskId}`, params);
        const arr = Array.isArray(comments) ? comments : [];
        if (!arr.length) return textResult('No comments on this task.');
        return textResult(arr.map(formatComment).join('\n\n'));
      } catch (e) {
        return errorResult(e);
      }
    },
  );

  // ─── taskhub_comment_add ────────────────────────────────────────
  server.tool(
    'taskhub_comment_add',
    'Add a comment to a task.',
    {
      taskId: z.string().describe('Task UUID'),
      content: z.string().describe('Comment text, in Markdown (**bold**, "- " bullets, `code`); stored as formatted text.'),
    },
    async ({ taskId, content }) => {
      try {
        await scopes.checkScope('comments:write');
        const params = projectRequest();
        const comment = await api.post<Comment>(scopedPath('/comments', params), {
          taskId,
          content: markdownToHtml(content),
        });
        return textResult(`Comment added:\n${formatComment(comment)}`);
      } catch (e) {
        return errorResult(e);
      }
    },
  );
}
