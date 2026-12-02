import {
  UTC_ZONE,
  convertMinuteOfDay,
  fixedZone,
  formatInstant,
  hourInZone,
  ianaZone,
  isValidTimeZone,
  parseGmtOffset,
  resolveDisplayZone,
  zoneLabel,
  zoneOffsetMinutes,
} from './time-zone';

const WINTER = Date.UTC(2026, 0, 15, 12);
const SUMMER = Date.UTC(2026, 6, 15, 12);

describe('zoneOffsetMinutes', () => {
  it('follows DST for IANA zones', () => {
    const toronto = ianaZone('America/Toronto');
    expect(zoneOffsetMinutes(toronto, WINTER)).toBe(-300);
    expect(zoneOffsetMinutes(toronto, SUMMER)).toBe(-240);
  });

  it('handles UTC, half-hour zones and fixed offsets', () => {
    expect(zoneOffsetMinutes(UTC_ZONE, WINTER)).toBe(0);
    expect(zoneOffsetMinutes(ianaZone('Asia/Kolkata'), WINTER)).toBe(330);
    expect(zoneOffsetMinutes(ianaZone('America/Sao_Paulo'), SUMMER)).toBe(-180);
    expect(zoneOffsetMinutes(fixedZone(-300), SUMMER)).toBe(-300);
  });
});

describe('parseGmtOffset', () => {
  it('reads the formats a cluster may report', () => {
    expect(parseGmtOffset('-5')).toBe(-300);
    expect(parseGmtOffset('+5.5')).toBe(330);
    expect(parseGmtOffset(2)).toBe(120);
    expect(parseGmtOffset('GMT-5')).toBe(-300);
    expect(parseGmtOffset('UTC+05:30')).toBe(330);
    expect(parseGmtOffset('-0530')).toBe(-330);
    expect(parseGmtOffset('0')).toBe(0);
  });

  it('returns undefined for anything unreadable', () => {
    for (const bad of [undefined, null, '', 'abc', '99', '+15', '5:75', {}, Number.NaN, 20]) {
      expect(parseGmtOffset(bad), String(bad)).toBeUndefined();
    }
  });
});

describe('resolveDisplayZone', () => {
  it('resolves the three modes', () => {
    expect(resolveDisplayZone('utc', 'America/Toronto', 'Europe/Paris')).toEqual({ zone: UTC_ZONE, fellBack: false });
    expect(resolveDisplayZone('local', 'America/Toronto', 'Europe/Paris')).toEqual({ zone: ianaZone('Europe/Paris'), fellBack: false });
    expect(resolveDisplayZone('tenant', 'America/Toronto', 'Europe/Paris')).toEqual({ zone: ianaZone('America/Toronto'), fellBack: false });
  });

  it('falls back to the local zone when the tenant zone is unknown or invalid', () => {
    expect(resolveDisplayZone('tenant', null, 'Europe/Paris')).toEqual({ zone: ianaZone('Europe/Paris'), fellBack: true });
    expect(resolveDisplayZone('tenant', 'Not/AZone', 'Europe/Paris').fellBack).toBe(true);
  });

  it('validates zone names', () => {
    expect(isValidTimeZone('America/Toronto')).toBe(true);
    expect(isValidTimeZone('Not/AZone')).toBe(false);
    expect(isValidTimeZone(undefined)).toBe(false);
  });
});

describe('conversion', () => {
  it('reads the hour of an instant in a zone', () => {
    const at = Date.UTC(2026, 0, 15, 23, 30);
    expect(hourInZone(at, UTC_ZONE)).toBe(23);
    expect(hourInZone(at, ianaZone('America/Toronto'))).toBe(18);
    expect(hourInZone(at, fixedZone(330))).toBe(5);
  });

  it('converts a wall-clock time between zones and wraps the day', () => {
    expect(convertMinuteOfDay(6 * 60, ianaZone('America/Toronto'), UTC_ZONE, WINTER)).toBe(11 * 60);
    expect(convertMinuteOfDay(6 * 60, ianaZone('America/Toronto'), UTC_ZONE, SUMMER)).toBe(10 * 60);
    expect(convertMinuteOfDay(23 * 60, UTC_ZONE, fixedZone(120), WINTER)).toBe(60);
    expect(convertMinuteOfDay(60, UTC_ZONE, fixedZone(-120), WINTER)).toBe(23 * 60);
  });
});

describe('labels and formatting', () => {
  it('labels fixed offsets', () => {
    expect(zoneLabel(fixedZone(-300))).toBe('GMT-05:00');
    expect(zoneLabel(fixedZone(330))).toBe('GMT+05:30');
    expect(zoneLabel(ianaZone('Europe/Paris'))).toBe('Europe/Paris');
  });

  it('formats an instant in the zone', () => {
    const at = '2026-01-15T23:30:00Z';
    expect(formatInstant(at, UTC_ZONE, 'en-GB')).toContain('23:30');
    expect(formatInstant(at, ianaZone('America/Toronto'), 'en-GB')).toContain('18:30');
    expect(formatInstant(at, fixedZone(330), 'en-GB')).toContain('05:00');
    expect(formatInstant('not a date', UTC_ZONE)).toBe('');
  });
});
