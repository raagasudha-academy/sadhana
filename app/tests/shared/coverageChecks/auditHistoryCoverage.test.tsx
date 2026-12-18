import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ClassRemindersPage } from '../../../src/app/AppRecords';

afterEach(cleanup);
test('resolves audit names and explains schedule and reminder changes across academies', async () => {
  const api = {
    listSwaraMitraPracticeReminders: vi.fn(async () => ({ records: [] })),
    listSchedule: vi.fn(async () => ({
      records: [
        { id: 'CLASS-ONE', recordType: 'class', name: 'Chanting' },
        { id: 'SESSION-ONE', recordType: 'class-session', classId: 'CLASS-ONE' },
      ],
    })),
    listAdminAuditHistory: vi.fn(async (institution: string) => ({
      records:
        institution === 'sruti'
          ? [
              {
                id: 'a1',
                institution,
                type: 'M95_UPDATE_SCHEDULE',
                resourceId: 'SESSION-ONE',
                at: '2026-12-01T10:00:00Z',
                actorDisplayName: 'Admin One',
                changes: { startTime: '11:00', teacher: 'New Teacher' },
                previousChanges: { startTime: '10:00', teacher: 'Old Teacher' },
                effectiveFrom: '2027-01-01',
              },
              {
                id: 'a2',
                institution,
                type: 'SWARAMITRA_REMINDER_SETTINGS_UPDATED',
                at: '2026-11-01T10:00:00Z',
                details: {
                  previous: {
                    enabled: false,
                    attendanceEnabled: true,
                    daysOfWeek: [1],
                    time: '17:00',
                  },
                  next: { enabled: true, attendanceEnabled: false, daysOfWeek: [2], time: '18:00' },
                },
              },
              {
                id: 'a3',
                institution,
                type: 'SWARAMITRA_REMINDER_SETTINGS_UPDATED',
                at: 'bad date',
                details: {
                  next: {
                    enabled: true,
                    attendanceEnabled: true,
                    daysOfWeek: [0],
                    time: '19:00',
                    sendWhatsApp: true,
                  },
                },
              },
            ]
          : [],
    })),
  };
  render(
    <ClassRemindersPage
      workspace="combined"
      availableInstitutions={['sruti', 'raaga']}
      cloud={{ api }}
    />,
  );
  await screen.findByText(/Start time: 10:00 → 11:00/);
  expect(screen.getByText(/Changed by Admin One/)).toBeTruthy();
  expect(screen.getByText(/Repeat days: Mon → Tue/)).toBeTruthy();
  expect(screen.getByText(/Attendance On · Practice On/)).toBeTruthy();
  expect(screen.getByText(/Time unavailable/)).toBeTruthy();
  api.listAdminAuditHistory.mockRejectedValueOnce(new Error('Audit unavailable'));
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  await screen.findByText('Audit unavailable');
  fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
  await waitFor(() => expect(screen.queryByText('Audit unavailable')).toBeNull());
}, 30000);
