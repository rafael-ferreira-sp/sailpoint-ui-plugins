import type { TaskStatus } from '../api/models';
import { PARENT_NAME_MAPPINGS, classifyTask } from './task-kind';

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

  it('classifies the unverified entitlement, dataset and discovery names', () => {
    expect(classifyTask(taskStatus({ taskDefinitionSummary: summary('x', 'Cloud Group Aggregation') }))).toBe('entitlement');
    expect(classifyTask(taskStatus({ taskDefinitionSummary: summary('x', 'Dataset Aggregation') }))).toBe('dataset');
    expect(classifyTask(taskStatus({ taskDefinitionSummary: summary('x', 'Application Discovery') }))).toBe('discovery');
  });

  it('ignores a task with an unknown parentName, even if its type or name would match a fallback', () => {
    expect(classifyTask(taskStatus({ taskDefinitionSummary: summary('Identity Refresh', 'Cloud Process Account') }))).toBeNull();
    expect(classifyTask(taskStatus({ taskDefinitionSummary: summary('Resource Aggregation', 'Cloud Process Account') }))).toBeNull();
    expect(
      classifyTask(
        taskStatus({ type: 'CLOUD_ACCOUNT_AGGREGATION', taskDefinitionSummary: summary('Cloud Account Aggregation', 'Something New') }),
      ),
    ).toBeNull();
  });

  it('uses the top-level parentName when the definition summary has none', () => {
    expect(classifyTask(taskStatus({ parentName: 'Resource Aggregation' }))).toBe('dataset');
    expect(classifyTask(taskStatus({ parentName: 'Unknown Parent' }))).toBeNull();
  });

  it('marks the unverified names and keeps the verified ones to the two known values', () => {
    expect(PARENT_NAME_MAPPINGS.filter((m) => m.verified).map((m) => m.parentName)).toEqual([
      'Cloud Account Aggregation',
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
