import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerRequirementTools } from '../src/tools/requirements.js';
import { ApiError } from '../src/api-client.js';

const contextState = vi.hoisted(() => ({
  current: { projectId: 'project-a' } as Record<string, unknown> | null,
}));

vi.mock('../src/context.js', () => ({
  readContext: vi.fn(() => contextState.current),
  getRequestContext: vi.fn(() => contextState.current
    ? { projectId: contextState.current.projectId as string, projectName: 'Project A' }
    : { projectId: null }),
  withProjectContext: vi.fn((params: Record<string, string | undefined>, request: { projectId: string | null }) => {
    if (!request.projectId) {
      const { projectId: _projectId, ...rest } = params;
      return rest;
    }
    return { ...params, projectId: request.projectId };
  }),
}));

type Result = { content: { text: string }[]; isError?: boolean };
type Handler = (input: Record<string, unknown>) => Promise<Result>;

const UUID_R1 = '0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d';
const UUID_T1 = '1c2d3e4f-5061-4b7c-8d9e-0f1a2b3c4d5e';
const UUID_T2 = '2d3e4f50-6172-4c8d-9e0f-1a2b3c4d5e6f';

const progress = (total: number, completed: number) => ({
  totalTasks: total,
  completedTasks: completed,
  percent: total ? Math.floor((completed / total) * 100) : null,
  hasTasks: total > 0,
  isFullyCompleted: total > 0 && total === completed,
});

const req = (over: Record<string, unknown> = {}) => ({
  id: UUID_R1,
  projectId: 'project-a',
  moduleId: null,
  code: 'RF-01',
  type: 'functional',
  title: 'Iniciar sesion',
  description: null,
  acceptanceCriteria: null,
  priority: 'medium',
  status: 'active',
  position: 0,
  progress: progress(0, 0),
  ...over,
});

function setup() {
  const handlers = new Map<string, Handler>();
  const server = { tool: (name: string, ...args: unknown[]) => handlers.set(name, args.at(-1) as Handler) };
  const api = { get: vi.fn(), post: vi.fn(), patch: vi.fn(), del: vi.fn() };
  const scopes = { checkScope: vi.fn().mockResolvedValue(undefined) };
  registerRequirementTools(server as never, api as never, scopes as never);
  const call = (name: string, input: Record<string, unknown> = {}) => handlers.get(name)!(input);
  return { handlers, api, scopes, call };
}

afterEach(() => {
  contextState.current = { projectId: 'project-a' };
  vi.clearAllMocks();
});

