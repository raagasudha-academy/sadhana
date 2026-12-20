import { useEffect, useState } from 'react';
import type { CloudSession } from './CloudAuth';
import PhotoAvatarEditor from './PhotoAvatarEditor';
import { jpegData } from './ProfilePhotoUpload';
import { teacherPortraitFallbackUrl } from './teacherPortraits';
import type { InstitutionId } from './types';
import './sadhanaMyProfile.css';
type Profile = {
  name: string;
  givenName: string;
  familyName: string;
  email: string;
  emailVerified: boolean;
  phone: string;
  phoneVerified: boolean;
  hasGuardianProfile: boolean;
  phoneSyncRequired: boolean;
  phoneVerificationRequired: boolean;
  registeredPhone: string;
  photoUrl?: string;
};
type FamilyStudent = {
  id: string;
  name: string;
  rollNumber: string;
  institution: InstitutionId;
  kind: string;
};
type FamilyStudentGroup = {
  name: string;
  students: FamilyStudent[];
};
const academyName = (institution: InstitutionId) =>
  institution === 'raaga' ? 'Raagasudha' : 'Śruti Vedam';
const familyStudentKey = (student: FamilyStudent) => `${student.institution}:${student.id}`;
function groupFamilyStudents(
  students: FamilyStudent[],
  displayNames: Record<string, string>,
): FamilyStudentGroup[] {
  const uniqueStudents = [
    ...new Map(students.map((student) => [familyStudentKey(student), student])).values(),
  ];
  const byName = new Map<string, FamilyStudent[]>();
  for (const student of uniqueStudents) {
    const displayName = displayNames[familyStudentKey(student)]?.trim() || student.name;
    const normalizedName = displayName
      .trim()
      .normalize('NFKC')
      .replace(/\s+/g, ' ')
      .toLocaleLowerCase('en-GB');
    const key = normalizedName || `student:${student.institution}:${student.id}`;
    const group = byName.get(key) || [];
    group.push(student);
    byName.set(key, group);
  }
  return [...byName.values()].flatMap((group) => {
    const firstStudent = group[0];
    const hasOneStudentPerAcademy =
      new Set(group.map((student) => student.institution)).size === group.length;
    if (firstStudent && group.length > 1 && hasOneStudentPerAcademy) {
      return [
        {
          name: displayNames[familyStudentKey(firstStudent)]?.trim() || firstStudent.name,
          students: group,
        },
      ];
    }
    return group.map((student) => ({
      name: displayNames[familyStudentKey(student)]?.trim() || student.name,
      students: [student],
    }));
  });
}
const EMPTY: Profile = {
  name: '',
  givenName: '',
  familyName: '',
  email: '',
  emailVerified: false,
  phone: '',
  phoneVerified: false,
  hasGuardianProfile: false,
  phoneSyncRequired: false,
  phoneVerificationRequired: false,
  registeredPhone: '',
};
function FamilyStudentProfile({
  cloud,
  child,
  embedded = false,
}: {
  cloud: CloudSession;
  child: FamilyStudent;
  embedded?: boolean;
}) {
  const [details, setDetails] = useState<Awaited<
    ReturnType<CloudSession['api']['learnerExtras']>
  > | null>(null);
  const [displayName, setDisplayName] = useState(''),
    [photoUrl, setPhotoUrl] = useState('');
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const load = async () => {
    const [profile, media] = await Promise.all([
      cloud.api.learnerExtras(child.institution, child.id),
      cloud.api.listLearnerMedia(child.institution, child.id),
    ]);
    setDetails(profile);
    setDisplayName(profile.profile.preferredName || profile.student.name);
    const photo = media.records
      .filter((item) => item.purpose === 'profile' && item.mime.startsWith('image/'))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    setPhotoUrl(photo?.url || '');
  };
  useEffect(() => {
    let active = true;
    Promise.all([
      cloud.api.learnerExtras(child.institution, child.id),
      cloud.api.listLearnerMedia(child.institution, child.id),
    ])
      .then(([profile, media]) => {
        if (!active) return;
        setDetails(profile);
        setDisplayName(profile.profile.preferredName || profile.student.name);
        const photo = media.records
          .filter((item) => item.purpose === 'profile' && item.mime.startsWith('image/'))
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
        setPhotoUrl(photo?.url || '');
      })
      .catch((e) => {
        if (active) setError(e instanceof Error ? e.message : 'Could not load this child profile');
      });
    return () => {
      active = false;
    };
  }, [cloud.api, child.id, child.institution]);
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!details || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await cloud.api.saveLearnerProfile(child.institution, child.id, {
        preferredName: displayName,
        phone: details.profile.phone,
        about: details.profile.about,
        expectedVersion: details.profile.version,
      });
      await load();
      setNotice('Display name updated.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save this profile');
    } finally {
      setBusy(false);
    }
  };
  const upload = async (file: File | undefined) => {
    if (!file || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const image = await jpegData(file),
        blob = await (await fetch(image)).blob();
      const signed = await cloud.api.beginLearnerMedia(child.institution, child.id, {
        mime: 'image/jpeg',
        size: blob.size,
        purpose: 'profile',
      });
      const result = await (cloud.fetcher || fetch)(signed.uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': 'image/jpeg' },
        body: blob,
      });
      if (!result.ok) throw Error(`Photo upload failed (${result.status}).`);
      await cloud.api.finishLearnerMedia(child.institution, child.id, signed.key, 'profile');
      await load();
      setNotice('Profile picture updated.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not upload this profile picture');
    } finally {
      setBusy(false);
    }
  };
  const content = (
    <>
      {error && (
        <p className="sadhana-profile-error" role="alert">
          {error}
        </p>
      )}
      {details ? (
        <form className="sadhana-family-child-form" onSubmit={(e) => void save(e)}>
          <label>
            Name shown in the portal
            <input
              required
              maxLength={80}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
            />
            <small>Legal records remain managed by the academy.</small>
          </label>
          <label>
            Profile picture
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.jpg,.jpeg,.png,.webp,.heic,.heif"
              disabled={busy}
              onChange={(e) => {
                const file = e.currentTarget.files?.[0];
                void upload(file);
                e.currentTarget.value = '';
              }}
            />
            <small>JPG, PNG, WebP or HEIC · up to 20 MB. Resized before upload.</small>
          </label>
          <button type="submit" disabled={busy || !displayName.trim()}>
            {busy ? 'Saving…' : 'Save name'}
          </button>
          {notice && (
            <p className="sadhana-profile-success" role="status">
              {notice}
            </p>
          )}
        </form>
      ) : (
        !error && <p role="status">Loading profile…</p>
      )}
    </>
  );
  if (embedded) return <div className="sadhana-family-child-editor">{content}</div>;
  return (
    <section
      className="sadhana-profile-panel sadhana-family-child-profile"
      aria-label={`${child.name} profile`}
    >
      <div className="sadhana-family-child-heading">
        <div className="sadhana-family-child-avatar">
          {photoUrl ? (
            <img src={photoUrl} alt={`${child.name} profile picture`} />
          ) : (
            <span>{(displayName || child.name || 'S').slice(0, 1).toUpperCase()}</span>
          )}
        </div>
        <div>
          <h3>{displayName || child.name}</h3>
          <p>{child.rollNumber ? `Student · ${child.rollNumber}` : 'Family student profile'}</p>
        </div>
      </div>
      {content}
    </section>
  );
}
function FamilyStudentGroupProfile({
  cloud,
  group,
}: {
  cloud: CloudSession;
  group: FamilyStudentGroup;
}) {
  if (group.students.length === 1) {
    return <FamilyStudentProfile cloud={cloud} child={group.students[0]} />;
  }
  return (
    <section
      className="sadhana-profile-panel sadhana-family-child-profile sadhana-family-child-group"
      aria-label={`${group.name} profile`}
    >
      <div className="sadhana-family-child-heading">
        <div className="sadhana-family-child-avatar">
          <span>{(group.name || 'S').slice(0, 1).toUpperCase()}</span>
        </div>
        <div>
          <h3>{group.name}</h3>
          <p>Student profile · {group.students.length} academies</p>
        </div>
      </div>
      <ul className="sadhana-family-academy-rolls" aria-label="Academy roll numbers">
        {group.students.map((student) => (
          <li key={familyStudentKey(student)}>
            <span>{academyName(student.institution)}</span>
            {student.rollNumber && <strong>{student.rollNumber}</strong>}
          </li>
        ))}
      </ul>
      <div className="sadhana-family-academy-editors">
        {group.students.map((student) => (
          <details key={familyStudentKey(student)}>
            <summary>
              Edit {academyName(student.institution)} profile
              {student.rollNumber ? ` · ${student.rollNumber}` : ''}
            </summary>
            <FamilyStudentProfile cloud={cloud} child={student} embedded />
          </details>
        ))}
      </div>
    </section>
  );
}
export default function SadhanaMyProfile({
  cloud,
  onPhotoChange,
  onPhoneSyncResolved,
  familyStudents = [],
  phoneVerificationOnly = false,
}: {
  cloud: CloudSession;
  onPhotoChange?: (url: string) => void;
  onPhoneSyncResolved?: () => void;
  familyStudents?: FamilyStudent[];
  phoneVerificationOnly?: boolean;
}) {
  const [profile, setProfile] = useState<Profile>(EMPTY);
  const [familyDisplayNames, setFamilyDisplayNames] = useState<Record<string, string>>({});
  const [photoUrl, setPhotoUrl] = useState('');
  const [form, setForm] = useState({ name: '', givenName: '', familyName: '' });
  const [pendingPhone, setPendingPhone] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'edit' | 'verify'>('edit');
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const familyStudentsKey = familyStudents
    .map((student) => `${student.institution}:${student.id}:${student.name}`)
    .join('|');
  useEffect(() => {
    let active = true;
    Promise.all(
      familyStudents.map(async (student) => {
        try {
          const extras = await cloud.api.learnerExtras(student.institution, student.id);
          return [
            familyStudentKey(student),
            extras.profile.preferredName?.trim() || extras.student.name,
          ] as const;
        } catch {
          return [familyStudentKey(student), student.name] as const;
        }
      }),
    ).then((entries) => {
      if (active) setFamilyDisplayNames(Object.fromEntries(entries));
    });
    return () => {
      active = false;
    };
  }, [cloud.api, familyStudentsKey]);
  useEffect(() => {
    let active = true;
    cloud.api
      .getMyProfile()
      .then((p) => {
        if (active) {
          setProfile(p);
          setForm({ name: p.name, givenName: p.givenName, familyName: p.familyName });
          setPendingPhone(phoneVerificationOnly ? p.phone || p.registeredPhone || '' : '');
          const photo = p.photoUrl || teacherPortraitFallbackUrl(p.name || cloud.staff.displayName);
          setPhotoUrl(photo);
          onPhotoChange?.(photo);
        }
      })
      .catch((e) => {
        if (active) setError(String(e.message || e));
      });
    return () => {
      active = false;
    };
  }, [cloud.api, cloud.staff.subject, phoneVerificationOnly]);
  const run = async (task: () => Promise<void>) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await task();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Request failed');
    } finally {
      setBusy(false);
    }
  };
  return (
    <section
      className={`sadhana-my-profile${phoneVerificationOnly ? ' sadhana-phone-verification-only' : ''}`}
      aria-label={phoneVerificationOnly ? 'Required phone verification' : 'My Profile'}
    >
      <header>
        <span className="eyebrow">{phoneVerificationOnly ? 'ACCOUNT SECURITY' : 'MY ACCOUNT'}</span>
        <h1>{phoneVerificationOnly ? 'Verify your mobile number' : 'My Profile'}</h1>
        <p>
          {phoneVerificationOnly
            ? 'Enter a number you can receive SMS on. Sadhana will ask you to enter the code before marking it verified.'
            : 'Manage your personal details, picture and verified contact number.'}
        </p>
      </header>
      <div className="sadhana-my-profile-grid">
        {!phoneVerificationOnly && (
          <>
            <div className="sadhana-profile-panel">
              <div className="sadhana-profile-avatar">
                <PhotoAvatarEditor
                  api={cloud.api}
                  onUploaded={(url) => {
                    setPhotoUrl(url);
                    onPhotoChange?.(url);
                    setNotice('Profile picture updated.');
                  }}
                  label="your profile picture"
                >
                  <div className="sadhana-profile-avatar-fallback" title="Click to change photo">
                    {photoUrl ? (
                      <img
                        className="sadhana-profile-current-photo"
                        src={photoUrl}
                        alt="Your current profile picture"
                        onError={() => setPhotoUrl('')}
                      />
                    ) : (
                      (profile.name || cloud.staff.displayName || 'U').slice(0, 1).toUpperCase()
                    )}
                  </div>
                </PhotoAvatarEditor>
              </div>
              <h2>{profile.name || cloud.staff.displayName || 'My account'}</h2>
              <p className="sadhana-profile-email">{profile.email || 'Email unavailable'}</p>
            </div>
            <form
              className="sadhana-profile-panel sadhana-profile-form"
              onSubmit={(e) => {
                e.preventDefault();
                void run(async () => {
                  const result = await cloud.api.updateMyProfile(form);
                  setProfile(result);
                  setNotice('Name updated successfully.');
                });
              }}
            >
              <h2>Personal information</h2>
              <label>
                Display / full name
                <input
                  required
                  maxLength={90}
                  autoComplete="name"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
              </label>
              <div className="sadhana-profile-fields">
                <label>
                  Given name
                  <input
                    required
                    maxLength={90}
                    autoComplete="given-name"
                    value={form.givenName}
                    onChange={(e) => setForm({ ...form, givenName: e.target.value })}
                  />
                </label>
                <label>
                  Family name
                  <input
                    required
                    maxLength={90}
                    autoComplete="family-name"
                    value={form.familyName}
                    onChange={(e) => setForm({ ...form, familyName: e.target.value })}
                  />
                </label>
              </div>
              <button type="submit" disabled={busy}>
                Save name changes
              </button>
            </form>
          </>
        )}
        <div className="sadhana-profile-panel sadhana-profile-wide">
          <h2>{phoneVerificationOnly ? 'Verify your contact number' : 'Contact information'}</h2>
          <div className="sadhana-profile-fields">
            <label>
              Email address
              <input readOnly aria-readonly="true" value={profile.email} />
              <small>To change your email address, contact an academy administrator.</small>
            </label>
            <label>
              Current phone number
              <input readOnly aria-readonly="true" value={profile.phone || 'Not added'} />
              <small>{profile.phoneVerified ? 'Verified' : 'Not verified'}</small>
            </label>
          </div>
          {step === 'edit' ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void run(async () => {
                  if (!/^\+[1-9]\d{7,14}$/.test(pendingPhone))
                    throw Error('Enter your number in international format, e.g. +447700900123');
                  await cloud.beginPhoneChange(pendingPhone);
                  setStep('verify');
                  setNotice('Verification code requested for the new number.');
                });
              }}
            >
              <label>
                {phoneVerificationOnly ? 'Mobile number' : 'New phone number'}
                <input
                  type="tel"
                  autoComplete="tel"
                  placeholder="+447700900123"
                  value={pendingPhone}
                  onChange={(e) => setPendingPhone(e.target.value.trim())}
                />
              </label>
              <button disabled={busy || !pendingPhone}>
                {busy
                  ? 'Sending…'
                  : phoneVerificationOnly
                    ? 'Send SMS code'
                    : 'Send verification code'}
              </button>
            </form>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void run(async () => {
                  await cloud.verifyPhoneChange(code);
                  let sync: Awaited<ReturnType<CloudSession['api']['syncMyVerifiedPhone']>>;
                  try {
                    sync = await cloud.api.syncMyVerifiedPhone();
                  } catch (error) {
                    const refreshed = await cloud.api.getMyProfile().catch(() => undefined);
                    if (refreshed?.phoneVerified) {
                      setProfile(refreshed);
                      setPendingPhone(refreshed.phone || '');
                      setCode('');
                      setStep('edit');
                      setNotice(
                        'Your number is verified. The family contact update did not finish; retry the update below.',
                      );
                    }
                    throw error;
                  }
                  const updated = sync.profile;
                  setProfile(updated);
                  if (!updated.phoneSyncRequired) onPhoneSyncResolved?.();
                  setCode('');
                  setStep('edit');
                  setPendingPhone(updated.phone || '');
                  setNotice(
                    !sync.eligible
                      ? 'Phone verified. Your Sadhana family profile is not linked to this sign-in yet, so there are no family contact records to update.'
                      : sync.updatedPeople
                        ? `Phone verified and updated across ${sync.updatedFamilies} family record${sync.updatedFamilies === 1 ? '' : 's'} and ${sync.updatedPeople} contact record${sync.updatedPeople === 1 ? '' : 's'}.`
                        : 'Phone verified. No linked Sadhana contact records needed updating.',
                  );
                });
              }}
            >
              <label>
                SMS verification code
                <input
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  required
                />
              </label>
              <div className="sadhana-profile-actions">
                <button type="submit" disabled={busy}>
                  {phoneVerificationOnly ? 'Verify and continue' : 'Verify number'}
                </button>
                <button type="button" disabled={busy} onClick={() => setStep('edit')}>
                  Cancel
                </button>
              </div>
            </form>
          )}
          {profile.phoneVerified && profile.phoneSyncRequired && profile.hasGuardianProfile && (
            <div className="sadhana-profile-phone-sync" role="status">
              <p>
                Your verified number is not yet reflected in all your Sadhana family contacts. Sync
                it to parent forms and child contacts that use your number.
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    const sync = await cloud.api.syncMyVerifiedPhone();
                    setProfile(sync.profile);
                    if (!sync.profile.phoneSyncRequired) onPhoneSyncResolved?.();
                    setPendingPhone(sync.profile.phone || '');
                    setNotice(
                      sync.updatedPeople
                        ? `Verified number synced across ${sync.updatedFamilies} family record${sync.updatedFamilies === 1 ? '' : 's'} and ${sync.updatedPeople} contact record${sync.updatedPeople === 1 ? '' : 's'}.`
                        : 'Your verified number is already up to date.',
                    );
                  })
                }
              >
                Update my Sadhana contact details
              </button>
            </div>
          )}
          <p className="sadhana-profile-hint">
            {phoneVerificationOnly
              ? 'We will not mark this number as verified until you enter the correct SMS code.'
              : 'Changing your number does not change student access or guardian approval. Your existing email stays unchanged.'}
          </p>
        </div>
      </div>
      {!phoneVerificationOnly && familyStudents.length > 0 && (
        <section className="sadhana-family-profiles" aria-label="My children profiles">
          <div>
            <span className="eyebrow">FAMILY</span>
            <h2>My children</h2>
            <p>Update each child’s portal name and profile picture.</p>
          </div>
          <div className="sadhana-family-profile-grid">
            {groupFamilyStudents(familyStudents, familyDisplayNames).map((group) => (
              <FamilyStudentGroupProfile
                key={group.students.map(familyStudentKey).join(':')}
                cloud={cloud}
                group={group}
              />
            ))}
          </div>
        </section>
      )}
      {error && (
        <p role="alert" className="sadhana-profile-error">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="sadhana-profile-success">
          {notice}
        </p>
      )}
    </section>
  );
}
