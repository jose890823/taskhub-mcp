import { describe, expect, it, vi } from 'vitest';
import { htmlToPlain, markdownToHtml } from '../src/markdown.js';
import { registerTaskTools } from '../src/tools/tasks.js';
import { registerCommentTools } from '../src/tools/comments.js';

vi.mock('../src/context.js', () => ({
  readContext: vi.fn(() => ({ projectId: 'p1', projectName: 'Project A' })),
  getRequestContext: vi.fn(() => ({ projectId: 'p1', projectName: 'Project A' })),
  withProjectContext: vi.fn((params: Record<string, string | undefined>) => ({ ...params, projectId: 'p1' })),
}));

describe('markdownToHtml', () => {
  it('turns paragraphs, headings, lists, emphasis, code and links into HTML', () => {
    const md = [
      '## Objetivo',
      'Mostrar el **progreso** de cada _requisito_.',
      'Segunda línea del párrafo.',
      '',
      '- Lee `percent` del endpoint',
      '- Ver [la maqueta](https://example.com/d)',
      '',
      '1. Paso uno',
      '2. Paso dos',
      '',
      '- [ ] pendiente',
      '- [x] hecho',
    ].join('\n');
    expect(markdownToHtml(md)).toBe(
      '<h2>Objetivo</h2>'
      + '<p>Mostrar el <strong>progreso</strong> de cada <em>requisito</em>.<br>Segunda línea del párrafo.</p>'
      + '<ul><li>Lee <code>percent</code> del endpoint</li><li>Ver <a href="https://example.com/d">la maqueta</a></li></ul>'
      + '<ol><li>Paso uno</li><li>Paso dos</li></ol>'
      + '<ul><li>☐ pendiente</li><li>☑ hecho</li></ul>',
    );
  });

  it('escapes raw markup and refuses unsafe links', () => {
    expect(markdownToHtml('a <script>x</script> & b')).toBe('<p>a &lt;script&gt;x&lt;/script&gt; &amp; b</p>');
    expect(markdownToHtml('[x](javascript:alert(1))')).toBe('<p>[x](javascript:alert(1))</p>');
    expect(markdownToHtml('`<b>` **a_b**')).toBe('<p><code>&lt;b&gt;</code> <strong>a_b</strong></p>');
  });

  it('keeps fenced code blocks verbatim', () => {
    expect(markdownToHtml('```\nconst a = 1 * 2;\n```')).toBe('<pre><code>const a = 1 * 2;</code></pre>');
  });

  it('leaves text that is already HTML untouched, and empty text empty', () => {
    expect(markdownToHtml('<p>Ya <strong>es</strong> HTML</p>')).toBe('<p>Ya <strong>es</strong> HTML</p>');
    expect(markdownToHtml('   ')).toBe('');
  });
});

describe('htmlToPlain', () => {
  it('reads HTML as short plain text for tool output', () => {
    expect(htmlToPlain('<h2>Objetivo</h2><ul><li>Uno</li><li>Dos &amp; tres</li></ul>')).toBe('Objetivo\n- Uno\n- Dos & tres');
  });
});

type Result = { content: { text: string }[]; isError?: boolean };
function setup() {
  const handlers = new Map<string, (input: Record<string, unknown>) => Promise<Result>>();
  const server = { tool: (name: string, ...args: unknown[]) => handlers.set(name, args.at(-1) as never) };
  const api = { get: vi.fn(), post: vi.fn(), patch: vi.fn(), del: vi.fn() };
  const scopes = { checkScope: vi.fn().mockResolvedValue(undefined) };
  registerTaskTools(server as never, api as never, scopes as never);
  registerCommentTools(server as never, api as never, scopes as never);
  return { api, call: (name: string, input: Record<string, unknown>) => handlers.get(name)!(input) };
}

const full = { id: 't1', systemCode: 'TSK-1', title: 'Real title', type: 'project', priority: 'high', status: { name: 'En progreso' }, description: '<p><strong>Hola</strong></p>' };

