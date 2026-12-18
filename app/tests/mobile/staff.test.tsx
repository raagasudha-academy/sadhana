import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import {
  MobileStaff,
  mobileStaffRoles,
  staffClasses,
  staffSessions,
  staffSessionInstant,
} from '../../src/mobile/MobileStaff';
import { MobileAccount, MobileSignIn } from '../../src/mobile/MobileAuthUI';
import { previewStaff } from '../../src/mobile/previewStaff';

afterEach(cleanup);

describe('mobile staff workspaces', () => {
  it('uses only verified academy-specific roles', () => {
    const { staff } = previewStaff('teacher');
    expect(
      mobileStaffRoles({
        ...staff,
        role: 'admin',
        adminInstitutions: ['sruti'],
        teacherInstitutions: ['raaga'],
      }),
    ).toEqual([
      { role: 'admin', institutions: ['sruti'] },
      { role: 'teacher', institutions: ['raaga'] },
    ]);
    expect(
      mobileStaffRoles({ ...staff, role: 'admin', adminInstitutions: [], teacherInstitutions: [] }),
    ).toEqual([]);
  });
  it('limits teachers to their own classes and enrolled students', async () => {
    const { api, staff } = previewStaff('teacher');
    const schedule = (await api.listSchedule('raaga')).records;
    const classes = staffClasses(schedule, 'teacher', 'demo-teacher');
    expect(classes.map((c) => c.id)).toEqual(['class-1', 'class-2']);
    expect(staffSessions(schedule, classes, 'teacher', 'demo-teacher').map((c) => c.id)).toEqual([
      'session-1',
      'session-2',
    ]);
    render(<MobileStaff api={api} staff={staff} onSignOut={async () => {}} />);
    await screen.findByText('Hello, Ananya Rao');
    await userEvent.click(screen.getByRole('button', { name: 'Students' }));
    expect(screen.getByText('Asha Rao')).toBeInTheDocument();
    expect(screen.getByText('Meera Iyer')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Classes' }));
    expect(screen.queryByText('Vedic Chanting')).not.toBeInTheDocument();
  });
  it('orders UK and India sessions by the actual instant', async () => {
    const { api } = previewStaff('teacher');
    const row = (await api.listSchedule('raaga')).records[2];
    expect(
      staffSessionInstant({
        ...row,
        date: '2026-07-01',
        startTime: '18:00',
        timezone: 'Europe/London',
      }),
    ).toBe(Date.parse('2026-07-01T17:00:00Z'));
    expect(
      staffSessionInstant({
        ...row,
        date: '2026-07-01',
        startTime: '21:00',
        timezone: 'Asia/Kolkata',
      }),
    ).toBe(Date.parse('2026-07-01T15:30:00Z'));
    expect(
      staffSessionInstant({
        ...row,
        date: '2026-12-01',
        startTime: '18:00',
        timezone: 'Europe/London',
      }),
    ).toBe(Date.parse('2026-12-01T18:00:00Z'));
  });
  it('does not load data when the teacher identity is unlinked', async () => {
    const { api, staff } = previewStaff('teacher');
    vi.spyOn(api, 'myTeacherIdentity').mockResolvedValue({ linked: false, teacherId: null });
    const schedule = vi.spyOn(api, 'listSchedule');
    render(<MobileStaff api={api} staff={staff} onSignOut={async () => {}} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('not linked');
    expect(schedule).not.toHaveBeenCalled();
  });
  it('reviews homework with the selected class and version', async () => {
    const { api, staff } = previewStaff('teacher');
    const save = vi.spyOn(api, 'teacherHomeworkFeedback');
    render(<MobileStaff api={api} staff={staff} onSignOut={async () => {}} />);
    await screen.findByText('Hello, Ananya Rao');
    await userEvent.click(screen.getByRole('button', { name: 'Work' }));
    await userEvent.click(
      await screen.findByRole('button', { name: /Practise the opening phrase/ }),
    );
    await screen.findByText('Asha Rao');
    await userEvent.type(screen.getByLabelText('Written feedback'), 'Well done');
    await userEvent.click(screen.getByRole('button', { name: 'Save feedback' }));
    expect(save).toHaveBeenCalledWith('raaga', 'class-1', 'hw-1', 'student-1', 'Well done', 1);
    expect(await screen.findByRole('status')).toHaveTextContent('Feedback saved.');
  });
  it('shows Fees only for Raaga Sudha administrators when switching academies', async () => {
    const { api, staff } = previewStaff('admin', true);
    render(<MobileStaff api={api} staff={staff} onSignOut={async () => {}} />);
    await screen.findByText('Hello, Mohana Kamanooru');
    await userEvent.click(screen.getByRole('button', { name: 'Manage' }));
    await userEvent.click(screen.getByRole('button', { name: /Fees/ }));
    expect(screen.getByRole('heading', { name: 'Fees' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Academy Raaga Sudha/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Śruti' }));
    await screen.findByRole('button', { name: /Academy Śruti/ });
    await userEvent.click(screen.getByRole('button', { name: 'Manage' }));
    await screen.findByRole('button', { name: /Venues/ });
    expect(screen.queryByRole('button', { name: /Fees/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Fees' })).not.toBeInTheDocument();
  });
  it('does not show Fees for a Śruti-only administrator', async () => {
    const { api, staff } = previewStaff('admin');
    render(
      <MobileStaff
        api={api}
        staff={{ ...staff, adminInstitutions: ['sruti'] }}
        onSignOut={async () => {}}
      />,
    );
    await screen.findByText('Hello, Mohana Kamanooru');
    await userEvent.click(screen.getByRole('button', { name: 'Manage' }));
    await screen.findByRole('button', { name: /Venues/ });
    expect(screen.queryByRole('button', { name: /Fees/ })).not.toBeInTheDocument();
  });
  it('shows admin calendar and management views', async () => {
    const { api, staff } = previewStaff('admin');
    render(<MobileStaff api={api} staff={staff} onSignOut={async () => {}} />);
    await screen.findByText('Hello, Mohana Kamanooru');
    await userEvent.click(screen.getByRole('button', { name: 'Calendar' }));
    expect(screen.getByText('Community Music Evening')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Manage' }));
    await userEvent.click(screen.getByRole('button', { name: /Venues/ }));
    expect(await screen.findByText('The Glasshouse')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Back to Manage/ }));
    await userEvent.click(screen.getByRole('button', { name: /Fees/ }));
    expect(screen.getByText(/not available in this mobile release/)).toBeInTheDocument();
  });
});

describe('mobile authentication screens', () => {
  it('starts sign in and supports cancel while opening', async () => {
    const signIn = vi.fn();
    const cancel = vi.fn();
    const { rerender } = render(<MobileSignIn onSignIn={signIn} />);
    await userEvent.click(screen.getByRole('button', { name: /Continue to sign in/ }));
    expect(signIn).toHaveBeenCalledOnce();
    rerender(<MobileSignIn onSignIn={signIn} waiting onCancel={cancel} />);
    expect(screen.getByRole('button', { name: /Opening secure/ })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(cancel).toHaveBeenCalledOnce();
  });
  it('requires confirmation and reports sign-out failures', async () => {
    const signOut = vi.fn(async () => {
      throw new Error('Could not sign out');
    });
    render(<MobileAccount name="Demo" role="Teacher" onSignOut={signOut} />);
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(signOut).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Could not sign out'));
  });
});
