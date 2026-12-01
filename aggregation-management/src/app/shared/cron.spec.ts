import {
  buildCron,
  cronHourBuckets,
  describeCron,
  detectPreset,
  firesDaily,
  formatCron,
  formatTime,
  parseCron,
  parseTime,
  type SchedulePreset,
  type Translator,
} from './cron';
import { UTC_ZONE, fixedZone, ianaZone } from './time-zone';

const WINTER = Date.UTC(2026, 0, 15, 12);
const SUMMER = Date.UTC(2026, 6, 15, 12);

describe('parseCron', () => {
  it('reads 6-field and 7-field Quartz expressions', () => {
    expect(parseCron('0 0 6 * * ?')?.hours).toEqual([6]);
    const sevenField = parseCron('0 0 12 1/1 * ? *');
    expect(sevenField?.hours).toEqual([12]);
    expect(sevenField?.daysOfMonth.any).toBe(true);
    expect(sevenField?.year).toBe('*');
  });

  it('expands lists, ranges and steps', () => {
    expect(parseCron('0 0 5,13,21 * * ?')?.hours).toEqual([5, 13, 21]);
    expect(parseCron('0 0 8-10 * * ?')?.hours).toEqual([8, 9, 10]);
    expect(parseCron('0 0 0/6 * * ?')?.hours).toEqual([0, 6, 12, 18]);
    expect(parseCron('0 */30 * * * ?')?.minutes).toEqual([0, 30]);
  });

  it('reads weekday and month names and Quartz weekday numbers', () => {
    expect(parseCron('0 0 3 ? * MON-FRI')?.daysOfWeek.values).toEqual([2, 3, 4, 5, 6]);
    expect(parseCron('0 0 3 ? * 1')?.daysOfWeek.values).toEqual([1]);
    expect(parseCron('0 0 3 1 JAN,JUL ?')?.months.values).toEqual([1, 7]);
  });

  it('rejects malformed and unsupported expressions', () => {
    for (const bad of [
      '',
      'nope',
      '0 0 6 * *',
      '0 0 25 * * ?',
      '0 60 6 * * ?',
      '0 0 3 L * ?',
      '0 0 3 ? * 6#3',
      '0 0 3 ? * 0',
      '0 0 6/0 * * ?',
    ]) {
      expect(parseCron(bad), bad).toBeNull();
    }
  });

  it('knows whether a schedule fires every day', () => {
    expect(firesDaily(parseCron('0 0 6 * * ?')!)).toBe(true);
    expect(firesDaily(parseCron('0 0 6 ? * MON')!)).toBe(false);
    expect(firesDaily(parseCron('0 0 6 1 * ?')!)).toBe(false);
  });
});

describe('presets', () => {
  it('detects daily, weekly and monthly schedules', () => {
    expect(detectPreset('0 0 6 * * ?')).toEqual({ kind: 'daily', time: { hour: 6, minute: 0 } });
    expect(detectPreset('0 30 12 1/1 * ? *')).toEqual({ kind: 'daily', time: { hour: 12, minute: 30 } });
    expect(detectPreset('0 0 3 ? * SUN')).toEqual({ kind: 'weekly', dayOfWeek: 0, time: { hour: 3, minute: 0 } });
    expect(detectPreset('0 15 3 ? * 2')).toEqual({ kind: 'weekly', dayOfWeek: 1, time: { hour: 3, minute: 15 } });
    expect(detectPreset('0 0 3 15 * ?')).toEqual({ kind: 'monthly', dayOfMonth: 15, time: { hour: 3, minute: 0 } });
  });

  it('treats anything else as custom', () => {
    for (const custom of [
      '0 0 5,13,21 * * ?',
      '0 */30 * * * ?',
      '0 0 3 29 * ?',
      '0 0 3 ? * MON-FRI',
      '0 0 3 ? * MON,THU',
      '30 0 3 * * ?',
      '0 0 3 * JAN ?',
      '0 0 3 * * ? 2030',
      'garbage',
    ]) {
      expect(detectPreset(custom), custom).toBeNull();
      expect(describeCron(custom)).toEqual({ kind: 'custom', cron: custom });
    }
  });

  it('builds expressions that detect back to the same preset', () => {
    const presets: SchedulePreset[] = [
      { kind: 'daily', time: { hour: 0, minute: 0 } },
      { kind: 'daily', time: { hour: 23, minute: 59 } },
      { kind: 'weekly', dayOfWeek: 0, time: { hour: 6, minute: 5 } },
      { kind: 'weekly', dayOfWeek: 6, time: { hour: 18, minute: 0 } },
      { kind: 'monthly', dayOfMonth: 1, time: { hour: 2, minute: 0 } },
      { kind: 'monthly', dayOfMonth: 28, time: { hour: 2, minute: 45 } },
    ];
    for (const preset of presets) {
      expect(detectPreset(buildCron(preset))).toEqual(preset);
    }
    expect(buildCron(presets[0])).toBe('0 0 0 * * ?');
    expect(buildCron(presets[2])).toBe('0 5 6 ? * 1');
    expect(buildCron(presets[5])).toBe('0 45 2 28 * ?');
  });

  it('parses and formats times of day', () => {
    expect(parseTime('06:05')).toEqual({ hour: 6, minute: 5 });
    expect(parseTime('6:05')).toEqual({ hour: 6, minute: 5 });
    for (const bad of ['', '24:00', '12:60', '12', 'ab:cd']) {
      expect(parseTime(bad), bad).toBeNull();
    }
    expect(formatTime({ hour: 6, minute: 5 })).toBe('06:05');
  });
});