describe('task tools send Markdown as HTML and report the saved task', () => {
  it('create converts the description and shows the stored task', async () => {
    const { api, call } = setup();
    api.post.mockResolvedValue({ id: 't1', systemCode: 'TSK-1' });
    api.get.mockImplementation(async (path: string) => (path.startsWith('/tasks/t1') ? full : []));
    const res = await call('taskhub_task_create', { title: 'x', description: '**Hola**', type: 'project', priority: 'high' });
    expect(api.post.mock.calls[0][1].description).toBe('<p><strong>Hola</strong></p>');
    expect(res.content[0].text).toContain('[TSK-1] Real title');
    expect(res.content[0].text).toContain('Status: En progreso');
    expect(res.content[0].text).toContain('Description: Hola');
  });

  it('update converts the description and never prints undefined', async () => {
    const { api, call } = setup();
    api.patch.mockResolvedValue({ id: 't1' });
    api.get.mockResolvedValue(full);
    const res = await call('taskhub_task_update', { taskId: 'TSK-1', description: '- uno' });
    expect(api.patch.mock.calls[0][1]).toEqual({ description: '<ul><li>uno</li></ul>' });
    expect(res.content[0].text).not.toContain('undefined');
    expect(res.content[0].text).toContain('Priority: high');
  });

  it('update without a description sends no description', async () => {
    const { api, call } = setup();
    api.patch.mockResolvedValue({ id: 't1' });
    api.get.mockResolvedValue(full);
    await call('taskhub_task_update', { taskId: 'TSK-1', priority: 'low' });
    expect(api.patch.mock.calls[0][1]).toEqual({ priority: 'low' });
  });

  it('subtask and comment convert their text', async () => {
    const { api, call } = setup();
    api.post.mockResolvedValue({ id: 's1', systemCode: 'TSK-2', title: 'Sub', type: 'project', priority: 'medium', content: '<p>x</p>', author: { firstName: 'A', lastName: 'B' }, createdAt: '2026-12-04' });
    api.get.mockResolvedValue({ ...full, id: 's1' });
    await call('taskhub_subtask_create', { parentTaskId: 'TSK-1', title: 'Sub', description: '_nota_', priority: 'medium' });
    expect(api.post.mock.calls[0][1].description).toBe('<p><em>nota</em></p>');
    await call('taskhub_comment_add', { taskId: 't1', content: 'Listo: `ok`' });
    expect(api.post.mock.calls[1][1].content).toBe('<p>Listo: <code>ok</code></p>');
  });
});

describe('the stored task names its status', () => {
  it('looks the status up by id when the task comes without it', async () => {
    const { api, call } = setup();
    api.patch.mockResolvedValue({ id: 't1' });
    api.get.mockImplementation(async (path: string) => (path.startsWith('/projects/p1/statuses')
      ? [{ id: 's9', name: 'En revision' }]
      : { ...full, status: undefined, statusId: 's9', projectId: 'p1' }));
    const res = await call('taskhub_task_update', { taskId: 'TSK-1', statusId: 's9' });
    expect(res.content[0].text).toContain('Status: En revision');
  });
});

describe('links keep their URL intact', () => {
  it('does not read _ or * inside a URL as emphasis', () => {
    expect(markdownToHtml('[doc](https://x.com/a_b_c/d*e*f) y https://y.com/x_y_z'))
      .toBe('<p><a href="https://x.com/a_b_c/d*e*f">doc</a> y https://y.com/x_y_z</p>');
    expect(markdownToHtml('[doc](https://x.com/_a_/*b*/__c__) y https://y.com/_x_'))
      .toBe('<p><a href="https://x.com/_a_/*b*/__c__">doc</a> y https://y.com/_x_</p>');
  });
  it('still formats the link label', () => {
    expect(markdownToHtml('[**guía**](https://x.com/g)')).toBe('<p><a href="https://x.com/g"><strong>guía</strong></a></p>');
  });
});

describe('HTML given as is is cleaned', () => {
  it('keeps formatting tags and drops scripts, handlers and unsafe links', () => {
    expect(markdownToHtml('<p onclick="x()">Hola <strong>mundo</strong><script>alert(1)</script></p><iframe src="https://e.vil"></iframe>'
      + '<p><a href="javascript:alert(1)">a</a> <a href="https://ok.com" target="_blank">b</a><img src=x onerror=alert(1)></p>'))
      .toBe('<p>Hola <strong>mundo</strong></p><p><a>a</a> <a href="https://ok.com">b</a></p>');
  });
});

