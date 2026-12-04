import { describe, expect, it } from 'vitest';
import { formatTask } from '../src/tools/helpers.js';
import type { Task } from '../src/types.js';

const person = (id: string, firstName: string, lastName: string) => ({ id, firstName, lastName, email: `${id}@x.com` });
const ana = person('u-ana', 'Ana', 'Ruiz');
const luis = person('u-luis', 'Luis', 'Paredes');

function task(overrides: Partial<Task>): Task {
  return { id: 't', systemCode: 'TSK-1', title: 'T', type: 'project', priority: 'medium', ...overrides } as Task;
}

describe('formatTask: who created a task and who assigned each person', () => {
  it('shows the creator and, beside each assignee, who assigned them', () => {
    const text = formatTask(task({
      createdBy: ana,
      assignees: [{ ...person('u-me', 'Jose', 'Carlos'), assignedBy: luis }],
    }));
    expect(text).toContain('  Created by: Ana Ruiz');
    expect(text).toContain('  Assigned: Jose Carlos (by Luis Paredes)');
  });

  it('an assignment with no recorded assigner shows the creator', () => {
    const text = formatTask(task({ createdBy: ana, assignees: [{ ...luis, assignedBy: null }] }));
    expect(text).toContain('  Assigned: Luis Paredes (by Ana Ruiz)');
  });

  it('without the fields (older backend) it reads as before', () => {
    const text = formatTask(task({ assignees: [{ ...luis }] }));
    expect(text).toMatch(/^  Assigned: Luis Paredes$/m);
    expect(text).not.toContain('Created by');
  });
});
