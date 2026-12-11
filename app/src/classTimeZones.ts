export type ClassTimeZone = 'Europe/London' | 'Asia/Kolkata';
const INDIA_TIME_CLASSES = new Set([
  'vedic chanting atp adult group 1',
  'vedic chanting mysore adult group',
]);

export function classTimeZoneForName(name: unknown): ClassTimeZone {
  const key = String(name || '')
    .normalize('NFKC')
    .toLocaleLowerCase('en-GB')
    .replace(/[–—-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return INDIA_TIME_CLASSES.has(key) ? 'Asia/Kolkata' : 'Europe/London';
}

export function classTimeZone(record: any): ClassTimeZone {
  return record?.timezone === 'Asia/Kolkata' ||
    classTimeZoneForName(record?.name) === 'Asia/Kolkata'
    ? 'Asia/Kolkata'
    : 'Europe/London';
}

export function classTimeZoneLabel(timeZone: ClassTimeZone, date?: string) {
  if (timeZone === 'Asia/Kolkata') return 'IST · India time';
  if (date) {
    const value = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      timeZoneName: 'short',
    }).format(new Date(`${date}T12:00:00Z`));
    const zone = value.match(/\b(GMT|BST)\b/)?.[1];
    if (zone) return `UK time · ${zone}`;
  }
  return 'UK time · GMT/BST';
}

export function ukCalendarTime(date: string, time: string, timeZone: ClassTimeZone) {
  if (timeZone === 'Europe/London') return { dateISO: date, time };
  const [year, month, day] = date.split('-').map(Number);
  const [hour, minute] = time.split(':').map(Number);
  const instant = new Date(Date.UTC(year, month - 1, day, hour, minute) - 330 * 60_000);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(instant);
  const get = (type: string) => parts.find((part) => part.type === type)?.value || '';
  return {
    dateISO: `${get('year')}-${get('month')}-${get('day')}`,
    time: `${get('hour')}:${get('minute')}`,
  };
}
