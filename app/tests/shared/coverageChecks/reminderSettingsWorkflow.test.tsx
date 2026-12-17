import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PracticeReminderSettings } from '../../../src/app/PracticeReminderSettings';
import { ClassRemindersPage } from '../../../src/app/AppRecords';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const master = {
  id: 'CLASS-1',
  recordType: 'class',
  institution: 'sruti',
  name: 'Vedic Chanting — ATP Adult Group 1',
};
const next = {
  id: 'SESSION-1',
  recordType: 'class-session',
  institution: 'sruti',
  classId: 'CLASS-1',
  name: master.name,
  date: '2099-12-15',
  startTime: '16:00',
  endTime: '17:00',
  location: 'Online',
  status: 'confirmed',
};
const insts = ['sruti'];
function cloud() {
  return {
    api: {
      listSwaraMitraPracticeReminders: vi.fn().mockResolvedValue({ records: [] }),
      listSchedule: vi.fn().mockResolvedValue({ records: [master, next] }),
      saveSwaraMitraPracticeReminder: vi.fn().mockResolvedValue({ record: { version: 1 } }),
      listAdminAudit: vi.fn().mockResolvedValue({ records: [] }),
    },
  };
}
test('edits reminder schedules with the class timezone and persists the chosen settings', async () => {
  const service = cloud();
  render(<PracticeReminderSettings cloud={service} institutions={insts} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Edit reminders' }));
  expect(screen.getAllByText(/IST · India time/).length).toBeGreaterThan(0);
  fireEvent.change(screen.getByLabelText(/Attendance reminder lead time/), {
    target: { value: '6' },
  });
  fireEvent.click(screen.getByRole('switch', { name: /Practice reminder for/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Mon' }));
  fireEvent.click(screen.getByRole('switch', { name: /Practice WhatsApp reminder/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Edit message' }));
  fireEvent.change(screen.getByLabelText('WhatsApp message'), {
    target: { value: 'Practise today.' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save reminder settings' }));
  await screen.findByText(/Reminder settings saved/);
  expect(service.api.saveSwaraMitraPracticeReminder).toHaveBeenCalledWith(
    'sruti',
    expect.objectContaining({
      classId: 'CLASS-1',
      attendanceLeadHours: 6,
      enabled: true,
      daysOfWeek: [0, 1],
      sendWhatsApp: true,
      message: 'Practise today.',
      expectedVersion: 0,
    }),
  );
});
test('keeps unsaved edits on a failed save and can retry', async () => {
  const service = cloud();
  service.api.saveSwaraMitraPracticeReminder.mockRejectedValueOnce(new Error('Version conflict'));
  render(<PracticeReminderSettings cloud={service} institutions={insts} audience="teacher" />);
  fireEvent.click(await screen.findByRole('button', { name: 'Edit reminders' }));
  fireEvent.click(screen.getByRole('switch', { name: /Attendance reminder for/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Save reminder settings' }));
  expect((await screen.findByRole('alert')).textContent).toBe('Version conflict');
  fireEvent.click(screen.getByRole('button', { name: 'Save reminder settings' }));
  await screen.findByText(/Reminder settings saved/);
  await waitFor(() => expect(service.api.saveSwaraMitraPracticeReminder).toHaveBeenCalledTimes(2));
});
test('reminder page handles signed-out access and academy selection', () => {
  render(<ClassRemindersPage workspace="combined" availableInstitutions={['sruti', 'raaga']} />);
  expect(screen.getByText('2 academies')).toBeTruthy();
  expect(screen.getByText(/Sign in as an academy administrator/)).toBeTruthy();
});
