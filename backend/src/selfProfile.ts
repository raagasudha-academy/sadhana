import { ownProfilePhoto } from './profilePhotos.ts';
import {
  CognitoIdentityProviderClient,
  ListUsersCommand,
  AdminUpdateUserAttributesCommand,
} from '@aws-sdk/client-cognito-identity-provider';
import { httpError } from './model.ts';
import { verifiedPhoneState, syncVerifiedPhone } from './verifiedPhoneSync.ts';
const client = new CognitoIdentityProviderClient({});
const pool = () => {
  const id = process.env.SADHANA_COGNITO_USER_POOL_ID;
  if (!id) throw Error('Cognito pool is not configured');
  return id;
};
async function ownUser(sub: string) {
  if (!/^[0-9a-f-]{36}$/i.test(sub)) throw httpError(403, 'Invalid authenticated identity');
  const result = await client.send(
    new ListUsersCommand({ UserPoolId: pool(), Filter: `sub = "${sub}"`, Limit: 2 }),
  );
  const users = (result.Users || []).filter((u) =>
    u.Attributes?.some((a) => a.Name === 'sub' && a.Value === sub),
  );
  if (users.length !== 1 || !users[0].Username) throw httpError(404, 'Account not found');
  return users[0];
}
function attr(u: any, name: string) {
  return u.Attributes?.find((x: any) => x.Name === name)?.Value || '';
}
async function profileFor(sub: string, u: any) {
  const a = (name: string) => attr(u, name);
  const phone = a('phone_number');
  const email = a('email');
  const phoneState =
    a('email_verified') === 'true'
      ? await verifiedPhoneState(
          sub,
          email.trim().toLowerCase(),
          phone,
          a('phone_number_verified') === 'true',
        )
      : {
          hasGuardianProfile: false,
          phoneSyncRequired: false,
          phoneVerificationRequired: !phone || a('phone_number_verified') !== 'true',
          registeredPhone: '',
        };
  return {
    name: a('name'),
    givenName: a('given_name'),
    familyName: a('family_name'),
    email,
    emailVerified: a('email_verified') === 'true',
    phone,
    phoneVerified: a('phone_number_verified') === 'true',
    ...phoneState,
    photoUrl: await ownProfilePhoto(sub),
  };
}
export async function getOwnProfile(sub: string) {
  const u = await ownUser(sub);
  return profileFor(sub, u);
}
export async function syncOwnVerifiedPhone(sub: string) {
  const u = await ownUser(sub);
  const email = attr(u, 'email').trim().toLowerCase();
  const phone = attr(u, 'phone_number');
  if (attr(u, 'email_verified') !== 'true')
    throw httpError(403, 'Verify your sign-in email before updating family contact details.');
  if (attr(u, 'phone_number_verified') !== 'true' || !/^\+[1-9]\d{7,14}$/.test(phone))
    throw httpError(409, 'Verify your phone number by SMS before updating family contact details.');
  const result = await syncVerifiedPhone(sub, email, phone);
  console.info('Verified own phone synced to Sadhana contact records', {
    subject: sub,
    updatedFamilies: result.updatedFamilies,
    updatedPeople: result.updatedPeople,
  });
  return { ...result, profile: await profileFor(sub, u) };
}
export function validateNameUpdate(value: any) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).sort().join(',') !== 'familyName,givenName,name'
  )
    throw httpError(400, 'Only name, givenName and familyName may be changed.');
  const result: any = {};
  for (const key of ['name', 'givenName', 'familyName'] as const) {
    const v = value[key];
    if (typeof v !== 'string' || !v.trim() || v.trim().length > 90 || /[\x00-\x1f\x7f<>]/.test(v))
      throw httpError(400, 'Enter a valid name (maximum 90 characters).');
    result[key] = v.trim().replace(/\s+/g, ' ');
  }
  return result as { name: string; givenName: string; familyName: string };
}
export async function saveOwnProfile(sub: string, value: any) {
  const data = validateNameUpdate(value);
  const user = await ownUser(sub);
  await client.send(
    new AdminUpdateUserAttributesCommand({
      UserPoolId: pool(),
      Username: user.Username!,
      UserAttributes: [
        { Name: 'name', Value: data.name },
        { Name: 'given_name', Value: data.givenName },
        { Name: 'family_name', Value: data.familyName },
      ],
    }),
  );
  console.info('Sadhana own profile names updated', { subject: sub });
  return getOwnProfile(sub);
}
