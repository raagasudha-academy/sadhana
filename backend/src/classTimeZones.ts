/** Class schedule time zones. Most classes use UK time; two Sruti classes stay on India time. */
import type { ScheduleRecord } from './scheduleModel.ts';

export type ClassTimeZone = 'Europe/London' | 'Asia/Kolkata';
const INDIA_TIME_CLASSES = new Set([
  'vedic chanting atp adult group 1',
  'vedic chanting mysore adult group',
]);
const INDIA_CLASS_TIME = {
  timezone: 'Asia/Kolkata' as const,
  startTime: '16:00',
  endTime: '17:00',
};

export function classTimeZoneForName(name: unknown): ClassTimeZone {
  const key = String(name || '')
    .normalize('NFKC')
    .toLocaleLowerCase('en-GB')
    .replace(/[–—-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return INDIA_TIME_CLASSES.has(key) ? 'Asia/Kolkata' : 'Europe/London';
}

export function classTimeZone(record: Pick<ScheduleRecord, 'name' | 'timezone'>): ClassTimeZone {
  return record.timezone === 'Asia/Kolkata' || classTimeZoneForName(record.name) === 'Asia/Kolkata'
    ? 'Asia/Kolkata'
    : 'Europe/London';
}

export function indiaClassTimeDefaults(name: unknown) {
  return INDIA_TIME_CLASSES.has(
    String(name || '')
      .normalize('NFKC')
      .toLocaleLowerCase('en-GB')
      .replace(/[–—-]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim(),
  )
    ? INDIA_CLASS_TIME
    : undefined;
}

export function classTimeZoneLabel(timeZone: ClassTimeZone, date?: string) {
  if (timeZone === 'Asia/Kolkata') return 'IST';
  if (date) {
    const label = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      timeZoneName: 'short',
    }).format(new Date(`${date}T12:00:00Z`));
    const zone = label.match(/\b(GMT|BST)\b/)?.[1];
    if (zone) return zone;
  }
  return 'UK time';
}

function zonedParts(instant: number, timeZone: ClassTimeZone) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(instant));
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  return {
    year: get('year'),
    month: get('month'),
    day: get('day'),
    hour: get('hour'),
    minute: get('minute'),
  };
}

function offsetAt(instant: number, timeZone: ClassTimeZone) {
  const local = zonedParts(instant, timeZone);
  return Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute) - instant;
}

/** Convert a date and wall-clock time in the class timezone to a unique UTC instant. */
export function classWallTimeToUtc(date: string, time: string, timeZone: ClassTimeZone): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))
    throw new Error('Invalid class date or time.');
  const [year, month, day] = date.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  const wallTime = Date.UTC(year, month - 1, day, hour, minute);
  const offsets = new Set(
    [-36, -24, -12, 0, 12, 24, 36].map((hours) => offsetAt(wallTime + hours * 3_600_000, timeZone)),
  );
  const matches = [...offsets]
    .map((offset) => wallTime - offset)
    .filter((candidate) => {
      const actual = zonedParts(candidate, timeZone);
      return (
        actual.year === year &&
        actual.month === month &&
        actual.day === day &&
        actual.hour === hour &&
        actual.minute === minute
      );
    });
  const unique = [...new Set(matches)];
  if (unique.length !== 1)
    throw new Error(
      unique.length
        ? 'Ambiguous class time due to a clock change.'
        : 'Class time does not exist due to a clock change.',
    );
  return unique[0];
}
