import type { TaskStatus } from '../../api/models';
import { ALL_OBSERVED_TASK_TYPES, OBSERVED_TASK_TYPES, classifyTask } from './aggregation-types';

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

const RESOURCE_RUN = taskStatus({
  type: 'QUARTZ',
  uniqueName: 'Resource Aggregation',
  taskDefinitionSummary: {
    id: '2c91808a8b1c3f10018b2d6c4e7a0bbb',
    uniqueName: 'Resource Aggregation',
    description: 'Aggregates resources from a source',
    parentName: 'Cloud Process Account',
    executor: 'sailpoint.task.ResourceAggregationExecutor',
    arguments: {},
  },
});

describe('classifyTask', () => {
  it('classifies a resource run whose type is none of our tokens by its name', () => {
    expect(OBSERVED_TASK_TYPES.dataset).not.toContain(RESOURCE_RUN.type);
    expect(classifyTask(RESOURCE_RUN)).toBe('dataset');
  });

  it('matches on taskDefinitionSummary.uniqueName alone, ignoring case', () => {
    expect(classifyTask(taskStatus({ taskDefinitionSummary: { uniqueName: 'RESOURCE AGGREGATION' } }))).toBe('dataset');
    expect(classifyTask(taskStatus({ taskDefinitionSummary: { uniqueName: 'dataset aggregation' } }))).toBe('dataset');
    expect(classifyTask(taskStatus({ uniqueName: 'Resource Aggregation' }))).toBe('dataset');
  });

  it('matches on type, by documented token and by keyword', () => {
    expect(classifyTask(taskStatus({ type: 'MACHINE_IDENTITY_AGGREGATION' }))).toBe('dataset');
    expect(classifyTask(taskStatus({ type: 'AI_AGENT_AGGREGATION' }))).toBe('dataset');
    expect(classifyTask(taskStatus({ type: 'RESOURCE_AGGREGATION' }))).toBe('dataset');
    expect(classifyTask(taskStatus({ type: 'CLOUD_DATASET_AGGREGATION' }))).toBe('dataset');
  });

  it('classifies application discovery runs', () => {
    expect(classifyTask(taskStatus({ type: 'SOURCE_APPLICATION_DISCOVERY' }))).toBe('discovery');
    expect(classifyTask(taskStatus({ taskDefinitionSummary: { uniqueName: 'Application Discovery' } }))).toBe('discovery');
  });

  it('leaves Cloud Account and Entitlement aggregations, and other tasks, unclassified', () => {
    const account = taskStatus({
      type: 'CLOUD_ACCOUNT_AGGREGATION',
      uniqueName: 'Cloud Account Aggregation',
      taskDefinitionSummary: { uniqueName: 'Cloud Account Aggregation', parentName: 'Cloud Process Account' },
    });
    const entitlement = taskStatus({ type: 'CLOUD_GROUP_AGGREGATION', uniqueName: 'Cloud Group Aggregation' });
    const refresh = taskStatus({ uniqueName: 'Identity Refresh', taskDefinitionSummary: { uniqueName: 'Identity Refresh' } });
    expect([account, entitlement, refresh, taskStatus({})].map(classifyTask)).toEqual([null, null, null, null]);
  });

  it('never treats an account or entitlement type as observed, even if its name has a keyword', () => {
    const odd = taskStatus({ type: 'CLOUD_ACCOUNT_AGGREGATION', taskDefinitionSummary: { uniqueName: 'Resource Account Aggregation' } });
    expect(classifyTask(odd)).toBeNull();
  });

  it('does not list guessed type tokens', () => {
    expect(ALL_OBSERVED_TASK_TYPES).not.toContain('DATASET_AGGREGATION');
    expect(ALL_OBSERVED_TASK_TYPES).not.toContain('RESOURCE_AGGREGATION');
  });
});
