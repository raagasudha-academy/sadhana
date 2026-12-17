import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { useStudentPortalController } from '../../../src/features/learning/useStudentPortalController';
import type { CloudSession } from '../../../src/CloudAuth';

const classes = [{ classId: 'CLASS-ONE1', className: 'Chanting' }];
const dashboard = {
  student: { id: 's1', name: 'Student One' },
  classes,
  nextSessions: [],
  calendarSessions: [],
  practice: [],
  attendance: { marks: [], byClass: [], attended: 0, counted: 0, percent: null },
};
function fixture() {
  const api = {
    myLinkedStudents: vi.fn(async () => ({
      records: [{ id: 's1', name: 'Student One', rollNumber: 'SR-001', kind: 'student' }],
    })),
    learnerDashboard: vi.fn(async () => dashboard),
    learnerHomework: vi.fn(async () => ({ records: [] })),
    learnerExtras: vi.fn(async () => ({
      profile: { preferredName: 'Student One', phone: '', about: '', version: 2 },
    })),
    listLearnerMedia: vi.fn(async () => ({ records: [] })),
    saveLearnerProfile: vi.fn(async () => ({})),
    saveLearnerRsvp: vi.fn(async () => ({})),
    saveLearnerPractice: vi.fn(async () => ({ record: { id: 'p1' } })),
  };
  return {
    api,
    cloud: { api, staff: { role: 'learner', institutions: ['sruti'] } } as unknown as CloudSession,
  };
}
afterEach(cleanup);
const event = () => ({ preventDefault: vi.fn() }) as unknown as React.FormEvent;
test('student controller loads approved records and saves the profile with its version', async () => {
  const { cloud, api } = fixture();
  const { result } = renderHook(() =>
    useStudentPortalController({ cloud, initialInstitution: 'sruti' }),
  );
  await waitFor(() => expect(result.current.activeId).toBe('s1'));
  await waitFor(() => expect(result.current.extras).not.toBeNull());
  expect(result.current.classId).toBe('CLASS-ONE1');
  await act(async () => {
    result.current.setPreferredName('New name');
  });
  await act(async () => {
    await result.current.updateProfile(event());
  });
  expect(api.saveLearnerProfile).toHaveBeenCalledWith(
    'sruti',
    's1',
    expect.objectContaining({ preferredName: 'New name', expectedVersion: 2 }),
  );
  expect(result.current.message).toBe('Profile preferences saved');
});
test('practice save uses the selected student and shows API failures', async () => {
  const { cloud, api } = fixture();
  const { result } = renderHook(() => useStudentPortalController({ cloud }));
  await waitFor(() => expect(result.current.activeId).toBe('s1'));
  api.saveLearnerPractice.mockRejectedValueOnce(
    Error('Practice already recorded for this class and date'),
  );
  await act(async () => {
    await result.current.savePractice(event());
  });
  expect(api.saveLearnerPractice).toHaveBeenCalledWith(
    'sruti',
    's1',
    expect.objectContaining({ classId: 'CLASS-ONE1' }),
    undefined,
  );
  expect(result.current.error).toContain('Edit submission');
});
test('switching contextual tabs informs the parent and preserves the chosen section', async () => {
  const { cloud } = fixture();
  const onNavigate = vi.fn();
  const { result, rerender } = renderHook(
    ({ page }) =>
      useStudentPortalController({
        cloud,
        embedded: true,
        page,
        selectedStudentId: 's1',
        onNavigate,
      }),
    { initialProps: { page: 'classes' as const } },
  );
  await waitFor(() => expect(result.current.activeId).toBe('s1'));
  act(() => result.current.navigateTo('attendance'));
  expect(onNavigate).toHaveBeenCalledWith('attendance');
  rerender({ page: 'classes' });
  expect(result.current.tab).toBe('attendance');
});
