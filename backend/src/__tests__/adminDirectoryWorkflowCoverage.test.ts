import test from 'node:test';
import assert from 'node:assert/strict';
import { CognitoIdentityProviderClient } from '@aws-sdk/client-cognito-identity-provider';
import {
  listAdministrators,
  listTeacherVisibleAdministrators,
  listMessageAdministrators,
  changeAdministratorAccess,
  inviteAdministrator,
  updateAdministratorProfile,
} from '../adminDirectory.ts';

const manager = { sub: 'manager-sub', 'cognito:groups': ['sadhana-super-admin'] };
const staff = { sub: 'staff-sub', 'cognito:groups': ['sruti-viewer'] };
function fixture(t: any) {
  const oldPool = process.env.SADHANA_COGNITO_USER_POOL_ID;
  const oldPhoto = process.env.SADHANA_PROFILE_PHOTOS_BUCKET;
  process.env.SADHANA_COGNITO_USER_POOL_ID = 'test-pool';
  delete process.env.SADHANA_PROFILE_PHOTOS_BUCKET;
  t.after(() => {
    if (oldPool === undefined) delete process.env.SADHANA_COGNITO_USER_POOL_ID;
    else process.env.SADHANA_COGNITO_USER_POOL_ID = oldPool;
    if (oldPhoto === undefined) delete process.env.SADHANA_PROFILE_PHOTOS_BUCKET;
    else process.env.SADHANA_PROFILE_PHOTOS_BUCKET = oldPhoto;
  });
  const users: Record<string, any> = {
    alice: {
      Username: 'alice',
      Enabled: true,
      UserStatus: 'CONFIRMED',
      UserAttributes: [
        { Name: 'sub', Value: 'alice-sub' },
        { Name: 'given_name', Value: 'Alice' },
        { Name: 'family_name', Value: 'Rao' },
        { Name: 'name', Value: 'Mrs Alice Rao' },
        { Name: 'email', Value: 'alice@example.org' },
      ],
      groups: ['sruti-admin'],
    },
    protected: {
      Username: 'protected',
      Enabled: true,
      UserAttributes: [{ Name: 'sub', Value: 'protected-sub' }],
      groups: ['sadhana-super-admin'],
    },
    disabled: {
      Username: 'disabled',
      Enabled: false,
      UserAttributes: [{ Name: 'sub', Value: 'disabled-sub' }],
      groups: ['sruti-admin'],
    },
  };
  const calls: any[] = [];
  let failGrant = false;
  t.mock.method(CognitoIdentityProviderClient.prototype, 'send', async (command: any) => {
    calls.push(command);
    const i = command.input;
    assert.equal(i.UserPoolId, 'test-pool');
    const user = users[i.Username];
    switch (command.constructor.name) {
      case 'ListUsersInGroupCommand':
        return {
          Users: Object.values(users)
            .filter((u: any) => u.groups.includes(i.GroupName))
            .map((u: any) => ({ ...u, Attributes: u.UserAttributes })),
        };
      case 'AdminGetUserCommand':
        if (!user) throw Object.assign(Error('missing'), { name: 'UserNotFoundException' });
        return user;
      case 'AdminListGroupsForUserCommand':
        return { Groups: user.groups.map((GroupName: string) => ({ GroupName })) };
      case 'AdminCreateUserCommand': {
        if (user) throw Object.assign(Error('exists'), { name: 'UsernameExistsException' });
        users[i.Username] = {
          Username: i.Username,
          Enabled: true,
          UserAttributes: i.UserAttributes,
          groups: [],
        };
        return { User: users[i.Username] };
      }
      case 'AdminAddUserToGroupCommand':
        if (failGrant) throw Error('grant unavailable');
        user.groups.push(i.GroupName);
        return {};
      case 'AdminRemoveUserFromGroupCommand':
        user.groups = user.groups.filter((g: string) => g !== i.GroupName);
        return {};
      case 'AdminUpdateUserAttributesCommand':
        user.UserAttributes = [
          ...user.UserAttributes.filter(
            (a: any) => !i.UserAttributes.some((b: any) => a.Name === b.Name),
          ),
          ...i.UserAttributes,
        ];
        return {};
      default:
        throw Error(command.constructor.name);
    }
  });
  return {
    users,
    calls,
    failNextGrant: () => {
      failGrant = true;
    },
  };
}

test('administrator directories are scoped and only expose enabled message contacts', async (t) => {
  fixture(t);
  const admins = await listAdministrators('sruti', manager);
  assert.equal(admins.canManage, true);
  assert.equal(admins.records[0].displayName, 'Mrs Alice Rao');
  assert.equal(admins.records[0].title, 'Mrs');
  const viewer = await listTeacherVisibleAdministrators('sruti', staff);
  assert.equal(viewer.records.length, 2);
  const contacts = await listMessageAdministrators('sruti');
  assert.deepEqual(
    contacts.map((r) => r.sub),
    ['alice-sub'],
  );
  await assert.rejects(listAdministrators('sruti', staff), { status: 403 });
  await assert.rejects(listTeacherVisibleAdministrators('raaga', staff), { status: 403 });
});

test('manager invites, grants, updates and removes an existing administrator without deleting the login', async (t) => {
  const { users, calls } = fixture(t);
  const invited = await inviteAdministrator(
    { email: 'new@example.org', displayName: 'New Admin', institution: 'raaga' },
    manager,
  );
  assert.equal(invited.invited, true);
  assert.deepEqual(users['new@example.org'].groups, ['raagasudha-admin']);
  const change = { username: 'alice', institution: 'raaga', grant: true };
  assert.equal((await changeAdministratorAccess(change, manager)).unchanged, false);
  assert.equal((await changeAdministratorAccess(change, manager)).unchanged, true);
  await updateAdministratorProfile(
    { username: 'alice', firstName: 'Asha', lastName: 'Rao', title: 'Dr' },
    manager,
  );
  assert.equal(users.alice.UserAttributes.find((a: any) => a.Name === 'name').Value, 'Dr Asha Rao');
  await changeAdministratorAccess({ ...change, grant: false }, manager);
  assert.deepEqual(users.alice.groups, ['sruti-admin']);
  assert.equal(
    calls.some((c) => /DeleteUser|DisableUser/.test(c.constructor.name)),
    false,
  );
});

test('protected accounts, invalid targets and partial invitation failures are reported safely', async (t) => {
  const { users, calls, failNextGrant } = fixture(t);
  await assert.rejects(
    changeAdministratorAccess(
      { username: 'protected', institution: 'sruti', grant: false },
      manager,
    ),
    { status: 403 },
  );
  await assert.rejects(
    changeAdministratorAccess({ username: 'missing', institution: 'sruti', grant: true }, manager),
    { status: 404 },
  );
  await assert.rejects(
    updateAdministratorProfile(
      { username: 'disabled', firstName: 'A', lastName: 'B', title: '' },
      manager,
    ),
    { status: 409 },
  );
  await assert.rejects(
    inviteAdministrator({ email: 'a@example.org', displayName: 'A', institution: 'sruti' }, staff),
    { status: 403 },
  );
  assert.equal(
    calls.some((c) => c.constructor.name === 'AdminRemoveUserFromGroupCommand'),
    false,
  );
  failNextGrant();
  await assert.rejects(
    inviteAdministrator(
      { email: 'partial@example.org', displayName: 'Partial', institution: 'sruti' },
      manager,
    ),
    { status: 409 },
  );
  assert.ok(users['partial@example.org']);
  assert.deepEqual(users['partial@example.org'].groups, []);
});
