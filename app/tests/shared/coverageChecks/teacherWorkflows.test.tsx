import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import TeacherWorkspace from '../../../src/TeacherWorkspace';
import type { CloudSession } from '../../../src/CloudAuth';

vi.mock('../../../src/app/SwaraMitraAudience', () => ({ SwaraMitraAudience: () => null }));
afterEach(cleanup);

test('teacher publishes homework and saves a class note for an assigned class', async () => {
  const notes: any[] = [];
  const assignments: any[] = [];
  const api = {
    listOperations: vi.fn(async (kind) => ({
      records:
        kind === 'enrolment'
          ? [{ id: 'e1', classId: 'CLASS-ONE1', studentId: 's1', startDate: '2020-01-01' }]
          : kind === 'class-note'
            ? notes
            : kind === 'student'
              ? [{ id: 's1', name: 'Student One' }]
              : [],
    })),
    listSchedule: vi.fn(async () => ({
      records: [{ id: 'CLASS-ONE1', recordType: 'class', name: 'Chanting' }],
    })),
    listSwaraMitraPreferences: vi.fn(async () => ({ records: [] })),
    listClassHomework: vi.fn(async () => ({ records: assignments })),
    publishClassHomework: vi.fn(async (_inst, classId, title, instructions, dueDate) => {
      const record = { id: 'hw1', classId, title, instructions, dueDate, version: 1 };
      assignments.push(record);
      return { record };
    }),
    createOperation: vi.fn(async (_kind, _inst, data) => {
      notes.push({ ...data, id: 'n1', version: 1 });
    }),
  };
  const cloud = {
    api,
    staff: { role: 'teacher', institutions: ['sruti'] },
  } as unknown as CloudSession;
  render(<TeacherWorkspace cloud={cloud} workspace="sruti" initialArea="homework" />);
  const title = await screen.findByLabelText('Assignment title');
  fireEvent.change(title, { target: { value: 'Chant practice' } });
  fireEvent.change(screen.getByLabelText('Due date'), { target: { value: '2099-01-10' } });
  fireEvent.change(screen.getByLabelText('Instructions'), {
    target: { value: 'Read the first verse' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Publish homework' }));
  await screen.findByText(/Homework published/);
  expect(api.publishClassHomework).toHaveBeenCalledWith(
    'sruti',
    'CLASS-ONE1',
    'Chant practice',
    'Read the first verse',
    '2099-01-10',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Class Notes' }));
  fireEvent.change(await screen.findByLabelText('Notes'), {
    target: { value: ' Revise verse one ' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save class note' }));
  await screen.findAllByText('Class note saved.');
  expect(api.createOperation).toHaveBeenCalledWith(
    'class-note',
    'sruti',
    expect.objectContaining({
      classId: 'CLASS-ONE1',
      note: 'Revise verse one',
    }),
  );
});
