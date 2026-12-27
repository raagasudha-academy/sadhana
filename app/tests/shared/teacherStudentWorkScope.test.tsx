import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import AdminStudentWork from '../../src/AdminStudentWork';
import type { CloudSession } from '../../src/CloudAuth';

vi.mock('../../src/TeacherWorkspace', () => ({ default: () => null }));
afterEach(cleanup);

test('teacher homework requests only verified master assignments', async () => {
  const api = {
    myTeacherIdentity: vi.fn(async () => ({ linked: true, teacherId: 'teacher-2' })),
    myTeacherClasses: vi.fn(async () => ({
      records: [{ id: 'CLASS-DURHAM', name: 'Carnatic Vocal — Durham', recordType: 'class' }],
    })),
    listSchedule: vi.fn(async () => ({
      records: [
        {
          id: 'CLASS-ONLINE',
          name: 'Online Beginners',
          recordType: 'class',
          teacherId: 'teacher-2',
        },
      ],
    })),
    listOperations: vi.fn(async () => ({ records: [] })),
    listClassHomework: vi.fn(async () => ({ records: [] })),
  };
  const cloud = { api } as unknown as CloudSession;
  render(<AdminStudentWork cloud={cloud} institution="raaga" teacherMode />);
  fireEvent.click(screen.getByRole('tab', { name: 'Homework' }));
  await waitFor(() => expect(api.listClassHomework).toHaveBeenCalledWith('raaga', 'CLASS-DURHAM'));
  expect(api.listClassHomework).toHaveBeenCalledTimes(1);
  expect(api.listSchedule).not.toHaveBeenCalled();
  expect(screen.queryByRole('option', { name: 'Online Beginners' })).toBeNull();
});
