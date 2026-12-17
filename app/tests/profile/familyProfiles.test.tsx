import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import SadhanaMyProfile from '../../src/SadhanaMyProfile';

afterEach(() => cleanup());

describe('family child profiles', () => {
  it('lets an approved family account update a child portal name through the scoped learner API', async () => {
    const learner = {
      student: { id: 'STUDENT-1', name: 'Tanisha Kanakam', rollNumber: 'RS-001' },
      profile: { preferredName: '', phone: '', about: '', version: 2 },
      teachers: [],
      venues: [],
      classes: [],
    };
    const cloud = {
      staff: { subject: 'guardian-sub', displayName: 'Mohana Kamanuru' },
      api: {
        getMyProfile: vi.fn().mockResolvedValue({
          name: 'Mohana Kamanuru',
          givenName: 'Mohana',
          familyName: 'Kamanuru',
          email: 'parent@example.test',
          emailVerified: true,
          phone: '',
          phoneVerified: false,
        }),
        updateMyProfile: vi.fn(),
        uploadMyPhoto: vi.fn(),
        learnerExtras: vi.fn().mockResolvedValue(learner),
        listLearnerMedia: vi.fn().mockResolvedValue({ records: [] }),
        saveLearnerProfile: vi.fn().mockResolvedValue({ updated: true, version: 3 }),
        beginLearnerMedia: vi.fn(),
        finishLearnerMedia: vi.fn(),
      },
      beginPhoneChange: vi.fn(),
      verifyPhoneChange: vi.fn(),
    } as any;
    render(
      <SadhanaMyProfile
        cloud={cloud}
        familyStudents={[
          {
            id: 'STUDENT-1',
            name: 'Tanisha Kanakam',
            rollNumber: 'RS-001',
            institution: 'raaga',
            kind: 'guardian',
          },
        ]}
      />,
    );
    const name = await screen.findByRole('textbox', { name: /Name shown in the portal/ });
    expect((name as HTMLInputElement).value).toBe('Tanisha Kanakam');
    fireEvent.change(name, { target: { value: 'Tani' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save name' }));
    await waitFor(() =>
      expect(cloud.api.saveLearnerProfile).toHaveBeenCalledWith('raaga', 'STUDENT-1', {
        preferredName: 'Tani',
        phone: '',
        about: '',
        expectedVersion: 2,
      }),
    );
    expect(await screen.findByText('Display name updated.')).toBeTruthy();
  });
});

it('shows one card with both academy roll numbers for a matching child', async () => {
  const students = [
    {
      id: 'raaga-1',
      name: 'Test Learner',
      rollNumber: 'RS-001',
      institution: 'raaga' as const,
      kind: 'guardian',
    },
    {
      id: 'sruti-1',
      name: 'Test Learner',
      rollNumber: 'SR-002',
      institution: 'sruti' as const,
      kind: 'guardian',
    },
  ];
  const cloud = {
    staff: { subject: 'guardian-sub', displayName: 'Test Guardian' },
    api: {
      getMyProfile: vi.fn().mockResolvedValue({
        name: 'Test Guardian',
        givenName: 'Test',
        familyName: 'Guardian',
        email: 'guardian@example.test',
        emailVerified: true,
        phone: '',
        phoneVerified: false,
      }),
      learnerExtras: vi.fn().mockImplementation(async (_institution, id) => ({
        student: { id, name: 'Test Learner' },
        profile: { preferredName: '', phone: '', about: '', version: 1 },
      })),
      listLearnerMedia: vi.fn().mockResolvedValue({ records: [] }),
    },
  } as any;
  render(<SadhanaMyProfile cloud={cloud} familyStudents={students} />);
  const card = await screen.findByRole('region', { name: 'Test Learner profile' });
  expect(card.textContent).toContain('RS-001');
  expect(card.textContent).toContain('SR-002');
  expect(screen.getAllByRole('heading', { name: 'Test Learner' })).toHaveLength(1);
  expect(screen.getByText('Edit Raagasudha profile · RS-001')).toBeTruthy();
  expect(screen.getByText('Edit Śruti Vedam profile · SR-002')).toBeTruthy();
  await waitFor(() => expect(cloud.api.learnerExtras).toHaveBeenCalledWith('sruti', 'sruti-1'));
});
