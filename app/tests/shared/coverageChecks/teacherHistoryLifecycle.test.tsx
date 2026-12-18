import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import TeacherWorkspace from '../../../src/TeacherWorkspace';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const change = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
function fixture() {
  let notes = [{ id: 'n1', classId: 'c1', date: '2026-12-10', note: 'First takeaway', version: 2 }];
  const api = {
    listOperations: vi.fn(async (kind: string) => ({
      records:
        kind === 'student'
          ? [
              { id: 's1', name: 'Student One', rollNumber: 'SR-001' },
              { id: 's2', name: 'Student Two', rollNumber: 'SR-002' },
            ]
          : kind === 'enrolment'
            ? [
                { id: 'e1', classId: 'c1', studentId: 's1', startDate: '2020-01-01' },
                { id: 'e2', classId: 'c1', studentId: 's2', startDate: '2020-01-01' },
              ]
            : kind === 'attendance'
              ? [
                  { id: 'a1', sessionId: 'session1', studentId: 's1', status: 'present' },
                  { id: 'a2', sessionId: 'session2', studentId: 's2', status: 'absent' },
                ]
              : kind === 'class-note'
                ? notes
                : [],
    })),
    listSchedule: vi.fn(async () => ({
      records: [
        { id: 'c1', recordType: 'class', name: 'Chanting' },
        { id: 'session1', recordType: 'class-session', classId: 'c1', date: '2026-12-10' },
        { id: 'session2', recordType: 'class-session', classId: 'c1', date: '2026-12-11' },
      ],
    })),
    listSwaraMitraPreferences: vi.fn(async () => ({ records: [] })),
    updateOperation: vi.fn(async (_kind: string, _inst: string, _id: string, data: any) => {
      notes = [{ ...notes[0], ...data, version: 3 }];
    }),
    createOperation: vi.fn(async (_kind: string, _inst: string, data: any) => {
      notes.push({ ...data, id: 'n2', version: 1 });
    }),
  };
  return { api, cloud: { api, staff: { role: 'teacher', institutions: ['sruti'] } } as any };
}
test('filters teacher attendance history by date and learner', async () => {
  const { cloud } = fixture();
  render(<TeacherWorkspace cloud={cloud} workspace="sruti" />);
  await screen.findByText('Student One');
  click('History');
  await screen.findByText('present');
  expect(screen.getByText('absent')).toBeTruthy();
  change('Period', 'custom');
  change('From', '2026-12-11');
  change('To', '2026-12-12');
  expect(screen.queryByText('present')).toBeNull();
  expect(screen.getByText('absent')).toBeTruthy();
  change('Student', 's1');
  expect(screen.getByText('No attendance marks match this filter.')).toBeTruthy();
}, 30000);
test('edits and creates class notes with versioned writes, recovering from a conflict', async () => {
  const { api, cloud } = fixture();
  render(<TeacherWorkspace cloud={cloud} workspace="sruti" initialArea="classNotes" />);
  await screen.findByText('First takeaway');
  click('Edit');
  change('Notes', 'Updated takeaway');
  api.updateOperation.mockRejectedValueOnce(Error('Version changed'));
  click('Update note');
  await screen.findByRole('alert');
  click('Update note');
  await screen.findAllByText('Class note updated.');
  expect(api.updateOperation).toHaveBeenLastCalledWith(
    'class-note',
    'sruti',
    'n1',
    { classId: 'c1', date: '2026-12-10', note: 'Updated takeaway' },
    2,
  );
  change('Date', '2026-12-11');
  change('Notes', 'Next takeaway');
  click('Save class note');
  await screen.findByText('Next takeaway');
  expect(api.createOperation).toHaveBeenCalledWith('class-note', 'sruti', {
    classId: 'c1',
    date: '2026-12-11',
    note: 'Next takeaway',
  });
}, 30000);
