import { describe, expect, it } from 'vitest';
import { calendarFilterValue, matchesCalendarFilter } from '../../../src/app/calendarFilter';

describe('calendar class and event filter', () => {
  it('filters class sessions by academy and master class ID', () => {
    const filter = calendarFilterValue('class', 'sruti', 'CLASS-1');

    expect(
      matchesCalendarFilter(
        { institution: 'sruti', recordType: 'class-session', classId: 'CLASS-1' },
        filter,
      ),
    ).toBe(true);
    expect(
      matchesCalendarFilter(
        { institution: 'raaga', recordType: 'class-session', classId: 'CLASS-1' },
        filter,
      ),
    ).toBe(false);
  });

  it('filters event records by academy and event ID', () => {
    const filter = calendarFilterValue('event', 'shared', 'EVT-HANUMAN');

    expect(
      matchesCalendarFilter(
        {
          institution: 'shared',
          recordType: 'special-event',
          recordId: 'EVT-HANUMAN',
        },
        filter,
      ),
    ).toBe(true);
    expect(
      matchesCalendarFilter(
        { institution: 'shared', recordType: 'special-event', recordId: 'EVT-OTHER' },
        filter,
      ),
    ).toBe(false);
    expect(
      matchesCalendarFilter(
        { institution: 'shared', recordType: 'class-session', recordId: 'EVT-HANUMAN' },
        filter,
      ),
    ).toBe(false);
  });

  it('shows all calendar entries for the All classes & events option', () => {
    expect(matchesCalendarFilter({ recordType: 'special-event' }, '')).toBe(true);
  });
});
