import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SessionDrawer } from '../../../src/app/AppDrawers';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const change = (name: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(name), { target: { value } });
const session = {
  id: 'SESSION-1',
  recordId: 'SESSION-1',
  recordType: 'class-session',
  classId: 'CLASS-1',
  institution: 'sruti',
  name: 'Chanting',
  programme: 'Vedic',
  teacher: 'Anita Rao',
  mode: 'Online',
  venue: 'Online',
  dateISO: '2099-12-15',
  date: new Date('2099-12-15T12:00:00Z'),
  time: '10:00',
  endTime: '11:00',
  sadhana: true,
  expectedVersion: 2,
  seriesMasterVersion: 3,
  original: {
    name: 'Chanting',
    programme: 'Vedic',
    teacher: 'Anita Rao',
    mode: 'Online',
    location: 'Online',
    date: '2099-12-15',
    endDate: '2099-12-15',
    startTime: '10:00',
    endTime: '11:00',
    status: 'confirmed',
  },
};
function setup(overrides = {}) {
  const api = {
    listTeachers: vi.fn(async () => ({
      records: [{ id: 't1', displayName: 'Anita Rao', active: true, institutions: ['sruti'] }],
    })),
    listTeacherLinks: vi.fn(async () => ({
      rows: [
        {
          scope: 'series',
          classId: 'CLASS-1',
          teacher: 'Anita Rao',
          effectiveFrom: '2020-01-01',
          version: 4,
        },
      ],
    })),
    linkTeacherIdentity: vi.fn(async () => ({})),
    deleteScheduleSession: vi.fn(async () => ({})),
    previewDeleteSeries: vi.fn(async () => ({
      from: '2099-12-15',
      until: '2099-12-20',
      count: 2,
      dates: [{ date: '2099-12-15' }, { date: '2099-12-20' }],
      signature: 'signed',
    })),
    deleteSeriesSessions: vi.fn(async () => ({})),
    updateSchedule: vi.fn(async () => ({})),
    previewScheduleSeries: vi.fn(async () => ({
      changedCount: 2,
      totalSessions: 2,
      protectedCount: 0,
      protectedSessionIds: [],
      overlappingRules: [],
    })),
    updateScheduleSeries: vi.fn(async () => ({})),
    listSwaraMitraPreferences: vi.fn(async () => ({
      records: [
        { studentId: 's1', displayName: 'Learner', whatsappAllowed: true, whatsappReady: true },
      ],
    })),
    sendSwaraMitraScheduleUpdate: vi.fn(async () => ({ eligible: 1, queued: 1 })),
  };
  const onSaved = vi.fn();
  render(
    <SessionDrawer
      session={{ ...session, ...overrides }}
      cloud={{ api }}
      canEdit
      canDelete
      onSaved={onSaved}
      onClose={vi.fn()}
      onClass={vi.fn()}
    />,
  );
  click('Edit this session');
  return { api, onSaved };
}
test('deletes one session only after confirmation and permits retry on failure', async () => {
  const { api, onSaved } = setup();
  api.deleteScheduleSession.mockRejectedValueOnce(Error('Version changed'));
  click('Delete session');
  click('Keep sessions');
  expect(api.deleteScheduleSession).not.toHaveBeenCalled();
  click('Delete session');
  click('Delete sessions');
  await screen.findByRole('alert');
  click('Delete session');
  click('Delete sessions');
  await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
  expect(api.deleteScheduleSession).toHaveBeenLastCalledWith('sruti', 'SESSION-1', 2);
}, 30000);
test('previews and confirms deletion of a selected future date range', async () => {
  const { api, onSaved } = setup();
  change('Apply this change to', 'following');
  fireEvent.click(screen.getByLabelText('Selected dates'));
  change('Effective until (inclusive)', '2099-12-20');
  click('Delete future sessions');
  await screen.findByRole('button', { name: 'Confirm delete future' });
  expect(api.deleteSeriesSessions).not.toHaveBeenCalled();
  click('Confirm delete future');
  click('Delete sessions');
  await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
  expect(api.previewDeleteSeries).toHaveBeenCalledWith(
    'sruti',
    'CLASS-1',
    '2099-12-15',
    '2099-12-20',
    3,
  );
  expect(api.deleteSeriesSessions).toHaveBeenCalledWith(
    'sruti',
    'CLASS-1',
    '2099-12-15',
    '2099-12-20',
    3,
    'signed',
  );
}, 30000);
test('requires explicit confirmation for a historical correction', async () => {
  const { api, onSaved } = setup({
    dateISO: '2020-01-01',
    date: new Date('2020-01-01T12:00:00Z'),
    original: { ...session.original, date: '2020-01-01', endDate: '2020-01-01' },
  });
  change(/End time/, '12:00');
  click('Save session');
  await screen.findByRole('button', { name: 'Confirm correction' });
  expect(api.updateSchedule).not.toHaveBeenCalled();
  click('Confirm correction');
  await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
  expect(api.updateSchedule).toHaveBeenCalledWith('sruti', 'SESSION-1', { endTime: '12:00' }, 2);
}, 30000);
test('reports notification failure after saving a recurring schedule change', async () => {
  const { api, onSaved } = setup();
  const alert = vi.spyOn(window, 'alert').mockImplementation(() => {});
  api.sendSwaraMitraScheduleUpdate.mockRejectedValueOnce(Error('Queue offline'));
  change('Apply this change to', 'following');
  change(/Start time/, '09:00');
  const toggle = screen.getByRole('switch', { name: 'WhatsApp notification' });
  await waitFor(() => expect((toggle as HTMLInputElement).disabled).toBe(false));
  fireEvent.click(toggle);
  click('Preview future changes');
  await screen.findByRole('button', { name: 'Confirm recurring change' });
  click('Confirm recurring change');
  await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
  expect(api.updateScheduleSeries).toHaveBeenCalled();
  expect(alert).toHaveBeenCalledWith(
    expect.stringContaining('saved, but its WhatsApp update was not queued'),
  );
}, 30000);
test('links an existing dated teacher assignment after review', async () => {
  const { api, onSaved } = setup();
  change('Apply this change to', 'following');
  const select = await screen.findByLabelText('Registered teacher for this assignment');
  await waitFor(() => expect((select as HTMLSelectElement).options.length).toBeGreaterThan(1));
  fireEvent.change(select, { target: { value: 't1' } });
  click('Preview future changes');
  await screen.findByRole('button', { name: 'Confirm teacher link' });
  expect(api.linkTeacherIdentity).not.toHaveBeenCalled();
  click('Confirm teacher link');
  await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
  expect(api.linkTeacherIdentity).toHaveBeenCalledWith('sruti', 'CLASS-1', {
    teacherId: 't1',
    expectedVersion: 4,
    effectiveFrom: '2020-01-01',
  });
}, 30000);
