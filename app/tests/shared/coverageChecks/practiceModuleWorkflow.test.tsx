import { useState } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import PracticeModule from '../../../src/PracticeModule';
import { ukISODate } from '../../../src/registry';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const today = ukISODate();
const members = [
  { id: 's1', name: 'Test Learner' },
  { id: 's2', name: 'Other Learner' },
];
const classes = [
  { id: 'c1', institution: 'sruti', name: 'Chanting', day: 0, startDate: '2020-01-01' },
  { id: 'c2', institution: 'raaga', name: 'Music', day: 1, startDate: '2020-01-01' },
];
const enrolments = [
  { studentId: 's1', classId: 'c1', institution: 'sruti', startDate: '2020-01-01' },
  { studentId: 's2', classId: 'c2', institution: 'raaga', startDate: '2020-01-01' },
];
const original = {
  id: 'P-0001',
  studentId: 's1',
  institution: 'sruti',
  date: today,
  didPractice: true,
  minutes: 15,
  comments: 'Warm-up',
  source: 'student',
  status: 'Active',
  history: [],
};
function Harness({
  initial = [],
  teacherMode = false,
}: {
  initial?: any[];
  teacherMode?: boolean;
}) {
  const [logs, setLogs] = useState(initial);
  return (
    <PracticeModule
      workspace="sruti"
      teacherMode={teacherMode}
      members={members}
      enrolments={enrolments}
      classes={classes}
      logs={logs}
      setLogs={setLogs}
    />
  );
}
const change = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

test('records, corrects and voids practice with an audit trail', () => {
  render(<Harness />);
  expect(screen.queryByText('Other Learner')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Record practice' }));
  change('Student *', 's1');
  change('Minutes *', '25');
  change(/Practice comments/, 'Scales');
  change(/Reason for backdated/, 'Recorded on request');
  fireEvent.click(screen.getByRole('button', { name: 'Save practice entry' }));
  expect(screen.getByRole('status').textContent).toContain('Practice record added');
  expect(screen.getByText('Scales')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Correct' }));
  change('Minutes *', '30');
  change(/Reason for correction/, 'Correct duration');
  fireEvent.click(screen.getByRole('button', { name: 'Save correction' }));
  expect(screen.getByRole('status').textContent).toContain('corrected');
  fireEvent.click(screen.getByRole('button', { name: 'Show audit details' }));
  expect(screen.getByText(/Previous: 25 min/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Void' }));
  const dialog = screen.getByRole('dialog');
  expect(
    (within(dialog).getByRole('button', { name: 'Void entry' }) as HTMLButtonElement).disabled,
  ).toBe(true);
  fireEvent.change(within(dialog).getByLabelText(/Reason for voiding/), {
    target: { value: 'Duplicate' },
  });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Void entry' }));
  expect(screen.getByRole('status').textContent).toContain('voided');
  expect(screen.getByText(/Voided ·/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Correct' })).toBeNull();
});

test('rejects duplicate active records and restricts teacher controls', () => {
  const view = render(<Harness initial={[original]} />);
  fireEvent.click(screen.getByRole('button', { name: 'Record practice' }));
  change('Student *', 's1');
  change(/Reason for backdated/, 'Requested');
  fireEvent.click(screen.getByRole('button', { name: 'Save practice entry' }));
  expect(screen.getByRole('status').textContent).toContain('active entry already exists');
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  view.rerender(<Harness initial={[original]} teacherMode />);
  expect(screen.queryByRole('button', { name: 'Record practice' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Correct' })).toBeNull();
  expect(screen.getByText(/No students are enrolled/)).toBeTruthy();
});

test('filters reporting dates and exports the selected academy report', () => {
  const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  const print = vi.spyOn(window, 'print').mockImplementation(() => {});
  render(<Harness initial={[original]} />);
  change('Period', 'week');
  change('From', '2020-01-01');
  expect((screen.getByLabelText('Period') as HTMLSelectElement).value).toBe('custom');
  fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
  expect(create).toHaveBeenCalledWith(expect.any(Blob));
  expect(revoke).toHaveBeenCalledWith('blob:test');
  expect(click).toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Print / Save PDF' }));
  expect(print).toHaveBeenCalled();
});
