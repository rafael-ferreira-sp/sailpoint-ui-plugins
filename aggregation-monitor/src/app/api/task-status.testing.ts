import type { Source, SourceDataset, SourceSchema, TaskStatus } from './models';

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

/** The Entra source as `GET /sources` lists it, with its schema references. */
export const ENTRA_SOURCE: Source = {
  id: ENTRA_ID,
  name: 'Microsoft Entra',
  type: 'Azure Active Directory',
  connectorName: 'Azure Active Directory',
  connectionType: 'direct',
  healthy: true,
  status: 'SOURCE_STATE_HEALTHY',
  schemas: [
    { type: 'CONNECTOR_SCHEMA', id: 'sch-account', name: 'account' },
    { type: 'CONNECTOR_SCHEMA', id: 'sch-group', name: 'group' },
    { type: 'CONNECTOR_SCHEMA', id: 'sch-role', name: 'directoryRole' },
    { type: 'CONNECTOR_SCHEMA', id: 'sch-foundry', name: 'foundry' },
  ],
};

/** Its schemas: the account schema points at two group schemas; `foundry` is a dataset resource. */
export const ENTRA_SCHEMAS: readonly SourceSchema[] = [
  {
    id: 'sch-account',
    name: 'account',
    nativeObjectType: 'User',
    attributes: [
      { name: 'groups', isEntitlement: true, schema: { type: 'CONNECTOR_SCHEMA', id: 'sch-group', name: 'group' } },
      { name: 'roles', isEntitlement: true, schema: { type: 'CONNECTOR_SCHEMA', id: 'sch-role', name: 'directoryRole' } },
    ],
  },
  { id: 'sch-group', name: 'group', nativeObjectType: 'Group' },
  { id: 'sch-role', name: 'directoryRole', nativeObjectType: 'DirectoryRole' },
  { id: 'sch-foundry', name: 'foundry', nativeObjectType: 'Foundry' },
];

/**
 * Its datasets: three that ran (matched by id or by resource id), one enabled dataset with no run
 * in task history and one disabled dataset.
 */
export const ENTRA_DATASETS: readonly SourceDataset[] = [
  {
    id: 'azure:foundry',
    name: 'Azure AI Foundry',
    aggregationEnabled: true,
    resources: [{ id: 'azure:foundry', name: 'Foundry projects' }],
  },
  {
    id: 'ds-creds',
    name: 'App credentials',
    aggregationEnabled: true,
    resources: [{ id: 'azure:entra-app-credentials', name: 'Credentials' }],
  },
  { id: 'microsoft:agent365', name: 'Agent 365', aggregationEnabled: true },
  { id: 'azure:key-vault', name: 'Key Vault', aggregationEnabled: true },
  { id: 'azure:storage', name: 'Storage accounts', aggregationEnabled: false },
];
