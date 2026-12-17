import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import TeacherWorkspace from '../../../src/TeacherWorkspace';
import type { CloudSession } from '../../../src/CloudAuth';

vi.mock('../../../src/app/SwaraMitraAudience', () => ({ SwaraMitraAudience: () => null }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const change = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
function fixture() {
  const assignments = [
    {
      id: 'hw1',
      title: 'Chant practice',
      instructions: 'Read verse one',
      dueDate: '2099-01-10',
      version: 1,
    },
  ];
  const api = {
    listOperations: vi.fn(async (kind: string) => ({
      records:
        kind === 'student'
          ? [
              { id: 's1', name: 'Student One', rollNumber: 'SR-001' },
              { id: 's2', name: 'Other Student' },
            ]
          : kind === 'enrolment'
            ? [{ id: 'e1', classId: 'c1', studentId: 's1', startDate: '2020-01-01' }]
            : [],
    })),
    listSchedule: vi.fn(async () => ({
      records: [
        { id: 'c1', recordType: 'class', name: 'Chanting' },
        { id: 'c2', recordType: 'class', name: 'Other class' },
      ],
    })),
    listSwaraMitraPreferences: vi.fn(async () => ({
      records: [{ studentId: 's1', whatsappAllowed: true, whatsappReady: true }],
    })),
    updateSwaraMitraPreference: vi.fn(async () => ({
      record: { studentId: 's1', whatsappAllowed: false, whatsappReady: true },
    })),
    listClassHomework: vi.fn(async () => ({ records: assignments })),
    teacherHomeworkMaterialLinks: vi.fn(async () => ({ records: [] })),
    republishClassHomework: vi.fn(async () => ({ record: { id: 'hw1', version: 2 } })),
    publishClassHomework: vi.fn(async () => ({ record: { id: 'hw2', version: 1 } })),
    teacherHomeworkSubmissions: vi.fn(async () => ({
      records: [{ studentId: 's1', text: 'My practice', version: 2, attachmentIds: ['a1'] }],
    })),
    teacherHomeworkEvidenceLinks: vi.fn(async () => ({
      records: [{ id: 'a1', mime: 'image/png', url: 'https://example.test/image.png' }],
    })),
    teacherHomeworkFeedback: vi.fn(async () => ({})),
    sendSwaraMitraScheduleUpdate: vi.fn(async () => ({ eligible: 1, queued: 1 })),
    beginTeacherHomeworkMaterial: vi.fn(async () => ({
      uploadUrl: 'https://example.test/upload',
      key: 'key1',
      headers: {},
    })),
    finishTeacherHomeworkMaterial: vi.fn(async () => ({ record: { id: 'a2' } })),
    setTeacherHomeworkMaterials: vi.fn(async () => ({})),
    deleteClassHomework: vi.fn(async () => ({})),
  };
  return {
    api,
    cloud: { api, staff: { role: 'teacher', institutions: ['sruti'] } } as unknown as CloudSession,
  };
}

test('scopes the teacher roster and saves notification preferences', async () => {
  const { api, cloud } = fixture();
  render(<TeacherWorkspace cloud={cloud} workspace="sruti" />);
  await screen.findByText('Student One');
  expect(screen.queryByText('Other Student')).toBeNull();
  expect(screen.queryByRole('option', { name: 'Other class' })).toBeNull();
  const checkbox = screen.getByLabelText(
    'SwaraMitra notifications for Student One',
  ) as HTMLInputElement;
  await waitFor(() => expect(checkbox.checked).toBe(true));
  fireEvent.click(checkbox);
  await screen.findByText(/SwaraMitra settings saved/);
  expect(api.updateSwaraMitraPreference).toHaveBeenCalledWith('sruti', 'c1', 's1', {
    whatsappAllowed: false,
  });
});

test('edits published homework and reviews a submission with an optional WhatsApp notice', async () => {
  const { api, cloud } = fixture();
  render(<TeacherWorkspace cloud={cloud} workspace="sruti" initialArea="homework" />);
  await screen.findByText('Chant practice');
  click('Edit & republish');
  await screen.findByText('Editing published homework');
  change('Assignment title', 'Chant practice revised');
  click('Save & republish');
  await screen.findByText('Homework republished. WhatsApp queued for 1 opted-in contact.');
  expect(api.republishClassHomework).toHaveBeenCalledWith(
    'sruti',
    'c1',
    'hw1',
    'Chant practice revised',
    'Read verse one',
    '2099-01-10',
    1,
  );
  click('Review Submissions');
  await screen.findByLabelText("Expand Student One's submission");
  fireEvent.click(screen.getByLabelText("Expand Student One's submission"));
  click('View attachments · 1');
  await waitFor(() =>
    expect(api.teacherHomeworkEvidenceLinks).toHaveBeenCalledWith('sruti', 'c1', 'hw1', 's1'),
  );
  change(/Written feedback/, 'Well done');
  fireEvent.click(screen.getByLabelText('Also send a WhatsApp update to this student'));
  click('Save feedback');
  await screen.findByText(
    /Feedback saved. The student received an in-app notice and WhatsApp was queued/,
  );
  expect(api.teacherHomeworkFeedback).toHaveBeenCalledWith(
    'sruti',
    'c1',
    'hw1',
    's1',
    'Well done',
    2,
    undefined,
  );
  expect(api.sendSwaraMitraScheduleUpdate).toHaveBeenLastCalledWith(
    'sruti',
    'c1',
    expect.objectContaining({ recipientStudentId: 's1', title: 'Homework reviewed' }),
  );
});

test('uploads a supported attachment and keeps a saved assignment when upload fails', async () => {
  const { api, cloud } = fixture();
  api.republishClassHomework.mockResolvedValueOnce({ record: { id: 'hw2', version: 2 } });
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce({ ok: false, status: 500 })
    .mockResolvedValueOnce({ ok: true });
  vi.stubGlobal('fetch', fetcher);
  render(<TeacherWorkspace cloud={cloud} workspace="sruti" initialArea="homework" />);
  await screen.findByText('Chant practice');
  change('Assignment title', 'New task');
  change('Due date', '2099-01-10');
  change('Instructions', 'Read');
  const file = new File(['document'], 'practice.pdf', { type: 'application/pdf' });
  fireEvent.change(screen.getByLabelText('Add assignment attachments'), {
    target: { files: [file] },
  });
  click('Publish homework');
  await screen.findByText(/Material upload failed \(500\)/);
  expect(api.setTeacherHomeworkMaterials).not.toHaveBeenCalled();
  expect(api.publishClassHomework).toHaveBeenCalledOnce();
  click('Save & republish');
  await screen.findByText(/Homework republished/);
  expect(api.republishClassHomework).toHaveBeenCalledWith(
    'sruti',
    'c1',
    'hw2',
    'New task',
    'Read',
    '2099-01-10',
    1,
  );
  expect(api.setTeacherHomeworkMaterials).toHaveBeenCalledWith('sruti', 'c1', 'hw2', ['a2'], 2);
});
