import assert from 'node:assert/strict';
import test from 'node:test';
import { contactPreferenceLocation, legacyInheritedPhone } from '../guardianPhoneInheritance.ts';

test('resolves explicit phone preferences in canonical and legacy records in priority order', () => {
  const guardian = { phoneSource: 'guardian', guardianPersonId: 'guardian' };
  const own = { phoneSource: 'student' };
  assert.deepEqual(
    contactPreferenceLocation({
      studentProfile: { contactPreferences: guardian },
      contactPreferences: own,
    }),
    ['studentProfile.contactPreferences', guardian],
  );
  assert.deepEqual(contactPreferenceLocation({ contactPreferences: own }), [
    'contactPreferences',
    own,
  ]);
  assert.deepEqual(
    contactPreferenceLocation({
      legacyPayload: { studentProfile: { contactPreferences: guardian } },
    }),
    ['legacyPayload.studentProfile.contactPreferences', guardian],
  );
  assert.deepEqual(contactPreferenceLocation({ legacyPayload: { contactPreferences: own } }), [
    'legacyPayload.contactPreferences',
    own,
  ]);
  assert.equal(contactPreferenceLocation({ contactPreferences: { phoneSource: null } }), undefined);
});

test('legacy inheritance accepts only unambiguous child contacts', () => {
  const old = '+447700900111';
  const child = { phone: old, legacyPayload: { relationship: 'child', phone: old } };
  assert.equal(legacyInheritedPhone(child, old), true);
  assert.equal(
    legacyInheritedPhone({ phone: '', legacyPayload: { relationship: 'child' } }, ''),
    true,
  );
  for (const candidate of [
    { ...child, phone: '+447700900222' },
    { ...child, legacyPayload: { ...child.legacyPayload, phone: '+447700900222' } },
    { ...child, legacyPayload: { ...child.legacyPayload, adultConfirmed: true } },
    { ...child, legacyPayload: { ...child.legacyPayload, relationship: 'adult' } },
    { ...child, studentProfile: { contactPreferences: { phoneSource: 'student' } } },
    {},
  ])
    assert.equal(legacyInheritedPhone(candidate, old), false);
  assert.equal(legacyInheritedPhone(child, ''), false);
});
