import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import SadhanaMyProfile from '../../../src/SadhanaMyProfile';
import PhotoAvatarEditor from '../../../src/PhotoAvatarEditor';
import ProfilePhotoUpload, { jpegData } from '../../../src/ProfilePhotoUpload';
import TeacherLinksManager from '../../../src/TeacherLinksManager';

const image = () => new File(['image'], 'portrait.png', { type: 'image/png' });
const drawImage = vi.fn();
const toDataURL = vi.fn(() => 'data:image/jpeg;base64,AAAA');
beforeEach(() => {
  vi.stubGlobal(
    'Image',
    class {
      naturalWidth = 800;
      naturalHeight = 600;
      onload?: () => void;
      set src(_value: string) {
        queueMicrotask(() => this.onload?.());
      }
    },
  );
  vi.stubGlobal(
    'URL',
    Object.assign(class extends URL {}, {
      createObjectURL: vi.fn(() => 'blob:local'),
      revokeObjectURL: vi.fn(),
    }),
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as any);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(toDataURL);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test('photo conversion crops, validates and releases the local image URL', async () => {
  expect(await jpegData(image())).toBe('data:image/jpeg;base64,AAAA');
  expect(drawImage).toHaveBeenCalledWith(expect.anything(), 100, 0, 600, 600, 0, 0, 512, 512);
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:local');
  await expect(jpegData(new File(['x'], 'script.exe'))).rejects.toThrow('Choose a JPG');
  const large = { type: 'image/png', size: 21 * 1024 * 1024 } as File;
  await expect(jpegData(large)).rejects.toThrow('20 MB');
  toDataURL
    .mockReturnValueOnce('x'.repeat(300000))
    .mockReturnValueOnce('data:image/jpeg;base64,small');
  expect(await jpegData(new File(['x'], 'portrait.JPG'))).toContain('small');
}, 30000);

test('inline and avatar editors upload to the appropriate identity and recover from a failed upload', async () => {
  const api = {
    uploadMyPhoto: vi.fn().mockResolvedValue({ photoUrl: 'my-photo' }),
    uploadTeacherPhoto: vi
      .fn()
      .mockRejectedValueOnce(new Error('Upload unavailable'))
      .mockResolvedValue({ photoUrl: 'teacher-photo' }),
    uploadAdministratorPhoto: vi.fn().mockResolvedValue({ photoUrl: 'admin-photo' }),
  };
  const updated = vi.fn();
  const view = render(
    <ProfilePhotoUpload api={api as any} onUploaded={updated} administratorUsername="admin" />,
  );
  fireEvent.change(screen.getByLabelText('Choose a profile photo'), {
    target: { files: [image()] },
  });
  await screen.findByAltText('New portrait preview');
  fireEvent.click(screen.getByRole('button', { name: 'Upload photo' }));
  await screen.findByText('Photo saved securely.');
  expect(api.uploadAdministratorPhoto).toHaveBeenCalledWith('admin', 'AAAA');
  expect(updated).toHaveBeenCalledWith('admin-photo');
  view.unmount();
  render(
    <PhotoAvatarEditor api={api as any} teacherId="t1" onUploaded={updated}>
      Avatar
    </PhotoAvatarEditor>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Change profile photo' }));
  const dialog = screen.getByRole('dialog');
  fireEvent.change(within(dialog).getByLabelText('Choose image'), { target: { files: [image()] } });
  await within(dialog).findByAltText('New photo preview');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Save photo' }));
  expect((await screen.findByRole('alert')).textContent).toBe('Upload unavailable');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Save photo' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(api.uploadTeacherPhoto).toHaveBeenCalledWith('t1', 'AAAA');
  expect(updated).toHaveBeenCalledWith('teacher-photo');
  fireEvent.click(screen.getByRole('button', { name: 'Change profile photo' }));
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
}, 30000);

function profileFixture() {
  const profile = {
    name: 'Mohana Test',
    givenName: 'Mohana',
    familyName: 'Test',
    email: 'test@example.test',
    emailVerified: true,
    phone: '+447700900123',
    phoneVerified: true,
    hasGuardianProfile: true,
    phoneSyncRequired: false,
    phoneVerificationRequired: false,
    registeredPhone: '+447700900123',
  };
  const api = {
    getMyProfile: vi.fn().mockResolvedValue(profile),
    updateMyProfile: vi.fn(async (form) => ({ ...profile, ...form })),
    syncMyVerifiedPhone: vi
      .fn()
      .mockResolvedValue({ profile, eligible: true, updatedFamilies: 1, updatedPeople: 2 }),
    learnerExtras: vi.fn(async (_i, id) => ({
      student: { name: id === 's1' ? 'Child One' : 'Child Two' },
      profile: {
        preferredName: id === 's1' ? 'Child One' : 'Child Two',
        phone: '',
        about: '',
        version: 3,
      },
    })),
    listLearnerMedia: vi.fn().mockResolvedValue({ records: [] }),
    saveLearnerProfile: vi.fn().mockResolvedValue({}),
  };
  const cloud = {
    api,
    staff: { subject: 'user1', displayName: 'Mohana Test' },
    beginPhoneChange: vi.fn().mockResolvedValue(undefined),
    verifyPhoneChange: vi.fn().mockResolvedValue(undefined),
  };
  return { cloud, api, profile };
}

test('profile name, verified phone and a linked child name are updated independently', async () => {
  const { cloud, api } = profileFixture();
  const resolved = vi.fn();
  render(
    <SadhanaMyProfile
      cloud={cloud as any}
      onPhoneSyncResolved={resolved}
      familyStudents={[
        { id: 's1', name: 'Child One', institution: 'sruti', rollNumber: 'SR1', kind: 'student' },
      ]}
    />,
  );
  await screen.findByDisplayValue('Mohana Test');
  fireEvent.change(screen.getByLabelText('Display / full name'), {
    target: { value: 'Mohana Updated' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save name changes' }));
  await screen.findByText('Name updated successfully.');
  expect(api.updateMyProfile).toHaveBeenCalledWith(
    expect.objectContaining({ name: 'Mohana Updated' }),
  );
  fireEvent.change(screen.getByLabelText('New phone number'), {
    target: { value: '+447700900456' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Send verification code' }));
  await screen.findByLabelText('SMS verification code');
  expect(cloud.beginPhoneChange).toHaveBeenCalledWith('+447700900456');
  fireEvent.change(screen.getByLabelText('SMS verification code'), { target: { value: '123456' } });
  fireEvent.click(screen.getByRole('button', { name: 'Verify number' }));
  await screen.findByText(
    /Phone verified and updated across 1 family record and 2 contact records/,
  );
  expect(cloud.verifyPhoneChange).toHaveBeenCalledWith('123456');
  expect(resolved).toHaveBeenCalledOnce();
  const child = await screen.findByRole('region', { name: 'Child One profile' });
  fireEvent.change(within(child).getByLabelText(/Name shown in the portal/), {
    target: { value: 'Child Updated' },
  });
  fireEvent.click(within(child).getByRole('button', { name: 'Save name' }));
  await within(child).findByText('Display name updated.');
  expect(api.saveLearnerProfile).toHaveBeenCalledWith(
    'sruti',
    's1',
    expect.objectContaining({ preferredName: 'Child Updated', expectedVersion: 3 }),
  );
}, 30000);

test('phone-only verification handles invalid input and a family sync failure', async () => {
  const { cloud, api, profile } = profileFixture();
  api.syncMyVerifiedPhone.mockRejectedValueOnce(new Error('Sync unavailable'));
  render(<SadhanaMyProfile cloud={cloud as any} phoneVerificationOnly />);
  await waitFor(() =>
    expect((screen.getByLabelText(/Current phone number/) as HTMLInputElement).value).toBe(
      profile.phone,
    ),
  );
  fireEvent.change(screen.getByLabelText('Mobile number'), { target: { value: '123' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send SMS code' }));
  await screen.findByRole('alert');
  expect(cloud.beginPhoneChange).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Mobile number'), { target: { value: '+447700900456' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send SMS code' }));
  await screen.findByLabelText('SMS verification code');
  fireEvent.change(screen.getByLabelText('SMS verification code'), { target: { value: '123456' } });
  fireEvent.click(screen.getByRole('button', { name: 'Verify and continue' }));
  await screen.findByText(/family contact update did not finish/);
  expect(screen.getByRole('alert').textContent).toBe('Sync unavailable');
}, 30000);

test('teacher identity linking requires review and refreshes after a conflict', async () => {
  const row = {
    classId: 'c1',
    className: 'Chanting',
    version: 4,
    scope: 'series',
    effectiveFrom: '2099-01-01',
    teacher: 'Anita',
    teacherId: '',
    suggestedIds: ['t1'],
  };
  const api = {
    listTeacherLinks: vi
      .fn()
      .mockResolvedValue({ rows: [row], teachers: [{ id: 't1', displayName: 'Anita Rao' }] }),
    linkTeacherIdentity: vi
      .fn()
      .mockRejectedValueOnce(new Error('Version changed'))
      .mockResolvedValue({}),
  };
  const linked = vi.fn();
  render(
    <TeacherLinksManager
      api={api as any}
      institution="combined"
      adminInstitutions={['sruti', 'raaga']}
      onClose={vi.fn()}
      onLinked={linked}
    />,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'Preview link' }));
  const dialog = screen.getByRole('alertdialog');
  expect(within(dialog).getByText(/Existing teacher name/)).toBeTruthy();
  fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm identity link' }));
  await within(dialog).findByText('Version changed');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm identity link' }));
  await waitFor(() => expect(linked).toHaveBeenCalledOnce());
  expect(api.linkTeacherIdentity).toHaveBeenCalledWith('sruti', 'c1', {
    teacherId: 't1',
    expectedVersion: 4,
    effectiveFrom: '2099-01-01',
  });
  await waitFor(() => expect(api.listTeacherLinks).toHaveBeenCalledTimes(2));
}, 30000);
