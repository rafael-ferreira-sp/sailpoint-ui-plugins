import {
  changeSummary,
  completionSeverity,
  formatDuration,
  healthState,
  isFileSource,
  isTerminal,
  objectCount,
  resultCounts,
  taskDuration,
} from './display';

describe('display helpers', () => {
  it('classifies source health', () => {
    expect(healthState({ healthy: true, status: 'SOURCE_STATE_HEALTHY' })).toBe('healthy');
    expect(healthState({ healthy: false, status: 'SOURCE_STATE_ERROR_VA' })).toBe('unhealthy');
    expect(healthState({ status: 'SOURCE_STATE_UNCHECKED_SOURCE' })).toBe('unchecked');
    expect(healthState({})).toBe('unchecked');
  });

  it('maps completion status to severities and terminal state', () => {
    expect(completionSeverity({ completionStatus: 'SUCCESS' })).toBe('success');
    expect(completionSeverity({ completionStatus: 'ERROR' })).toBe('danger');
    expect(completionSeverity({ completionStatus: 'TEMPERROR' })).toBe('warn');
    expect(completionSeverity({ completionStatus: null })).toBe('info');
    expect(isTerminal({ completionStatus: null, completed: null })).toBe(false);
    expect(isTerminal({ completionStatus: 'WARNING' })).toBe(true);
  });

  it('formats durations', () => {
    expect(formatDuration(45_000)).toBe('45s');
    expect(formatDuration(192_000)).toBe('3m 12s');
    expect(formatDuration(3_840_000)).toBe('1h 4m');
    expect(formatDuration(undefined)).toBe('—');
    expect(taskDuration({ launched: '2026-01-01T00:00:00Z', completed: '2026-01-01T00:01:30Z' })).toBe(90_000);
    expect(taskDuration({ created: '2026-01-01T00:00:00Z' }, Date.parse('2026-01-01T00:00:10Z'))).toBe(10_000);
  });

  it('reads result counters from returns and attributes', () => {
    const task = {
      returns: [
        { displayLabel: 'TASK_OUT_ACCOUNT_AGGREGATION_CREATED', attributeName: 'created' },
        { displayLabel: 'TASK_OUT_ACCOUNT_AGGREGATION_UPDATED', attributeName: 'updated' },
        { displayLabel: 'TASK_OUT_ACCOUNT_AGGREGATION_DELETED', attributeName: 'deleted' },
        { displayLabel: 'X', attributeName: 'missing' },
      ],
      attributes: { created: 4, updated: 2, deleted: 1 },
    };
    expect(resultCounts(task).map((c) => c.label)).toEqual(['created', 'updated', 'deleted']);
    expect(changeSummary(task)).toBe('created 4 · updated 2 · deleted 1');
    expect(changeSummary({ attributes: { total: 10 } })).toBe('—');
    expect(resultCounts({ attributes: { total: 10, created: 1 } })).toEqual([
      { label: 'total', value: 10 },
      { label: 'created', value: 1 },
    ]);
  });

  it('reads counts sent as strings, as real payloads do', () => {
    const resource = {
      returns: [],
      attributes: { total: '121', actual_added: '121', actual_changed: '0', actual_deleted: '0', optimized: 'false' },
    };
    expect(objectCount(resource)).toBe(121);
    expect(resultCounts(resource)).toEqual([
      { label: 'total', value: 121 },
      { label: 'actual_added', value: 121 },
      { label: 'actual_changed', value: 0 },
      { label: 'actual_deleted', value: 0 },
    ]);
    expect(changeSummary(resource)).toBe('added 121 · changed 0 · deleted 0');
    expect(changeSummary({ returns: [], attributes: { total: '12', groupsCreated: '2' } })).toBe('created 2');
    expect(objectCount({ attributes: { total: '' } })).toBeUndefined();
  });

  it('detects delimited-file sources', () => {
    expect(isFileSource({ connectionType: 'file' })).toBe(true);
    expect(isFileSource({ connectionType: 'direct' })).toBe(false);
    expect(isFileSource({})).toBe(false);
  });

  it('reads the number of aggregated objects and shows nothing when a run reports none', () => {
    expect(objectCount({ attributes: { total: 120 } })).toBe(120);
    expect(objectCount({ attributes: { total: '45' } })).toBe(45);
    expect(objectCount({ attributes: { totalObjects: 0 } })).toBe(0);
    expect(objectCount({ attributes: { created: 3 } })).toBeUndefined();
    expect(objectCount({ attributes: { total: 'many' } })).toBeUndefined();
    expect(objectCount({ attributes: { total: -1 } })).toBeUndefined();
    expect(objectCount({})).toBeUndefined();
  });
});
