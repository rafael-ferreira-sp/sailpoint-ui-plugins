import type { TaskStatus } from '../../api/models';
import { UTC_ZONE, fixedZone, ianaZone } from '../../shared/time-zone';
import { classifyTask, isAutomaticLauncher } from './aggregation-types';
import { MIN_OBSERVED_SAMPLES, inferObserved } from './observed';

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

  it('needs a minimum number of runs', () => {
    const runs = Array.from({ length: MIN_OBSERVED_SAMPLES - 1 }, (_, i) => run(i + 1, 4));
    expect(inferObserved(runs, UTC_ZONE, { now: NOW })).toMatchObject({ status: 'insufficient', hours: [] });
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

  it('prefers the launch time over the creation time', () => {
    const runs = Array.from({ length: 4 }, (_, i) => run(i + 1, 3, { launched: run(i + 1, 5).created }));
    expect(inferObserved(runs, UTC_ZONE, { now: NOW }).hours).toEqual([5]);
  });
});

describe('classifyTask', () => {
  it('classifies by type value, task definition name and keywords', () => {
    expect(classifyTask({ id: '1', type: 'SOURCE_APPLICATION_DISCOVERY' })).toBe('discovery');
    expect(classifyTask({ id: '2', type: 'QUARTZ', taskDefinitionSummary: { uniqueName: 'MACHINE_IDENTITY_AGGREGATION' } })).toBe(
      'dataset',
    );
    expect(classifyTask({ id: '3', uniqueName: 'Dataset Aggregation' })).toBe('dataset');
    expect(classifyTask({ id: '4', type: 'QUARTZ', uniqueName: 'Application Discovery run' })).toBe('discovery');
  });

  it('ignores account and entitlement aggregations and unknown tasks', () => {
    expect(classifyTask({ id: '5', type: 'CLOUD_ACCOUNT_AGGREGATION' })).toBeNull();
    expect(classifyTask({ id: '6', type: 'CLOUD_GROUP_AGGREGATION' })).toBeNull();
    expect(classifyTask({ id: '7', type: 'QUARTZ' })).toBeNull();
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
