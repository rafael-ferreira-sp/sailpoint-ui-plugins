import type { TaskStatus } from '../../api/models';
import { buildTaskRows, parseTotal } from './aggregation-task-rows';

/** Trimmed from a real `GET /task-status/v1` response. */
function task(id: string, fields: Record<string, unknown> = {}): TaskStatus {
  return {
    id,
    type: 'QUARTZ',
    uniqueName: 'Cloud Account Aggregation',
    parentName: null,
    launcher: 'cloudadmin',
    target: { type: 'APPLICATION', id: '0d7b578f3ba347a8a679a5a9ef68d0c9', name: 'Microsoft Entra' },
    created: '2026-12-01T05:00:00.000Z',
    launched: null,
    completed: '2026-12-01T05:01:00.000Z',
    completionStatus: 'SUCCESS',
    returns: [],
    attributes: { total: '40' },
    taskDefinitionSummary: { uniqueName: 'Cloud Account Aggregation', parentName: 'Cloud Account Aggregation' },
    ...fields,
  } as unknown as TaskStatus;
}

describe('parseTotal', () => {
  it('parses numeric strings and numbers, and gives null for anything else', () => {
    expect(parseTotal('121')).toBe(121);
    expect(parseTotal(' 7 ')).toBe(7);
    expect(parseTotal('0')).toBe(0);
    expect(parseTotal(5)).toBe(5);
    expect(parseTotal('')).toBeNull();
    expect(parseTotal('n/a')).toBeNull();
    expect(parseTotal(undefined)).toBeNull();
    expect(parseTotal(null)).toBeNull();
    expect(parseTotal(Number.NaN)).toBeNull();
  });
});

describe('buildTaskRows', () => {
  it('maps each column from one attribute, as-is', () => {
    const [row] = buildTaskRows([
      task('t1', {
        uniqueName: 'Resource Aggregation - (azure:foundry)',
        completed: '2026-12-01T07:13:00.000Z',
        attributes: { total: '121', actual_added: '121' },
      }),
    ]);
    expect(row).toMatchObject({
      source: 'Microsoft Entra',
      aggregationType: 'Resource Aggregation - (azure:foundry)',
      endTime: '2026-12-01T07:13:00.000Z',
      completionStatus: 'SUCCESS',
      total: 121,
    });
  });

  it('keeps uniqueName untouched, including a run id suffix', () => {
    const name = `Cloud Account Aggregation - ${'ab'.repeat(16)}`;
    expect(buildTaskRows([task('t1', { uniqueName: name })])[0].aggregationType).toBe(name);
  });

  it('keeps a task with a null completed time and ranks it newest', () => {
    const rows = buildTaskRows([
      task('old', { uniqueName: 'A', completed: '2026-11-01T00:00:00Z' }),
      task('running', { uniqueName: 'B', completed: null, completionStatus: null }),
      task('new', { uniqueName: 'C', completed: '2026-12-01T00:00:00Z' }),
    ]);
    expect(rows.map((r) => r.aggregationType)).toEqual(['B', 'C', 'A']);
    expect(rows[0]).toMatchObject({ endTime: null, completionStatus: null });
  });

  it('keeps a null completionStatus as a running row', () => {
    const [row] = buildTaskRows([task('t1', { completionStatus: null })]);
    expect(row.completionStatus).toBeNull();
  });

  it('parses string totals and shows a missing or unreadable total as null', () => {
    const rows = buildTaskRows([
      task('a', { uniqueName: 'A', attributes: { total: '1,200' } }),
      task('b', { uniqueName: 'B', attributes: {} }),
      task('c', { uniqueName: 'C', attributes: null }),
      task('d', { uniqueName: 'D', attributes: { total: '12' } }),
    ]);
    expect(Object.fromEntries(rows.map((r) => [r.aggregationType, r.total]))).toEqual({ A: null, B: null, C: null, D: 12 });
  });

  it('collapses rows equal in every column but End Time to the latest completed', () => {
    const rows = buildTaskRows([
      task('t1', { completed: '2026-11-29T05:01:00Z' }),
      task('t2', { completed: '2026-12-01T05:01:00Z' }),
      task('t3', { completed: '2026-11-30T05:01:00Z' }),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0].endTime).toBe('2026-12-01T05:01:00Z');
  });

  it('keeps the running row when a duplicate has a completed time, as a missing one is the newest', () => {
    const rows = buildTaskRows([
      task('done', { completed: '2026-12-01T05:01:00Z', completionStatus: null }),
      task('running', { completed: null, completionStatus: null }),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0].endTime).toBeNull();
  });

  it('collapses duplicates that are both running, and exact duplicates', () => {
    expect(buildTaskRows([task('a', { completed: null }), task('b', { completed: null })])).toHaveLength(1);
    expect(buildTaskRows([task('a'), task('a')])).toHaveLength(1);
  });

  it('keeps rows that differ in any other column', () => {
    const rows = buildTaskRows([
      task('base'),
      task('source', { target: { name: 'Workday' } }),
      task('type', { uniqueName: 'Cloud Group Aggregation' }),
      task('status', { completionStatus: 'ERROR' }),
      task('total', { attributes: { total: '41' } }),
      task('no-total', { attributes: {} }),
      task('no-source', { target: null }),
    ]);
    expect(rows).toHaveLength(7);
  });

  it('does not filter anything out, including account aggregations and tasks without a target or name', () => {
    const rows = buildTaskRows([
      task('a'),
      task('b', { uniqueName: 'Identity Refresh', target: undefined }),
      task('c', { uniqueName: undefined, target: { id: 'x' } }),
      task('d', { uniqueName: 'Cloud Group Aggregation', taskDefinitionSummary: null }),
    ]);
    expect(rows).toHaveLength(4);
    expect(rows.find((r) => r.aggregationType === 'Identity Refresh')?.source).toBeNull();
    expect(rows.find((r) => r.aggregationType === null)).toBeDefined();
  });

  it('sorts by End Time, newest first, whatever order the API returned', () => {
    const rows = buildTaskRows([
      task('b', { uniqueName: 'B', completed: '2026-11-30T00:00:00Z' }),
      task('c', { uniqueName: 'C', completed: '2026-12-01T00:00:00Z' }),
      task('a', { uniqueName: 'A', completed: '2026-11-01T00:00:00Z' }),
    ]);
    expect(rows.map((r) => r.aggregationType)).toEqual(['C', 'B', 'A']);
  });

  it('treats an unreadable completed time like a missing one', () => {
    const rows = buildTaskRows([task('a', { uniqueName: 'A' }), task('b', { uniqueName: 'B', completed: 'not a date' })]);
    expect(rows.map((r) => r.aggregationType)).toEqual(['B', 'A']);
  });

  it('returns nothing for no tasks', () => {
    expect(buildTaskRows([])).toEqual([]);
  });
});
