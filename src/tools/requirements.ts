import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ApiClient } from '../api-client.js';
import type { ScopeChecker } from '../scopes.js';
import type {
  Requirement,
  RequirementDetail,
  RequirementImportResult,
  RequirementProgress,
  RequirementsSummary,
} from '../types.js';
import { getRequestContext, readContext, withProjectContext } from '../context.js';
import { textResult, errorResult } from './helpers.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Message shown to the agent as-is (local validation, never backend text). */
class ToolInputError extends Error {}

function linkedProject(): { projectId: string; params: Record<string, string | undefined> } {
  const linked = readContext();
  const context = getRequestContext();
  if (!linked || !context.projectId) throw new ToolInputError('A linked project context is required.');
  if (linked.subProjects && new Set(linked.subProjects.map((sub) => sub.path)).size !== linked.subProjects.length) {
    throw new ToolInputError('Ambiguous linked project context.');
  }
  return { projectId: context.projectId, params: withProjectContext({}, context) };
}

/** Every route binds API keys to the project through `?projectId=`. */
function scoped(path: string, projectId: string): string {
  return `${path}?projectId=${encodeURIComponent(projectId)}`;
}

function fail(e: unknown) {
  return errorResult(e instanceof ToolInputError ? e.message : e);
}

export function formatProgress(p: RequirementProgress): string {
  return p.hasTasks
    ? `${p.completedTasks}/${p.totalTasks} tasks (${p.percent ?? 0}%)`
    : 'no tasks';
}

function formatRequirementLine(r: Requirement): string {
  return `- ${r.code} ${r.title} [${r.status}] ${formatProgress(r.progress)}`;
}

function formatRequirementDetail(r: RequirementDetail): string {
  const lines = [
    `${r.code} ${r.title}`,
    `ID: ${r.id}`,
    `Type: ${r.type === 'functional' ? 'RF (functional)' : 'RNF (non-functional)'} | Status: ${r.status} | Priority: ${r.priority}`,
    `Progress: ${formatProgress(r.progress)}`,
  ];
  if (r.description) lines.push('', 'Description:', r.description);
  if (r.acceptanceCriteria) lines.push('', 'Acceptance criteria:', r.acceptanceCriteria);
  lines.push('', `Linked tasks (${r.tasks?.length ?? 0}):`);
  for (const t of r.tasks ?? []) {
    const status = t.status?.name ?? (t.completedAt ? 'Completed' : 'No status');
    lines.push(`- [${t.systemCode ?? t.id}] ${t.title} (${status})`);
  }
  lines.push('', `Notes: ${r.notesCount ?? 0}`);
  return lines.join('\n');
}

/** Accepts a requirement UUID or its code (RF-01, RNF-03) within the linked project. */
async function resolveRequirementId(
  api: ApiClient,
  projectId: string,
  params: Record<string, string | undefined>,
  identifier: string,
): Promise<string> {
  if (UUID.test(identifier)) return identifier;
  const list = await api.get<Requirement[]>(`/projects/${projectId}/requirements`, { ...params, search: identifier });
  const match = (Array.isArray(list) ? list : []).find((r) => r.code.toLowerCase() === identifier.toLowerCase());
  if (!match) throw new ToolInputError(`Requirement "${identifier}" not found in the linked project.`);
  return match.id;
}

/** Accepts task UUIDs or system codes (TSK-...); the backend links by UUID. */
async function resolveTaskId(api: ApiClient, params: Record<string, string | undefined>, identifier: string): Promise<string> {
  if (UUID.test(identifier)) return identifier;
  const task = await api.get<{ id: string }>(`/tasks/${encodeURIComponent(identifier)}`, params);
  return task.id;
}

const typeSchema = z.enum(['functional', 'non_functional']);
const statusSchema = z.enum(['draft', 'active', 'done', 'discarded']);
const prioritySchema = z.enum(['low', 'medium', 'high', 'urgent']);
const IMPORT_REASONS: Record<string, string> = {
  already_exists: 'already exists',
  duplicate_in_document: 'repeated in the document',
  missing_title: 'missing title',
};

