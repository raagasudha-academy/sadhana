type CalendarFilterKind = 'class' | 'event';

type CalendarFilterSelection = [CalendarFilterKind, string, string];

type CalendarFilterRecord = {
  institution?: string;
  recordType?: string;
  classId?: string;
  recordId?: string;
};

export function calendarFilterValue(
  kind: CalendarFilterKind,
  institution: string,
  id: string,
): string {
  return JSON.stringify([kind, institution, id] satisfies CalendarFilterSelection);
}

function parseCalendarFilter(value: string): CalendarFilterSelection | null {
  if (!value) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    if (
      Array.isArray(parsed) &&
      parsed.length === 3 &&
      (parsed[0] === 'class' || parsed[0] === 'event') &&
      typeof parsed[1] === 'string' &&
      typeof parsed[2] === 'string'
    )
      return parsed as CalendarFilterSelection;
  } catch {
    // Ignore stale or malformed filter values and show the full calendar.
  }
  return null;
}

export function matchesCalendarFilter(record: CalendarFilterRecord, value: string): boolean {
  const selection = parseCalendarFilter(value);
  if (!selection) return true;

  const [kind, institution, id] = selection;
  if (record.institution !== institution) return false;
  return kind === 'class'
    ? record.classId === id
    : record.recordType === 'special-event' && record.recordId === id;
}
