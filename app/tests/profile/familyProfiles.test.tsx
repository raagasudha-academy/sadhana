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
      saveLearnerProfile: vi.fn().mockResolvedValue({ updated: true, version: 2 }),
    },
  } as any;
  render(<SadhanaMyProfile cloud={cloud} familyStudents={students} />);
  const card = await screen.findByRole('region', { name: 'Test Learner profile' });
  expect(card.textContent).toContain('RS-001');
  expect(card.textContent).toContain('SR-002');
  expect(screen.getAllByRole('heading', { name: 'Test Learner' })).toHaveLength(1);
  const name = await screen.findByRole('textbox', { name: /Name shown in the portal/ });
  expect(screen.getAllByRole('textbox', { name: /Name shown in the portal/ })).toHaveLength(1);
  const confirm = screen.getByRole('checkbox', {
    name: /These academy records belong to the same child/,
  });
  expect((screen.getByRole('button', { name: 'Save name' }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  fireEvent.click(confirm);
  fireEvent.change(name, { target: { value: 'Updated Learner' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save name' }));
  await waitFor(() => expect(cloud.api.saveLearnerProfile).toHaveBeenCalledTimes(2));
  expect(cloud.api.saveLearnerProfile).toHaveBeenCalledWith('raaga', 'raaga-1', {
    preferredName: 'Updated Learner',
    phone: '',
    about: '',
    expectedVersion: 1,
  });
  expect(cloud.api.saveLearnerProfile).toHaveBeenCalledWith('sruti', 'sruti-1', {
    preferredName: 'Updated Learner',
    phone: '',
    about: '',
    expectedVersion: 1,
  });
  expect(await screen.findByText('Display name updated.')).toBeTruthy();
});

it('writes shared canonical names once when both roll numbers use the same student ID', async () => {
  const cloud = {
    staff: { subject: 'guardian-sub', displayName: 'Guardian' },
    api: {
      getMyProfile: vi.fn().mockResolvedValue({
        name: 'Guardian',
        givenName: '',
        familyName: '',
        email: '',
        phone: '',
      }),
      learnerExtras: vi.fn().mockResolvedValue({
        student: { id: 'PERSON-1', name: 'Test Learner' },
        profile: { preferredName: '', phone: '', about: '', version: 1 },
      }),
      listLearnerMedia: vi.fn().mockResolvedValue({ records: [] }),
      saveLearnerProfile: vi.fn().mockResolvedValue({ updated: true, version: 2 }),
    },
  } as any;
  render(
    <SadhanaMyProfile
      cloud={cloud}
      familyStudents={[
        {
          id: 'PERSON-1',
          name: 'Test Learner',
          rollNumber: 'RS-001',
          institution: 'raaga',
          kind: 'guardian',
        },
        {
          id: 'PERSON-1',
          name: 'Test Learner',
          rollNumber: 'SR-002',
          institution: 'sruti',
          kind: 'guardian',
        },
      ]}
    />,
  );
  await screen.findByRole('textbox', { name: /Name shown in the portal/ });
  expect(screen.queryByRole('checkbox', { name: /same child/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Save name' }));
  await waitFor(() => expect(cloud.api.saveLearnerProfile).toHaveBeenCalledTimes(1));
});

it('uploads one selected picture to both confirmed academy records', async () => {
  const cloud = {
    staff: { subject: 'guardian-sub', displayName: 'Guardian' },
    fetcher: vi.fn().mockResolvedValue({ ok: true }),
    api: {
      getMyProfile: vi
        .fn()
        .mockResolvedValue({
          name: 'Guardian',
          givenName: '',
          familyName: '',
          email: '',
          phone: '',
        }),
      learnerExtras: vi.fn(async (_institution, id) => ({
        student: { id, name: 'Test Learner' },
        profile: { preferredName: '', phone: '', about: '', version: 1 },
      })),
      listLearnerMedia: vi.fn().mockResolvedValue({ records: [] }),
      beginLearnerMedia: vi.fn(async (_institution, id) => ({
        uploadUrl: 'https://upload.example/' + id,
        key: id,
      })),
      finishLearnerMedia: vi.fn().mockResolvedValue({}),
    },
  } as any;
  render(
    <SadhanaMyProfile
      cloud={cloud}
      familyStudents={[
        {
          id: 'PERSON-1',
          name: 'Test Learner',
          rollNumber: 'RS-001',
          institution: 'raaga',
          kind: 'guardian',
        },
        {
          id: 'PERSON-2',
          name: 'Test Learner',
          rollNumber: 'SR-002',
          institution: 'sruti',
          kind: 'guardian',
        },
      ]}
    />,
  );
  const picture = (await screen.findByLabelText(/^Profile picture/)) as HTMLInputElement;
  expect(picture.disabled).toBe(true);
  fireEvent.click(
    screen.getByRole('checkbox', { name: /These academy records belong to the same child/ }),
  );
  // The browser image decoder is exercised in Playwright. Supply its result here.
  const photo = await import('../../src/ProfilePhotoUpload');
  const encode = vi.spyOn(photo, 'jpegData').mockResolvedValue('data:image/jpeg;base64,YQ==');
  try {
    fireEvent.change(picture, {
      target: { files: [new File(['a'], 'photo.jpg', { type: 'image/jpeg' })] },
    });
    expect(await screen.findByText('Profile picture updated.')).toBeTruthy();
    expect(cloud.api.finishLearnerMedia).toHaveBeenCalledWith(
      'raaga',
      'PERSON-1',
      'PERSON-1',
      'profile',
    );
    expect(cloud.api.finishLearnerMedia).toHaveBeenCalledWith(
      'sruti',
      'PERSON-2',
      'PERSON-2',
      'profile',
    );
  } finally {
    encode.mockRestore();
  }
});