describe('formatCron', () => {
  const translate: Translator = (key, params) => (params ? `${key} ${JSON.stringify(params)}` : key);

  it('describes presets in friendly text', () => {
    expect(formatCron('0 0 6 * * ?', translate)).toBe('schedules.cron.daily {"time":"06:00"}');
    expect(formatCron('0 30 3 ? * 2', translate, 'en-US')).toBe('schedules.cron.weekly {"day":"Monday","time":"03:30"}');
    expect(formatCron('0 0 9 15 * ?', translate)).toBe('schedules.cron.monthly {"day":15,"time":"09:00"}');
  });

  it('reads Custom schedule for a cron that matches no preset', () => {
    expect(formatCron('0 0 5,13,21 * * ?', translate)).toBe('schedules.cron.custom');
  });
});

describe('cronHourBuckets', () => {
  const buckets = (cron: string, from: Parameters<typeof cronHourBuckets>[1], to: Parameters<typeof cronHourBuckets>[2], at = WINTER) =>
    cronHourBuckets(parseCron(cron)!, from, to, at);

  it('keeps hours when both zones match', () => {
    expect(buckets('0 0 5,13,21 * * ?', UTC_ZONE, UTC_ZONE)).toEqual([5, 13, 21]);
  });

  it('shifts a SaaS schedule from the org zone, following DST', () => {
    const toronto = ianaZone('America/Toronto');
    expect(buckets('0 0 6 * * ?', toronto, UTC_ZONE, WINTER)).toEqual([11]);
    expect(buckets('0 0 6 * * ?', toronto, UTC_ZONE, SUMMER)).toEqual([10]);
  });

  it('shifts a VA schedule by its fixed offset, ignoring DST', () => {
    const va = fixedZone(-300);
    expect(buckets('0 0 6 * * ?', va, UTC_ZONE, WINTER)).toEqual([11]);
    expect(buckets('0 0 6 * * ?', va, UTC_ZONE, SUMMER)).toEqual([11]);
    expect(buckets('0 0 6 * * ?', va, ianaZone('America/Toronto'), SUMMER)).toEqual([7]);
  });

  it('wraps past midnight and honours half-hour offsets', () => {
    expect(buckets('0 0 22 * * ?', UTC_ZONE, fixedZone(180))).toEqual([1]);
    expect(buckets('0 0 6 * * ?', UTC_ZONE, fixedZone(330))).toEqual([11]);
    expect(buckets('0 45 6 * * ?', UTC_ZONE, fixedZone(330))).toEqual([12]);
  });

  it('counts a sub-hourly schedule once per hour it touches', () => {
    expect(buckets('0 */30 * * * ?', UTC_ZONE, UTC_ZONE)).toHaveLength(24);
    expect(buckets('0 */15 8-9 * * ?', UTC_ZONE, UTC_ZONE)).toEqual([8, 9]);
  });
});
