import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import TeacherManagement from '../../../src/TeacherManagement';
import type { CloudSession } from '../../../src/CloudAuth';

afterEach(cleanup);
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const change = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
function fixture(role = 'admin') {
  const teachers: any[] = [
    {
      id: 'teacher-1',
      displayName: 'Anita Rao',
      institutions: ['sruti'],
      subjects: ['Vedic Chanting'],
      aliases: [],
      cognitoSub: 'teacher-sub',
      active: true,
      version: 3,
    },
    {
      id: 'teacher-2',
      displayName: 'Maya Rao',
      institutions: ['sruti'],
      subjects: ['Vedanta'],
      aliases: [],
      active: false,
      version: 1,
    },
  ];
  const api = {
    listTeachers: vi.fn(async () => ({ records: teachers })),
    createTeacher: vi.fn(async () => ({})),
    updateTeacher: vi.fn(async () => ({})),
    updateTeacherLifecycle: vi.fn(async () => ({})),
    linkTeacherAccount: vi.fn(async () => ({})),
  };
  return {
    teachers,
    api,
    cloud: { staff: { role, institutions: ['sruti'] }, api } as unknown as CloudSession,
  };
}

test('registers and edits a teacher within the administrator academy scope', async () => {
  const f = fixture();
  render(<TeacherManagement cloud={f.cloud} workspace="sruti" />);
  await screen.findByText('Anita Rao');
  click('Register Teacher');
  change('Full Name (without title)', 'New Teacher');
  change(/Link to existing Sadhana login/, 'new-teacher-sub');
  fireEvent.click(screen.getByLabelText('Carnatic Music'));
  change(/Known Name Aliases/, 'New T, Teacher N');
  click('Save Teacher');
  await screen.findByText('Teacher registered successfully.');
  expect(f.api.createTeacher).toHaveBeenCalledWith(
    'sruti',
    expect.objectContaining({
      displayName: 'New Teacher',
      cognitoSub: 'new-teacher-sub',
      subjects: ['Vedic Chanting', 'Carnatic Music'],
      aliases: ['New T', 'Teacher N'],
    }),
  );
  click('Edit Anita Rao');
  change('Full Name (without title)', 'Anita R Rao');
  f.api.updateTeacher.mockRejectedValueOnce(new Error('Version conflict'));
  click('Save Teacher');
  await screen.findByRole('alert');
  click('Save Teacher');
  await screen.findByText('Teacher profile updated.');
  expect(f.api.updateTeacher).toHaveBeenLastCalledWith(
    'sruti',
    'teacher-1',
    expect.objectContaining({ displayName: 'Anita R Rao' }),
    3,
  );
}, 30000);

test('verifies account linking and confirms archive before changing a teacher', async () => {
  const f = fixture();
  render(<TeacherManagement cloud={f.cloud} workspace="sruti" />);
  await screen.findByText('Maya Rao');
  click('Link login');
  let dialog = screen.getByRole('dialog', { name: 'Link Sadhana login' });
  const submit = within(dialog).getByRole('button', {
    name: 'Verify and link login',
  }) as HTMLButtonElement;
  expect(submit.disabled).toBe(true);
  fireEvent.change(within(dialog).getByLabelText('Cognito sub *'), {
    target: { value: 'maya-sub' },
  });
  fireEvent.change(within(dialog).getByLabelText(/Type the teacher’s full name/), {
    target: { value: 'Maya Rao' },
  });
  fireEvent.click(within(dialog).getByLabelText(/I verified/));
  fireEvent.click(submit);
  await screen.findByText('Sadhana login linked to Maya Rao.');
  expect(f.api.linkTeacherAccount).toHaveBeenCalledWith('sruti', 'teacher-2', {
    cognitoSub: 'maya-sub',
    expectedVersion: 1,
    confirmTeacherName: 'Maya Rao',
    identityVerified: true,
  });
  click('Archive Anita Rao');
  dialog = screen.getByRole('alertdialog', { name: 'Archive teacher?' });
  expect(f.api.updateTeacherLifecycle).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Archive teacher' }));
  await vi.waitFor(() =>
    expect(f.api.updateTeacherLifecycle).toHaveBeenCalledWith('sruti', 'teacher-1', false, 3),
  );
}, 30000);

test('read-only staff cannot modify teacher profiles', async () => {
  const f = fixture('teacher');
  render(<TeacherManagement cloud={f.cloud} workspace="sruti" readOnly />);
  await screen.findByText('Anita Rao');
  expect(screen.queryByRole('button', { name: 'Register Teacher' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Edit Anita Rao' })).toBeNull();
}, 30000);