describe('task lists come wrapped as { data, total }', () => {
  it('tasks_list shows the tasks and the page', async () => {
    const { api, call } = setup();
    api.get.mockResolvedValue({ data: [full], total: 25 });
    const res = await call('taskhub_tasks_list', { page: 2, limit: 10 });
    expect(res.content[0].text).toContain('[TSK-1] Real title');
    expect(res.content[0].text).toContain('Page 2/3 (25 total)');
  });
  it('task_get finds a task by name in the wrapped list', async () => {
    const { api, call } = setup();
    api.get.mockImplementation(async (path: string) => {
      if (path === '/tasks') return { data: [full, { ...full, id: 't2', systemCode: 'TSK-2', title: 'Otra' }], total: 2 };
      if (path === '/tasks/t1') return full;
      throw new Error('not found');
    });
    const res = await call('taskhub_task_get', { identifier: 'real' });
    expect(res.content[0].text).toContain('[TSK-1] Real title');
  });
  it('a plain array still works', async () => {
    const { api, call } = setup();
    api.get.mockResolvedValue([full]);
    const res = await call('taskhub_tasks_my', {});
    expect(res.content[0].text).toContain('[TSK-1] Real title');
  });
});

describe('task_get names the status', () => {
  it('by code', async () => {
    const { api, call } = setup();
    api.get.mockImplementation(async (path: string) => (path.startsWith('/projects/p1/statuses')
      ? [{ id: 's9', name: 'Por hacer' }]
      : { ...full, status: undefined, statusId: 's9', projectId: 'p1' }));
    const res = await call('taskhub_task_get', { identifier: 'TSK-1' });
    expect(res.content[0].text).toContain('Status: Por hacer');
  });
});

describe('comment tools accept a task code', () => {
  it('resolves TSK-… to the task id before adding or listing', async () => {
    const { api, call } = setup();
    api.get.mockImplementation(async (path: string) => (path.startsWith('/tasks/TSK-9') ? { id: '11111111-2222-4333-8444-555555555555' } : []));
    api.post.mockResolvedValue({ content: '<p>x</p>', author: { firstName: 'A', lastName: 'B' }, createdAt: 'now' });
    await call('taskhub_comment_add', { taskId: 'TSK-9', content: 'x' });
    expect(api.post.mock.calls[0][1].taskId).toBe('11111111-2222-4333-8444-555555555555');
    await call('taskhub_comments', { taskId: 'TSK-9' });
    expect(api.get.mock.calls.at(-1)[0]).toBe('/comments/task/11111111-2222-4333-8444-555555555555');
  });
  it('uses a UUID as is', async () => {
    const { api, call } = setup();
    api.post.mockResolvedValue({ content: '<p>x</p>', author: null, createdAt: 'now' });
    await call('taskhub_comment_add', { taskId: '11111111-2222-4333-8444-555555555555', content: 'x' });
    expect(api.get).not.toHaveBeenCalled();
  });
});

describe('task lists name each status', () => {
  it('looks up each project once, and the global statuses for personal tasks', async () => {
    const { api, call } = setup();
    api.get.mockImplementation(async (path: string) => {
      if (path === '/tasks') return { data: [
        { ...full, id: 'a', systemCode: 'TSK-A', status: undefined, statusId: 's1', projectId: 'p1' },
        { ...full, id: 'b', systemCode: 'TSK-B', status: undefined, statusId: 's2', projectId: 'p1' },
        { ...full, id: 'c', systemCode: 'TSK-C', status: undefined, statusId: 'g1', projectId: null },
      ], total: 3 };
      if (path === '/projects/p1/statuses') return [{ id: 's1', name: 'Por hacer' }, { id: 's2', name: 'Hecho' }];
      if (path === '/task-statuses/global') return [{ id: 'g1', name: 'Global' }];
      return [];
    });
    const res = await call('taskhub_tasks_list', {});
    const text = res.content[0].text;
    expect(text).toMatch(/TSK-A[\s\S]*Status: Por hacer/);
    expect(text).toMatch(/TSK-B[\s\S]*Status: Hecho/);
    expect(text).toMatch(/TSK-C[\s\S]*Status: Global/);
    expect(api.get.mock.calls.filter(([p]) => p === '/projects/p1/statuses')).toHaveLength(1);
  });
});
