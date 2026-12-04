import type { TaskStatus } from '../../api/models';
import { UTC_ZONE, fixedZone, ianaZone } from '../../shared/time-zone';
import { isAutomaticLauncher } from './aggregation-types';
import { MIN_OBSERVED_SAMPLES, inferObserved, isAutomaticRun } from './observed';

const NOW = Date.UTC(2026, 11, 1, 12);
const DAY = 86_400_000;

function run(daysAgo: number, hour: number, extra: Partial<TaskStatus> = {}): TaskStatus {
  const day = new Date(NOW - daysAgo * DAY);
  const at = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), hour, 2);
  return { id: `${daysAgo}-${hour}`, launcher: 'SYSTEM', created: new Date(at).toISOString(), ...extra };
}

describe('inferObserved', () => {
  it('finds the typical hours of a twice-daily run', () => {
    const runs = Array.from({ length: 10 }, (_, i) => [run(i + 1, 4), run(i + 1, 16)]).flat();
    const observed = inferObserved(runs, UTC_ZONE, { now: NOW });
    expect(observed).toMatchObject({ status: 'regular', samples: 20, hours: [4, 16], includesManual: false });
  });

  it('reports hours in the display zone', () => {
    const runs = Array.from({ length: 6 }, (_, i) => run(i + 1, 4));
    expect(inferObserved(runs, UTC_ZONE, { now: NOW }).hours).toEqual([4]);
    expect(inferObserved(runs, fixedZone(120), { now: NOW }).hours).toEqual([6]);
    expect(inferObserved(runs, ianaZone('America/Toronto'), { now: NOW }).hours).toEqual([23]);
  });

  it('ignores runs older than the window', () => {
    const runs = [run(40, 4), run(41, 4), run(42, 4), run(1, 9)];
    expect(inferObserved(runs, UTC_ZONE, { now: NOW })).toMatchObject({ status: 'insufficient', samples: 1 });
  });

  it('needs a minimum number of runs for a pattern, but still reports the hours of the few runs', () => {
    const runs = Array.from({ length: MIN_OBSERVED_SAMPLES - 1 }, (_, i) => run(i + 1, 4));
    expect(inferObserved(runs, UTC_ZONE, { now: NOW })).toMatchObject({ status: 'insufficient', hours: [4] });
  });

  it('puts a single run at its created hour, even a manual one or one older than the window', () => {
    const manual = run(1, 13, {
      uniqueName: 'Resource Aggregation - (microsoft:agent365) - 32111e4cd1ff423dad631dce42fc78cc',
      launched: null,
    });
    expect(inferObserved([manual], UTC_ZONE, { now: NOW })).toMatchObject({
      status: 'insufficient',
      samples: 1,
      hours: [13],
      includesManual: true,
    });
    expect(inferObserved([run(45, 6)], UTC_ZONE, { now: NOW })).toMatchObject({ status: 'insufficient', samples: 1, hours: [6] });
    expect(inferObserved([], UTC_ZONE, { now: NOW })).toMatchObject({ status: 'insufficient', samples: 0, hours: [] });
  });

  it('calls scattered runs irregular instead of inventing a schedule', () => {
    const runs = Array.from({ length: 24 }, (_, i) => run(i + 1, i));
    expect(inferObserved(runs, UTC_ZONE, { now: NOW })).toMatchObject({ status: 'irregular', hours: [] });
  });

  it('leaves out manual launches when enough automatic runs remain', () => {
    const automatic = Array.from({ length: 5 }, (_, i) => run(i + 1, 4));
    const manual = Array.from({ length: 5 }, (_, i) => run(i + 1, 15, { launcher: 'jane.doe' }));
    const observed = inferObserved([...automatic, ...manual], UTC_ZONE, { now: NOW });
    expect(observed).toMatchObject({ status: 'regular', samples: 5, hours: [4], includesManual: false });
  });

  it('uses every run, and says so, when the launcher cannot separate manual runs', () => {
    const runs = Array.from({ length: 6 }, (_, i) => run(i + 1, 4, { launcher: 'svc-aggregator' }));
    expect(inferObserved(runs, UTC_ZONE, { now: NOW })).toMatchObject({ status: 'regular', samples: 6, hours: [4], includesManual: true });
  });

  it('uses the creation time as the execution time, also when launched is null', () => {
    const runs = Array.from({ length: 4 }, (_, i) => run(i + 1, 3, { launched: run(i + 1, 5).created }));
    expect(inferObserved(runs, UTC_ZONE, { now: NOW }).hours).toEqual([3]);
    const unlaunched = Array.from({ length: 4 }, (_, i) => run(i + 1, 7, { launched: null }));
    expect(inferObserved(unlaunched, UTC_ZONE, { now: NOW }).hours).toEqual([7]);
  });

  it('tells manual runs by the 32-hex suffix on uniqueName, whatever the launcher', () => {
    const scheduled = Array.from({ length: 5 }, (_, i) =>
      run(i + 1, 4, { uniqueName: 'Resource Aggregation - (azure:foundry)', launcher: 'cloudadmin' }),
    );
    const manual = Array.from({ length: 5 }, (_, i) =>
      run(i + 1, 15, { uniqueName: `Resource Aggregation - (azure:foundry) - ${'ab'.repeat(16)}`, launcher: 'cloudadmin' }),
    );
    expect(isAutomaticRun(scheduled[0])).toBe(true);
    expect(isAutomaticRun(manual[0])).toBe(false);
    expect(inferObserved([...scheduled, ...manual], UTC_ZONE, { now: NOW })).toMatchObject({ status: 'regular', samples: 5, hours: [4] });
  });
});

describe('isAutomaticLauncher', () => {
  it('treats platform launchers and missing ones as automatic and people as manual', () => {
    expect(isAutomaticLauncher('SYSTEM')).toBe(true);
    expect(isAutomaticLauncher('scheduler')).toBe(true);
    expect(isAutomaticLauncher(undefined)).toBe(true);
    expect(isAutomaticLauncher('jane.doe')).toBe(false);
  });
});
