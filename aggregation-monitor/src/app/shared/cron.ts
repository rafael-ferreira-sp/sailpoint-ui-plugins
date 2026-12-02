import { convertMinuteOfDay, type Zone } from './time-zone';

/**
 * Quartz cron support for source schedules. ISC documents both 6-field
 * (`0 0 6 * * ?`) and 7-field (`0 0 12 1/1 * ? *`) expressions, so both parse.
 * Day-of-week uses Quartz numbering: 1 = Sunday ... 7 = Saturday; names
 * (`SUN`..`SAT`, `JAN`..`DEC`) are accepted too. `L`, `W` and `#` are not
 * supported and make an expression "custom".
 */

export interface CronField {
  /** Every value is allowed (`*`, `?`, or a list that covers the whole range). */
  readonly any: boolean;
  readonly values: readonly number[];
}

export interface ParsedCron {
  readonly seconds: readonly number[];
  readonly minutes: readonly number[];
  readonly hours: readonly number[];
  readonly daysOfMonth: CronField;
  readonly months: CronField;
  /** Quartz numbering, 1 = Sunday. */
  readonly daysOfWeek: CronField;
  /** The optional seventh field, `*` when absent. */
  readonly year: string;
}

interface FieldSpec {
  readonly min: number;
  readonly max: number;
  readonly names?: readonly string[];
}