export function registerRequirementTools(
  server: McpServer,
  api: ApiClient,
  scopes: ScopeChecker,
) {
  // ─── taskhub_requirements_list ──────────────────────────────────
  server.tool(
    'taskhub_requirements_list',
    'List the requirements (RF/RNF) of the linked project with their status and task progress. Progress is "no tasks" when nothing is linked.',
    {
      type: typeSchema.optional().describe('functional (RF) or non_functional (RNF)'),
      status: statusSchema.optional().describe('Requirement status'),
      search: z.string().optional().describe('Text in the code or title'),
      hasTasks: z.boolean().optional().describe('true: only with linked tasks; false: only without tasks'),
    },
    async ({ type, status, search, hasTasks }) => {
      try {
        await scopes.checkScope('requirements:read');
        const { projectId, params } = linkedProject();
        const query: Record<string, string | undefined> = { ...params, type, status, search };
        if (hasTasks !== undefined) query.hasTasks = String(hasTasks);
        for (const key of Object.keys(query)) if (query[key] === undefined) delete query[key];
        const list = await api.get<Requirement[]>(`/projects/${projectId}/requirements`, query);
        const arr = Array.isArray(list) ? list : [];
        if (!arr.length) return textResult('No requirements found.');
        return textResult(`${arr.length} requirement(s):\n${arr.map(formatRequirementLine).join('\n')}`);
      } catch (e) {
        return fail(e);
      }
    },
  );

  // ─── taskhub_requirements_summary ───────────────────────────────
  server.tool(
    'taskhub_requirements_summary',
    'Progress summary of the linked project requirements: done, by type, without tasks, and with all linked tasks completed.',
    {},
    async () => {
      try {
        await scopes.checkScope('requirements:read');
        const { projectId, params } = linkedProject();
        const s = await api.get<RequirementsSummary>(`/projects/${projectId}/requirements/summary`, params);
        const pct = s.percentDone === null ? '' : ` (${s.percentDone}%)`;
        return textResult([
          `${s.done} of ${s.total} requirements done${pct}`,
          `RF: ${s.byType.functional.done}/${s.byType.functional.total} done`,
          `RNF: ${s.byType.non_functional.done}/${s.byType.non_functional.total} done`,
          `Without tasks: ${s.withoutTasks}`,
          `All linked tasks completed: ${s.fullyProgressed}`,
          `Discarded: ${s.discarded}`,
        ].join('\n'));
      } catch (e) {
        return fail(e);
      }
    },
  );

  // ─── taskhub_requirement_get ────────────────────────────────────
  server.tool(
    'taskhub_requirement_get',
    'Get a requirement with its description, acceptance criteria, progress and linked tasks. Accepts the UUID or the code (e.g. "RF-01").',
    {
      identifier: z.string().describe('Requirement UUID or code (RF-01, RNF-02)'),
    },
    async ({ identifier }) => {
      try {
        await scopes.checkScope('requirements:read');
        const { projectId, params } = linkedProject();
        const id = await resolveRequirementId(api, projectId, params, identifier);
        const detail = await api.get<RequirementDetail>(`/requirements/${id}`, params);
        return textResult(formatRequirementDetail(detail));
      } catch (e) {
        return fail(e);
      }
    },
  );

  // ─── taskhub_requirement_create ─────────────────────────────────
  server.tool(
    'taskhub_requirement_create',
    'Create a requirement in the linked project. Without a code, the next free one is assigned (RF-NN or RNF-NN).',
    {
      type: typeSchema.describe('functional (RF) or non_functional (RNF)'),
      title: z.string().min(1).describe('Requirement title'),
      code: z.string().optional().describe('Code such as RF-11; omit to auto-assign'),
      description: z.string().optional().describe('Description'),
      acceptanceCriteria: z.string().optional().describe('Acceptance criteria'),
      priority: prioritySchema.optional().describe('Priority (default medium)'),
      status: statusSchema.optional().describe('Status (default draft)'),
    },
    async (input) => {
      try {
        await scopes.checkScope('requirements:write');
        const { projectId } = linkedProject();
        const body = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined && v !== ''));
        const r = await api.post<Requirement>(scoped(`/projects/${projectId}/requirements`, projectId), body);
        return textResult(`Requirement created: ${r.code} ${r.title} [${r.status}]\nID: ${r.id}`);
      } catch (e) {
        return fail(e);
      }
    },
  );

  // ─── taskhub_requirement_update ─────────────────────────────────
  server.tool(
    'taskhub_requirement_update',
    'Update a requirement (UUID or code). Only the given fields change; an empty description or acceptanceCriteria clears it.',
    {
      identifier: z.string().describe('Requirement UUID or code (RF-01)'),
      title: z.string().min(1).optional().describe('New title'),
      description: z.string().optional().describe('New description ("" clears it)'),
      acceptanceCriteria: z.string().optional().describe('New acceptance criteria ("" clears them)'),
      status: statusSchema.optional().describe('New status'),
      priority: prioritySchema.optional().describe('New priority'),
      type: typeSchema.optional().describe('New type'),
    },
    async ({ identifier, ...changes }) => {
      try {
        await scopes.checkScope('requirements:write');
        const body: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(changes)) {
          if (value === undefined) continue;
          body[key] = (key === 'description' || key === 'acceptanceCriteria') && value === '' ? null : value;
        }
        if (!Object.keys(body).length) throw new ToolInputError('Nothing to update: give at least one field to change.');
        const { projectId, params } = linkedProject();
        const id = await resolveRequirementId(api, projectId, params, identifier);
        const r = await api.patch<Requirement>(scoped(`/requirements/${id}`, projectId), body);
        return textResult(`Requirement updated: ${r.code} ${r.title} [${r.status}]`);
      } catch (e) {
        return fail(e);
      }
    },
  );

  // ─── taskhub_requirement_link_tasks ─────────────────────────────
  server.tool(
    'taskhub_requirement_link_tasks',
    'Link tasks of the linked project to a requirement. Any task and requirement status is allowed; only the progress changes.',
    {
      identifier: z.string().describe('Requirement UUID or code (RF-01)'),
      taskIds: z.array(z.string()).min(1).describe('Task UUIDs or system codes (TSK-...)'),
    },
    async ({ identifier, taskIds }) => {
      try {
        await scopes.checkScope('requirements:write');
        const { projectId, params } = linkedProject();
        const id = await resolveRequirementId(api, projectId, params, identifier);
        const ids: string[] = [];
        for (const task of taskIds) ids.push(await resolveTaskId(api, params, task));
        await api.post(scoped(`/requirements/${id}/tasks`, projectId), { taskIds: [...new Set(ids)] });
        const detail = await api.get<RequirementDetail>(`/requirements/${id}`, params);
        return textResult(`Linked ${ids.length} task(s) to ${detail.code}.\nProgress: ${formatProgress(detail.progress)}`);
      } catch (e) {
        return fail(e);
      }
    },
  );

  // ─── taskhub_requirement_unlink_task ────────────────────────────
  server.tool(
    'taskhub_requirement_unlink_task',
    'Unlink a task from a requirement. Only the link and the progress change.',
    {
      identifier: z.string().describe('Requirement UUID or code (RF-01)'),
      taskId: z.string().describe('Task UUID or system code (TSK-...)'),
    },
    async ({ identifier, taskId }) => {
      try {
        await scopes.checkScope('requirements:write');
        const { projectId, params } = linkedProject();
        const id = await resolveRequirementId(api, projectId, params, identifier);
        const task = await resolveTaskId(api, params, taskId);
        await api.del(scoped(`/requirements/${id}/tasks/${task}`, projectId));
        const detail = await api.get<RequirementDetail>(`/requirements/${id}`, params);
        return textResult(`Unlinked the task from ${detail.code}.\nProgress: ${formatProgress(detail.progress)}`);
      } catch (e) {
        return fail(e);
      }
    },
  );

  // ─── taskhub_requirements_import ────────────────────────────────
  server.tool(
    'taskhub_requirements_import',
    'Import requirements from Markdown lines such as "- **RF-01** Title" or "- RNF-02 Title". Existing codes are skipped, never overwritten.',
    {
      markdown: z.string().min(1).describe('Markdown document with RF-NN / RNF-NN lines'),
    },
    async ({ markdown }) => {
      try {
        await scopes.checkScope('requirements:write');
        const { projectId } = linkedProject();
        const result = await api.post<RequirementImportResult>(
          scoped(`/projects/${projectId}/requirements/import`, projectId),
          { markdown },
        );
        const lines = [`Created ${result.created.length} of ${result.totalFound} requirements found.`];
        for (const r of result.created) lines.push(`+ ${r.code} ${r.title}`);
        if (result.skipped.length) {
          lines.push('', 'Skipped:');
          for (const s of result.skipped) lines.push(`- ${s.code} (line ${s.line}): ${IMPORT_REASONS[s.reason] ?? s.reason}`);
        }
        return textResult(lines.join('\n'));
      } catch (e) {
        return fail(e);
      }
    },
  );

  // ─── taskhub_task_requirements ──────────────────────────────────
  server.tool(
    'taskhub_task_requirements',
    'List the requirements a task is linked to, with each requirement progress.',
    {
      taskId: z.string().describe('Task UUID or system code (TSK-...)'),
    },
    async ({ taskId }) => {
      try {
        await scopes.checkScope('requirements:read');
        const { params } = linkedProject();
        const id = await resolveTaskId(api, params, taskId);
        const list = await api.get<Requirement[]>(`/tasks/${id}/requirements`, params);
        const arr = Array.isArray(list) ? list : [];
        if (!arr.length) return textResult('This task is not linked to any requirement.');
        return textResult(arr.map(formatRequirementLine).join('\n'));
      } catch (e) {
        return fail(e);
      }
    },
  );
}
