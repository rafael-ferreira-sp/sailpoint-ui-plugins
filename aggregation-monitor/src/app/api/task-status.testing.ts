import type { TaskStatus } from './models';

/**
 * Task-status items trimmed from a real `GET /task-status/v1` response (no filters). In that payload
 * the top-level `parentName` is null, the definition name is in `taskDefinitionSummary`, `type` is
 * `QUARTZ` on every aggregation, attribute values are strings and the list is not in `created` order.
 */
export const ENTRA_ID = '0d7b578f3ba347a8a679a5a9ef68d0c9';
export const ENTRA_TARGET = { type: 'APPLICATION', id: ENTRA_ID, name: 'Microsoft Entra' } as const;

function definition(name: string) {
  return { id: '8a1c2f9e6b0d4e7f9a3b5c7d9e1f2a4b', uniqueName: name, description: null, parentName: name, executor: null, arguments: {} };
}

function task(fields: Record<string, unknown>): TaskStatus {
  return {
    type: 'QUARTZ',
    description: null,
    parentName: null,
    launcher: 'cloudadmin',
    target: ENTRA_TARGET,
    modified: fields['completed'] ?? fields['created'],
    launched: null,
    completionStatus: 'SUCCESS',
    messages: [],
    returns: [],
    progress: null,
    percentComplete: 100,
    ...fields,
  } as unknown as TaskStatus;
}

export function resourceRun(id: string, uniqueName: string, created: string, extra: Record<string, unknown> = {}): TaskStatus {
  return task({
    id,
    uniqueName,
    created,
    completed: new Date(Date.parse(created) + 47_000).toISOString(),
    executor: null,
    attributes: {
      total: '121',
      actual_added: '121',
      actual_changed: '0',
      actual_skipped: '0',
      actual_errored: '0',
      actual_deleted: '0',
      optimized: 'false',
    },
    taskDefinitionSummary: definition('Resource Aggregation'),
    ...extra,
  });
}

export function accountRun(id: string, created: string, extra: Record<string, unknown> = {}): TaskStatus {
  return task({
    id,
    uniqueName: `Cloud Account Aggregation - ${id.padEnd(32, '0').slice(0, 32)}`,
    created,
    launched: created,
    completed: new Date(Date.parse(created) + 90_000).toISOString(),
    attributes: { total: '40', optimized: '38' },
    taskDefinitionSummary: definition('Cloud Account Aggregation'),
    ...extra,
  });
}

export function groupRun(id: string, created: string, extra: Record<string, unknown> = {}): TaskStatus {
  return task({
    id,
    uniqueName: 'Cloud Group Aggregation',
    created,
    launched: created,
    completed: new Date(Date.parse(created) + 30_000).toISOString(),
    attributes: { total: '12', groupsCreated: '2' },
    taskDefinitionSummary: definition('Cloud Group Aggregation'),
    ...extra,
  });
}

/** The real payload's order: not sorted by `created`. */
export const REAL_PAYLOAD: readonly TaskStatus[] = [
  accountRun('5a0e1c2d3b4f4a5b8c9d0e1f2a3b4c5d', '2026-11-30T05:00:03.120Z'),
  resourceRun('r-foundry', 'Resource Aggregation - (azure:foundry)', '2026-12-01T07:12:44.010Z'),
  groupRun('g-1', '2026-12-01T02:30:00.000Z'),
  resourceRun('r-creds', 'Resource Aggregation - (azure:entra-app-credentials)', '2026-12-01T07:10:02.500Z'),
  accountRun('6b1f2d3e4c5a4b6c9d0e1f2a3b4c5d6e', '2026-12-01T05:00:02.880Z', { uniqueName: 'Cloud Account Aggregation' }),
  resourceRun('r-agent-old', 'Resource Aggregation - (microsoft:agent365)', '2026-11-29T07:15:00.000Z'),
  resourceRun(
    'r-agent-manual',
    'Resource Aggregation - (microsoft:agent365) - 32111e4cd1ff423dad631dce42fc78cc',
    '2026-12-01T13:41:09.300Z',
    { launcher: 'rafael.ferreira', completionStatus: null, completed: null, percentComplete: 40 },
  ),
];