describe('requirement tools', () => {
  it('registers the requirement tools', () => {
    expect([...setup().handlers.keys()].sort()).toEqual([
      'taskhub_requirement_create',
      'taskhub_requirement_get',
      'taskhub_requirement_link_tasks',
      'taskhub_requirement_unlink_task',
      'taskhub_requirement_update',
      'taskhub_requirements_import',
      'taskhub_requirements_list',
      'taskhub_requirements_summary',
      'taskhub_task_requirements',
    ]);
  });

  it('lists the linked project requirements with filters and progress', async () => {
    const { api, scopes, call } = setup();
    api.get.mockResolvedValueOnce([
      req({ progress: progress(3, 2) }),
      req({ id: 'r2', code: 'RNF-01', type: 'non_functional', title: 'Rendimiento', status: 'draft' }),
    ]);

    const result = await call('taskhub_requirements_list', { type: 'functional', hasTasks: true, search: 'login' });

    expect(scopes.checkScope).toHaveBeenCalledWith('requirements:read');
    expect(api.get).toHaveBeenCalledWith('/projects/project-a/requirements', {
      projectId: 'project-a', type: 'functional', hasTasks: 'true', search: 'login',
    });
    const text = result.content[0].text;
    expect(text).toContain('RF-01 Iniciar sesion [active] 2/3 tasks (66%)');
    expect(text).toContain('RNF-01 Rendimiento [draft] no tasks');
  });

  it('says so when no requirement matches', async () => {
    const { api, call } = setup();
    api.get.mockResolvedValueOnce([]);
    expect((await call('taskhub_requirements_list')).content[0].text).toBe('No requirements found.');
  });

  it('fails closed without a linked project', async () => {
    contextState.current = null;
    const { api, call } = setup();
    const result = await call('taskhub_requirements_list');
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('A linked project context is required.');
    expect(api.get).not.toHaveBeenCalled();
  });

  it('reports the project progress summary', async () => {
    const { api, call } = setup();
    api.get.mockResolvedValueOnce({
      projectId: 'project-a', total: 4, done: 1, percentDone: 25, discarded: 1,
      byStatus: { draft: 1, active: 2, done: 1, discarded: 1 },
      byType: { functional: { total: 3, done: 1 }, non_functional: { total: 1, done: 0 } },
      withoutTasks: 2, fullyProgressed: 1,
    });

    const text = (await call('taskhub_requirements_summary')).content[0].text;

    expect(api.get).toHaveBeenCalledWith('/projects/project-a/requirements/summary', { projectId: 'project-a' });
    expect(text).toContain('1 of 4 requirements done (25%)');
    expect(text).toContain('RF: 1/3 done');
    expect(text).toContain('RNF: 0/1 done');
    expect(text).toContain('Without tasks: 2');
    expect(text).toContain('All linked tasks completed: 1');
    expect(text).toContain('Discarded: 1');
  });

  it('gets a requirement by UUID with its linked tasks', async () => {
    const { api, call } = setup();
    api.get.mockResolvedValueOnce({
      ...req({ progress: progress(2, 1), acceptanceCriteria: '- valida email' }),
      notesCount: 3,
      tasks: [
        { id: UUID_T1, systemCode: 'TSK-1', title: 'API login', completedAt: '2026-12-01', status: { name: 'Completado', isCompleted: true } },
        { id: UUID_T2, systemCode: 'TSK-2', title: 'Pantalla login', completedAt: null, status: { name: 'Por hacer', isCompleted: false } },
      ],
    });

    const text = (await call('taskhub_requirement_get', { identifier: UUID_R1 })).content[0].text;

    expect(api.get).toHaveBeenCalledWith(`/requirements/${UUID_R1}`, { projectId: 'project-a' });
    expect(text).toContain('RF-01 Iniciar sesion');
    expect(text).toContain('Progress: 1/2 tasks (50%)');
    expect(text).toContain('- valida email');
    expect(text).toContain('[TSK-1] API login (Completado)');
    expect(text).toContain('[TSK-2] Pantalla login (Por hacer)');
    expect(text).toContain('Notes: 3');
  });

  it('resolves a requirement code within the linked project, case-insensitively', async () => {
    const { api, call } = setup();
    api.get
      .mockResolvedValueOnce([req({ id: 'other', code: 'RF-011' }), req()])
      .mockResolvedValueOnce({ ...req(), tasks: [], notesCount: 0 });

    await call('taskhub_requirement_get', { identifier: 'rf-01' });

    expect(api.get).toHaveBeenNthCalledWith(1, '/projects/project-a/requirements', { projectId: 'project-a', search: 'rf-01' });
    expect(api.get).toHaveBeenNthCalledWith(2, `/requirements/${UUID_R1}`, { projectId: 'project-a' });
  });

  it('reports an unknown requirement code', async () => {
    const { api, call } = setup();
    api.get.mockResolvedValueOnce([req({ code: 'RF-011' })]);
    const result = await call('taskhub_requirement_get', { identifier: 'RF-01' });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('Requirement "RF-01" not found in the linked project.');
  });

  it('creates a requirement sending only the given fields', async () => {
    const { api, scopes, call } = setup();
    api.post.mockResolvedValueOnce(req({ code: 'RF-02', title: 'Recuperar clave' }));

    const text = (await call('taskhub_requirement_create', { type: 'functional', title: 'Recuperar clave', priority: 'high' })).content[0].text;

    expect(scopes.checkScope).toHaveBeenCalledWith('requirements:write');
    expect(api.post).toHaveBeenCalledWith('/projects/project-a/requirements?projectId=project-a', {
      type: 'functional', title: 'Recuperar clave', priority: 'high',
    });
    expect(text).toContain('Requirement created: RF-02 Recuperar clave');
  });

  it('updates a requirement found by code', async () => {
    const { api, call } = setup();
    api.get.mockResolvedValueOnce([req()]);
    api.patch.mockResolvedValueOnce(req({ status: 'done' }));

    const text = (await call('taskhub_requirement_update', { identifier: 'RF-01', status: 'done', description: '' })).content[0].text;

    expect(api.patch).toHaveBeenCalledWith(`/requirements/${UUID_R1}?projectId=project-a`, { status: 'done', description: null });
    expect(text).toContain('Requirement updated: RF-01 Iniciar sesion [done]');
  });

  it('refuses an update without changes', async () => {
    const { api, call } = setup();
    const result = await call('taskhub_requirement_update', { identifier: UUID_R1 });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('Nothing to update');
    expect(api.patch).not.toHaveBeenCalled();
  });

  it('links tasks by UUID or system code and shows the new progress', async () => {
    const { api, call } = setup();
    api.get
      .mockResolvedValueOnce({ id: UUID_T2, systemCode: 'TSK-2' })
      .mockResolvedValueOnce({ ...req({ progress: progress(2, 1) }), tasks: [], notesCount: 0 });
    api.post.mockResolvedValueOnce({ linked: 2 });

    const text = (await call('taskhub_requirement_link_tasks', { identifier: UUID_R1, taskIds: [UUID_T1, 'TSK-2'] })).content[0].text;

    expect(api.get).toHaveBeenNthCalledWith(1, '/tasks/TSK-2', { projectId: 'project-a' });
    expect(api.post).toHaveBeenCalledWith(`/requirements/${UUID_R1}/tasks?projectId=project-a`, { taskIds: [UUID_T1, UUID_T2] });
    expect(text).toContain('Linked 2 task(s) to RF-01');
    expect(text).toContain('Progress: 1/2 tasks (50%)');
  });

  it('unlinks a task from a requirement', async () => {
    const { api, call } = setup();
    api.del.mockResolvedValueOnce(undefined);
    api.get.mockResolvedValueOnce({ ...req(), tasks: [], notesCount: 0 });

    const text = (await call('taskhub_requirement_unlink_task', { identifier: UUID_R1, taskId: UUID_T1 })).content[0].text;

    expect(api.del).toHaveBeenCalledWith(`/requirements/${UUID_R1}/tasks/${UUID_T1}?projectId=project-a`);
    expect(text).toContain('Unlinked the task from RF-01');
    expect(text).toContain('Progress: no tasks');
  });

  it('imports requirements from markdown and reports what was skipped', async () => {
    const { api, call } = setup();
    api.post.mockResolvedValueOnce({
      totalFound: 3,
      created: [{ id: 'n1', code: 'RF-03', type: 'functional', title: 'Exportar' }],
      skipped: [
        { code: 'RF-01', line: 2, reason: 'already_exists' },
        { code: 'RF-04', line: 5, reason: 'missing_title' },
      ],
    });

    const text = (await call('taskhub_requirements_import', { markdown: '- RF-03 Exportar' })).content[0].text;

    expect(api.post).toHaveBeenCalledWith('/projects/project-a/requirements/import?projectId=project-a', { markdown: '- RF-03 Exportar' });
    expect(text).toContain('Created 1 of 3 requirements found');
    expect(text).toContain('RF-03 Exportar');
    expect(text).toContain('RF-01 (line 2): already exists');
    expect(text).toContain('RF-04 (line 5): missing title');
  });

  it('lists the requirements of a task given by system code, resolving it to the UUID the route needs', async () => {
    const { api, call } = setup();
    api.get
      .mockResolvedValueOnce({ id: UUID_T1, systemCode: 'TSK-1' })
      .mockResolvedValueOnce([req({ progress: progress(1, 1) })]);

    const text = (await call('taskhub_task_requirements', { taskId: 'TSK-1' })).content[0].text;

    expect(api.get).toHaveBeenNthCalledWith(1, '/tasks/TSK-1', { projectId: 'project-a' });
    expect(api.get).toHaveBeenNthCalledWith(2, `/tasks/${UUID_T1}/requirements`, { projectId: 'project-a' });
    expect(text).toContain('RF-01 Iniciar sesion [active] 1/1 tasks (100%)');
  });

  it('returns backend failures as safe tool errors without leaking details', async () => {
    const { api, call } = setup();
    api.post.mockRejectedValueOnce(new ApiError(403, 'FORBIDDEN', 'internal detail https://x'));
    const result = await call('taskhub_requirement_create', { type: 'functional', title: 'X' });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toBe('Error: TaskHub request failed. Check your configuration and try again.');
  });
});
