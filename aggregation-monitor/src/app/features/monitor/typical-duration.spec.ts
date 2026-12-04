import type { TaskStatus } from '../../api/models';
import { resourceRun } from '../../api/task-status.testing';
import { formatDuration, runDurationMs, typicalDuration } from './typical-duration';

const NOW = Date.parse('2026-12-02T00:00:00Z');
const DAY = 86_400_000;

function run(daysAgo: number, seconds: number, completionStatus: TaskStatus['completionStatus'] = 'SUCCESS'): TaskStatus {
  const created = new Date(NOW - daysAgo * DAY).toISOString();
  return {
    id: `t${daysAgo}-${seconds}`,
    created,
    launched: created,
    completed: new Date(NOW - daysAgo * DAY + seconds * 1000).toISOString(),
    completionStatus,
  };
}

describe('runDurationMs', () => {
  it('measures from launched, or from created when a resource run has no launched time', () => {
    expect(runDurationMs(run(1, 90))).toBe(90_000);
    expect(runDurationMs(resourceRun('r', 'Resource Aggregation - (azure:foundry)', '2026-12-01T07:12:44.010Z'))).toBe(47_000);
    expect(runDurationMs({ id: 'x', created: '2026-12-01T00:00:00Z', completed: null })).toBeUndefined();
  });
});

describe('typicalDuration', () => {
  it('takes the median of successful and warning runs of the last 30 days', () => {
    const tasks = [run(1, 60), run(2, 120, 'WARNING'), run(3, 600), run(4, 30, 'ERROR'), run(5, 999, 'TERMINATED'), run(40, 5)];
    expect(typicalDuration(tasks, NOW)).toEqual({ medianMs: 120_000, minMs: 60_000, maxMs: 600_000, samples: 3 });
  });

  it('averages the two middle runs for an even count', () => {
    expect(typicalDuration([run(1, 60), run(2, 100), run(3, 200), run(4, 1000)], NOW)?.medianMs).toBe(150_000);
  });

  it('uses only the newest ten runs', () => {
    const tasks = [...Array.from({ length: 10 }, (_, i) => run(i + 1, 10)), ...Array.from({ length: 5 }, (_, i) => run(i + 15, 5000))];
    expect(typicalDuration(tasks, NOW)).toMatchObject({ medianMs: 10_000, samples: 10 });
  });

  it('reports the run count when there are few runs, and nothing without runs', () => {
    expect(typicalDuration([run(1, 47)], NOW)).toMatchObject({ medianMs: 47_000, samples: 1 });
    expect(typicalDuration([], NOW)).toBeUndefined();
    expect(typicalDuration([run(1, 30, 'ERROR')], NOW)).toBeUndefined();
  });
});

describe('formatDuration', () => {
  it('formats seconds, minutes and hours', () => {
    expect(formatDuration(47_000)).toBe('47 s');
    expect(formatDuration(200_000)).toBe('3 min 20 s');
    expect(formatDuration(180_000)).toBe('3 min');
    expect(formatDuration(3_900_000)).toBe('1 h 05 min');
  });
});
