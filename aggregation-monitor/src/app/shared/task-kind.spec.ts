import type { TaskStatus } from '../api/models';
import { REAL_PAYLOAD } from '../api/task-status.testing';
import {
  PARENT_NAME_MAPPINGS,
  classifyTask,
  hasRunSuffix,
  newestFirst,
  resourceTypeDetail,
  resourceTypeOf,
  stripRunSuffix,
} from './task-kind';

/** Shaped like `GET /task-status/v1` items. */
function taskStatus(overrides: Record<string, unknown>): TaskStatus {
  return {
    id: '2c91808a8b1c3f10018b2d6c4e7a0123',
    type: 'QUARTZ',
    uniqueName: null,
    description: null,
    parentName: null,
    launcher: 'System',
    target: { id: '2c91808a8b1c3f10018b2d6c4e7a0aaa', type: 'APPLICATION', name: 'Azure Production' },
    created: '2026-12-01T04:00:02.113Z',
    modified: '2026-12-01T04:03:41.870Z',
    launched: '2026-12-01T04:00:05.402Z',
    completed: '2026-12-01T04:03:41.870Z',
    completionStatus: 'SUCCESS',
    messages: [],
    returns: [],
    attributes: {},
    progress: null,
    percentComplete: 100,
    taskDefinitionSummary: null,
    ...overrides,
  } as unknown as TaskStatus;
}

const summary = (uniqueName: string, parentName: string | null) => ({
  id: '2c91808a8b1c3f10018b2d6c4e7a0bbb',
  uniqueName,
  description: null,
  parentName,
  executor: 'sailpoint.task.Executor',
  arguments: {},
});

describe('classifyTask by parentName', () => {
  it('classifies a Resource Aggregation run whatever its type value is', () => {
    for (const type of ['QUARTZ', 'QPOC', 'QUEUED_TASK', 'SOMETHING_ELSE', undefined]) {
      const run = taskStatus({ type, taskDefinitionSummary: summary('Resource Aggregation 1733040002', 'Resource Aggregation') });
      expect(classifyTask(run), String(type)).toBe('dataset');
    }
  });

  it('classifies a Cloud Account Aggregation run', () => {
    const run = taskStatus({
      type: 'QUARTZ',
      uniqueName: 'Cloud Account Aggregation',
      taskDefinitionSummary: summary('Cloud Account Aggregation', 'Cloud Account Aggregation'),
    });
    expect(classifyTask(run)).toBe('account');
  });

  it('compares the parentName case-insensitively and ignores surrounding space', () => {
    expect(classifyTask(taskStatus({ taskDefinitionSummary: summary('x', 'RESOURCE AGGREGATION') }))).toBe('dataset');
    expect(classifyTask(taskStatus({ taskDefinitionSummary: summary('x', ' cloud account aggregation ') }))).toBe('account');
  });

  it('classifies the entitlement name and the unverified dataset and discovery names', () => {
    expect(classifyTask(taskStatus({ taskDefinitionSummary: summary('x', 'Cloud Group Aggregation') }))).toBe('entitlement');
    expect(classifyTask(taskStatus({ taskDefinitionSummary: summary('x', 'Dataset Aggregation') }))).toBe('dataset');
    expect(classifyTask(taskStatus({ taskDefinitionSummary: summary('x', 'Application Discovery') }))).toBe('discovery');
  });

  it('ignores a task with an unknown parentName whose names match no definition, even if a fallback keyword would', () => {
    expect(classifyTask(taskStatus({ taskDefinitionSummary: summary('Identity Refresh', 'Cloud Process Account') }))).toBeNull();
    expect(
      classifyTask(taskStatus({ uniqueName: 'Resource sync', taskDefinitionSummary: summary('Resource sync', 'Something New') })),
    ).toBeNull();
    expect(
      classifyTask(taskStatus({ type: 'CLOUD_ACCOUNT_AGGREGATION', taskDefinitionSummary: summary('Refresh', 'Something New') })),
    ).toBeNull();
  });

  it('falls back to the exact definition name in uniqueName when parentName is unknown or missing', () => {
    expect(classifyTask(taskStatus({ taskDefinitionSummary: summary('Resource Aggregation', 'Something New') }))).toBe('dataset');
    expect(
      classifyTask(taskStatus({ uniqueName: 'Resource Aggregation - (azure:foundry)', taskDefinitionSummary: summary('x', null) })),
    ).toBe('dataset');
    expect(classifyTask(taskStatus({ uniqueName: `Cloud Account Aggregation - ${'1a'.repeat(16)}` }))).toBe('account');
  });

  it('classifies the real payload shapes', () => {
    expect(REAL_PAYLOAD.map((task) => [task.id, classifyTask(task)])).toEqual([
      ['5a0e1c2d3b4f4a5b8c9d0e1f2a3b4c5d', 'account'],
      ['r-foundry', 'dataset'],
      ['g-1', 'entitlement'],
      ['r-creds', 'dataset'],
      ['6b1f2d3e4c5a4b6c9d0e1f2a3b4c5d6e', 'account'],
      ['r-agent-old', 'dataset'],
      ['r-agent-manual', 'dataset'],
    ]);
  });

  it('uses the top-level parentName when the definition summary has none', () => {
    expect(classifyTask(taskStatus({ parentName: 'Resource Aggregation' }))).toBe('dataset');
    expect(classifyTask(taskStatus({ parentName: 'Unknown Parent' }))).toBeNull();
  });

  it('marks the unverified names and keeps the verified ones to the names seen in a tenant', () => {
    expect(PARENT_NAME_MAPPINGS.filter((m) => m.verified).map((m) => m.parentName)).toEqual([
      'Cloud Account Aggregation',
      'Cloud Group Aggregation',
      'Resource Aggregation',
    ]);
    expect(PARENT_NAME_MAPPINGS.filter((m) => !m.verified).length).toBeGreaterThan(0);
  });
});