const SPECS = {
  seconds: { min: 0, max: 59 },
  minutes: { min: 0, max: 59 },
  hours: { min: 0, max: 23 },
  daysOfMonth: { min: 1, max: 31 },
  months: { min: 1, max: 12, names: ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'] },
  daysOfWeek: { min: 1, max: 7, names: ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'] },
} as const satisfies Record<string, FieldSpec>;

function parseValue(token: string, spec: FieldSpec): number | null {
  if (spec.names) {
    const index = spec.names.indexOf(token.toUpperCase());
    if (index >= 0) {
      return index + spec.min;
    }
  }
  if (!/^\d+$/.test(token)) {
    return null;
  }
  const value = Number(token);
  return value >= spec.min && value <= spec.max ? value : null;
}

function range(from: number, to: number, step = 1): number[] {
  const out: number[] = [];
  for (let value = from; value <= to; value += step) {
    out.push(value);
  }
  return out;
}

function parseItem(item: string, spec: FieldSpec): number[] | null {
  const [base, stepText, ...extra] = item.split('/');
  if (extra.length > 0 || base === '') {
    return null;
  }
  let step = 1;
  if (stepText !== undefined) {
    if (!/^\d+$/.test(stepText) || Number(stepText) < 1) {
      return null;
    }
    step = Number(stepText);
  }
  if (base === '*' || base === '?') {
    return range(spec.min, spec.max, step);
  }
  const bounds = base.split('-');
  if (bounds.length === 2) {
    const from = parseValue(bounds[0], spec);
    const to = parseValue(bounds[1], spec);
    return from !== null && to !== null && from <= to ? range(from, to, step) : null;
  }
  const single = parseValue(base, spec);
  if (single === null) {
    return null;
  }
  return stepText === undefined ? [single] : range(single, spec.max, step);
}

function parseField(text: string, spec: FieldSpec): CronField | null {
  const values = new Set<number>();
  for (const item of text.split(',')) {
    const parsed = parseItem(item, spec);
    if (!parsed) {
      return null;
    }
    parsed.forEach((v) => values.add(v));
  }
  const sorted = [...values].sort((a, b) => a - b);
  return { any: text === '*' || text === '?' || sorted.length === spec.max - spec.min + 1, values: sorted };
}

/** Parses a Quartz cron expression, or returns `null` if it is malformed or uses unsupported syntax. */
export function parseCron(expression: string): ParsedCron | null {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 6 && fields.length !== 7) {
    return null;
  }
  const seconds = parseField(fields[0], SPECS.seconds);
  const minutes = parseField(fields[1], SPECS.minutes);
  const hours = parseField(fields[2], SPECS.hours);
  const daysOfMonth = parseField(fields[3], SPECS.daysOfMonth);
  const months = parseField(fields[4], SPECS.months);
  const daysOfWeek = parseField(fields[5], SPECS.daysOfWeek);
  if (!seconds || !minutes || !hours || !daysOfMonth || !months || !daysOfWeek) {
    return null;
  }
  return {
    seconds: seconds.values,
    minutes: minutes.values,
    hours: hours.values,
    daysOfMonth,
    months,
    daysOfWeek,
    year: fields[6] ?? '*',
  };
}

/** True if the schedule can fire every day of the week and month. */
export function firesDaily(cron: ParsedCron): boolean {
  return cron.daysOfMonth.any && cron.daysOfWeek.any && cron.months.any && (cron.year === '*' || cron.year === '?');
}

/**
 * Hours of the day (0-23) in `to` in which the schedule fires, given it runs in
 * `from`. Offsets are those in force at `at`. A schedule counts once per hour
 * however many times it fires within it.
 */
export function cronHourBuckets(cron: ParsedCron, from: Zone, to: Zone, at: Date | number): number[] {
  const buckets = new Set<number>();
  const minutes = cron.minutes.length > 0 ? cron.minutes : [0];
  for (const hour of cron.hours) {
    for (const minute of minutes) {
      const converted = convertMinuteOfDay(hour * 60 + minute, from, to, at);
      buckets.add(Math.floor(converted / 60));
    }
  }
  return [...buckets].sort((a, b) => a - b);
}

export interface TimeOfDay {
  readonly hour: number;
  readonly minute: number;
}

/** What the schedule editor offers. `dayOfWeek` is 0 = Sunday ... 6 = Saturday. */
export type SchedulePreset =
  | { readonly kind: 'daily'; readonly time: TimeOfDay }
  | { readonly kind: 'weekly'; readonly dayOfWeek: number; readonly time: TimeOfDay }
  | { readonly kind: 'monthly'; readonly dayOfMonth: number; readonly time: TimeOfDay };

export type CronDescription = SchedulePreset | { readonly kind: 'custom'; readonly cron: string };

export const MAX_MONTHLY_DAY = 28;

/** The preset an expression is equivalent to, or `null` if it matches none (multiple times a day, ranges, ...). */
export function detectPreset(expression: string): SchedulePreset | null {
  const cron = parseCron(expression);
  if (!cron || cron.seconds.length !== 1 || cron.seconds[0] !== 0 || cron.minutes.length !== 1 || cron.hours.length !== 1) {
    return null;
  }
  if (!cron.months.any || (cron.year !== '*' && cron.year !== '?')) {
    return null;
  }
  const time = { hour: cron.hours[0], minute: cron.minutes[0] };
  const { daysOfMonth, daysOfWeek } = cron;
  if (daysOfMonth.any && daysOfWeek.any) {
    return { kind: 'daily', time };
  }
  if (daysOfMonth.any && daysOfWeek.values.length === 1) {
    return { kind: 'weekly', dayOfWeek: daysOfWeek.values[0] - 1, time };
  }
  if (daysOfWeek.any && daysOfMonth.values.length === 1 && daysOfMonth.values[0] <= MAX_MONTHLY_DAY) {
    return { kind: 'monthly', dayOfMonth: daysOfMonth.values[0], time };
  }
  return null;
}

export function describeCron(expression: string): CronDescription {
  return detectPreset(expression) ?? { kind: 'custom', cron: expression };
}

/** The 6-field Quartz expression for a preset. Weekly uses the documented numeric days (1 = Sunday). */
export function buildCron(preset: SchedulePreset): string {
  const { hour, minute } = preset.time;
  switch (preset.kind) {
    case 'daily':
      return `0 ${minute} ${hour} * * ?`;
    case 'weekly':
      return `0 ${minute} ${hour} ? * ${preset.dayOfWeek + 1}`;
    case 'monthly':
      return `0 ${minute} ${hour} ${preset.dayOfMonth} * ?`;
  }
}

/** `HH:mm`, 24-hour. */
export function formatTime(time: TimeOfDay): string {
  return `${String(time.hour).padStart(2, '0')}:${String(time.minute).padStart(2, '0')}`;
}

/** Reads `HH:mm`; returns `null` for anything else. */
export function parseTime(text: string): TimeOfDay | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(text.trim());
  if (!match) {
    return null;
  }
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return hour <= 23 && minute <= 59 ? { hour, minute } : null;
}

export function weekdayName(dayOfWeek: number, locale?: string): string {
  // 2023-01-01 was a Sunday.
  return new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2023, 0, 1 + dayOfWeek)));
}

export type Translator = (key: string, params?: Record<string, string | number>) => string;

/**
 * Friendly text for a cron expression, such as "Weekly on Monday at 06:00". An
 * expression that matches no preset reads "Custom schedule".
 */
export function formatCron(expression: string, translate: Translator, locale?: string): string {
  const description = describeCron(expression);
  switch (description.kind) {
    case 'daily':
      return translate('schedules.cron.daily', { time: formatTime(description.time) });
    case 'weekly':
      return translate('schedules.cron.weekly', { day: weekdayName(description.dayOfWeek, locale), time: formatTime(description.time) });
    case 'monthly':
      return translate('schedules.cron.monthly', { day: description.dayOfMonth, time: formatTime(description.time) });
    case 'custom':
      return translate('schedules.cron.custom');
  }
}
