import { completionKey, completionSeverity, healthState, isFileSource, objectCount } from './display';

describe('display helpers', () => {
  it('classifies source health', () => {
    expect(healthState({ healthy: true, status: 'SOURCE_STATE_HEALTHY' })).toBe('healthy');
    expect(healthState({ healthy: false, status: 'SOURCE_STATE_ERROR_VA' })).toBe('unhealthy');
    expect(healthState({ status: 'SOURCE_STATE_UNCHECKED_SOURCE' })).toBe('unchecked');
    expect(healthState({})).toBe('unchecked');
  });

  it('maps completion status to severities, and a missing status to running', () => {
    expect(completionSeverity({ completionStatus: 'SUCCESS' })).toBe('success');
    expect(completionSeverity({ completionStatus: 'ERROR' })).toBe('danger');
    expect(completionSeverity({ completionStatus: 'TEMPERROR' })).toBe('warn');
    expect(completionSeverity({ completionStatus: null })).toBe('info');
    expect(completionKey({ completionStatus: null })).toBe('RUNNING');
    expect(completionKey({})).toBe('RUNNING');
    expect(completionKey({ completionStatus: 'SUCCESS' })).toBe('SUCCESS');
  });

  it('detects delimited-file sources', () => {
    expect(isFileSource({ connectionType: 'file' })).toBe(true);
    expect(isFileSource({ connectionType: 'direct' })).toBe(false);
    expect(isFileSource({})).toBe(false);
  });

  it('reads counts sent as strings, as real payloads do', () => {
    const resource = { returns: [], attributes: { total: '121', actual_added: '121', optimized: 'false' } };
    expect(objectCount(resource)).toBe(121);
    expect(objectCount({ attributes: { total: '' } })).toBeUndefined();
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