describe('classifyTask fallback when parentName is missing', () => {
  it('matches type tokens', () => {
    expect(classifyTask(taskStatus({ type: 'CLOUD_ACCOUNT_AGGREGATION' }))).toBe('account');
    expect(classifyTask(taskStatus({ type: 'CLOUD_GROUP_AGGREGATION' }))).toBe('entitlement');
    expect(classifyTask(taskStatus({ type: 'MACHINE_IDENTITY_AGGREGATION' }))).toBe('dataset');
    expect(classifyTask(taskStatus({ type: 'SOURCE_APPLICATION_DISCOVERY' }))).toBe('discovery');
  });

  it('matches names by keyword, ignoring case', () => {
    expect(classifyTask(taskStatus({ taskDefinitionSummary: { uniqueName: 'RESOURCE AGGREGATION' } }))).toBe('dataset');
    expect(classifyTask(taskStatus({ uniqueName: 'Dataset Aggregation' }))).toBe('dataset');
    expect(classifyTask(taskStatus({ uniqueName: 'Cloud Account Aggregation' }))).toBe('account');
    expect(classifyTask(taskStatus({ uniqueName: 'Application Discovery run' }))).toBe('discovery');
  });

  it('leaves other tasks unclassified', () => {
    expect(classifyTask(taskStatus({ uniqueName: 'Identity Refresh' }))).toBeNull();
    expect(classifyTask(taskStatus({}))).toBeNull();
  });
});

describe('resource types and ordering', () => {
  it('strips the 32-hex run id suffix of a manual run', () => {
    const manual = 'Resource Aggregation - (microsoft:agent365) - 32111e4cd1ff423dad631dce42fc78cc';
    expect(stripRunSuffix(manual)).toBe('Resource Aggregation - (microsoft:agent365)');
    expect(stripRunSuffix('Resource Aggregation - (azure:foundry)')).toBe('Resource Aggregation - (azure:foundry)');
    expect(stripRunSuffix('Cloud Account Aggregation - 6B1F2D3E4C5A4B6C9D0E1F2A3B4C5D6E')).toBe('Cloud Account Aggregation');
    expect(hasRunSuffix({ uniqueName: manual })).toBe(true);
    expect(hasRunSuffix({ uniqueName: 'Resource Aggregation - (azure:foundry)' })).toBe(false);
    expect(hasRunSuffix({ uniqueName: 'Resource Aggregation - abc123' })).toBe(false);
  });

  it('reads the resource type and its detail', () => {
    const run = REAL_PAYLOAD.find((t) => t.id === 'r-agent-manual');
    expect(resourceTypeOf(run!)).toBe('Resource Aggregation - (microsoft:agent365)');
    expect(resourceTypeDetail('Resource Aggregation - (azure:entra-app-credentials)')).toBe('azure:entra-app-credentials');
    expect(resourceTypeDetail('Resource Aggregation')).toBeUndefined();
    expect(
      resourceTypeOf(taskStatus({ uniqueName: null, taskDefinitionSummary: summary('Resource Aggregation', 'Resource Aggregation') })),
    ).toBe('Resource Aggregation');
  });

  it('sorts by created, newest first, with undated tasks last', () => {
    const sorted = newestFirst([{ created: '2026-11-01T00:00:00Z' }, {}, { created: '2026-12-01T00:00:00Z' }]);
    expect(sorted.map((t) => t.created)).toEqual(['2026-12-01T00:00:00Z', '2026-11-01T00:00:00Z', undefined]);
  });
});
