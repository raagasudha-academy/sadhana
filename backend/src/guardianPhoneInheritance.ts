type Person = Record<string, any>;

// Canonical records and older imports store preferences in different locations.
export function contactPreferenceLocation(person: Person) {
  const locations = [
    ['studentProfile.contactPreferences', person.studentProfile?.contactPreferences],
    ['contactPreferences', person.contactPreferences],
    [
      'legacyPayload.studentProfile.contactPreferences',
      person.legacyPayload?.studentProfile?.contactPreferences,
    ],
    ['legacyPayload.contactPreferences', person.legacyPayload?.contactPreferences],
  ] as const;
  return locations.find(
    ([, preferences]) =>
      preferences && typeof preferences === 'object' && typeof preferences.phoneSource === 'string',
  );
}

// Older admin-created children used a blank number to mean the family contact.
// Some older records copied the same number without recording its source.
export function legacyInheritedPhone(person: Person, previousGuardianPhone: string) {
  const legacy = person.legacyPayload;
  return Boolean(
    !contactPreferenceLocation(person) &&
    legacy?.relationship === 'child' &&
    legacy.adultConfirmed !== true &&
    (!person.phone || (previousGuardianPhone && person.phone === previousGuardianPhone)) &&
    (!legacy.phone || (previousGuardianPhone && legacy.phone === previousGuardianPhone)),
  );
}
