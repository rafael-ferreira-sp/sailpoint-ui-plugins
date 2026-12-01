/**
 * Time zone helpers for the schedule views. Cron schedules run in the zone of the
 * source's execution environment, which is not always the zone the user wants to
 * read them in:
 * - SaaS sources run in the org time zone (an IANA name, follows DST).
 * - VA-connected sources run in the VA cluster's fixed GMT offset (no DST).
 */

export type Zone = { readonly kind: 'iana'; readonly id: string } | { readonly kind: 'fixed'; readonly offsetMinutes: number };

export type DisplayZoneMode = 'tenant' | 'local' | 'utc';

export const UTC_ZONE: Zone = { kind: 'iana', id: 'UTC' };

export const MINUTES_PER_DAY = 1440;

export const ianaZone = (id: string): Zone => ({ kind: 'iana', id });

export const fixedZone = (offsetMinutes: number): Zone => ({ kind: 'fixed', offsetMinutes });

const offsetFormatters = new Map<string, Intl.DateTimeFormat>();

function offsetFormatter(id: string): Intl.DateTimeFormat {
  let formatter = offsetFormatters.get(id);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: id,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    offsetFormatters.set(id, formatter);
  }
  return formatter;
}

export function isValidTimeZone(id: unknown): id is string {
  if (typeof id !== 'string' || id.trim() === '') {
    return false;
  }
  try {
    offsetFormatter(id);
    return true;
  } catch {
    return false;
  }
}

export function localTimeZoneId(): string {
  const id = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return isValidTimeZone(id) ? id : 'UTC';
}

/** Minutes the zone is ahead of UTC at the given instant (negative when behind). */
export function zoneOffsetMinutes(zone: Zone, at: Date | number): number {
  if (zone.kind === 'fixed') {
    return zone.offsetMinutes;
  }
  const ms = typeof at === 'number' ? at : at.getTime();
  const seconds = Math.floor(ms / 1000) * 1000;
  const parts: Record<string, number> = {};
  for (const part of offsetFormatter(zone.id).formatToParts(new Date(seconds))) {
    if (part.type !== 'literal') {
      parts[part.type] = Number(part.value);
    }
  }
  const asUtc = Date.UTC(parts['year'], parts['month'] - 1, parts['day'], parts['hour'] % 24, parts['minute'], parts['second']);
  return Math.round((asUtc - seconds) / 60_000);
}

/**
 * Reads a VA cluster `gmtOffset`: hours as a number or string (`-5`, `+5.5`), or
 * `GMT-5`, `UTC+05:30`, `-0530`. Returns minutes, or `undefined` if unreadable.
 */
export function parseGmtOffset(value: unknown): number | undefined {
  if (typeof value === 'number') {
    return Number.isFinite(value) && Math.abs(value) <= 14 ? Math.round(value * 60) : undefined;
  }
  if (typeof value !== 'string') {
    return undefined;
  }
  const text = value.trim().replace(/^(?:GMT|UTC)\s*/i, '');
  if (text === '') {
    return undefined;
  }
  const hours = Number(text);
  if (Number.isFinite(hours) && Math.abs(hours) <= 14) {
    return Math.round(hours * 60);
  }
  const match = /^([+-])?(\d{1,2}):?(\d{2})$/.exec(text);
  if (!match) {
    return undefined;
  }
  const minutes = Number(match[2]) * 60 + Number(match[3]);
  if (minutes > 14 * 60 || Number(match[3]) > 59) {
    return undefined;
  }
  return match[1] === '-' ? -minutes : minutes;
}

export interface ResolvedDisplayZone {
  readonly zone: Zone;
  /** The tenant zone was asked for but is not known, so the local zone is shown. */
  readonly fellBack: boolean;
}

export function resolveDisplayZone(
  mode: DisplayZoneMode,
  tenantTimeZone: string | null | undefined,
  localId = localTimeZoneId(),
): ResolvedDisplayZone {
  if (mode === 'utc') {
    return { zone: UTC_ZONE, fellBack: false };
  }
  if (mode === 'tenant') {
    return isValidTimeZone(tenantTimeZone)
      ? { zone: ianaZone(tenantTimeZone), fellBack: false }
      : { zone: ianaZone(localId), fellBack: true };
  }
  return { zone: ianaZone(localId), fellBack: false };
}

export function zoneLabel(zone: Zone): string {
  if (zone.kind === 'iana') {
    return zone.id;
  }
  const abs = Math.abs(zone.offsetMinutes);
  const hh = String(Math.floor(abs / 60)).padStart(2, '0');
  const mm = String(abs % 60).padStart(2, '0');
  return `GMT${zone.offsetMinutes < 0 ? '-' : '+'}${hh}:${mm}`;
}

const mod = (value: number, modulus: number): number => ((value % modulus) + modulus) % modulus;

/** Hour of day (0-23) of an instant, read in the zone. */
export function hourInZone(at: Date | number, zone: Zone): number {
  const ms = typeof at === 'number' ? at : at.getTime();
  const minuteOfDay = mod(Math.floor(ms / 60_000) + zoneOffsetMinutes(zone, ms), MINUTES_PER_DAY);
  return Math.floor(minuteOfDay / 60);
}

/**
 * Converts a wall-clock time (minutes after midnight) from one zone to another,
 * using the offsets in force at `at`. The result wraps within the day.
 */
export function convertMinuteOfDay(minuteOfDay: number, from: Zone, to: Zone, at: Date | number): number {
  return mod(minuteOfDay - zoneOffsetMinutes(from, at) + zoneOffsetMinutes(to, at), MINUTES_PER_DAY);
}

const dateFormatters = new Map<string, Intl.DateTimeFormat>();

/** Short date and time of an instant in the zone, e.g. `12/1/26, 4:05 PM`. */
export function formatInstant(at: Date | number | string, zone: Zone, locale?: string): string {
  const ms = typeof at === 'number' ? at : at instanceof Date ? at.getTime() : Date.parse(at);
  if (!Number.isFinite(ms)) {
    return '';
  }
  const timeZone = zone.kind === 'iana' ? zone.id : 'UTC';
  const shifted = zone.kind === 'fixed' ? ms + zone.offsetMinutes * 60_000 : ms;
  const key = `${locale ?? ''}|${timeZone}`;
  let formatter = dateFormatters.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short', timeZone });
    dateFormatters.set(key, formatter);
  }
  return formatter.format(new Date(shifted));
}
