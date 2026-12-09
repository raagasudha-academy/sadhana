/** M10 read-only compatibility projections. No migration writes or legacy table access. */
const validInstitution = (x) => x === 'raaga' || x === 'sruti';
const hasScope = (item, inst) =>
  Array.isArray(item.institutionIds) && item.institutionIds.includes(inst);
const requiredText = (x) => typeof x === 'string' && x.length > 0;
const cleanLegacy = (raw) => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !requiredText(raw.id)) return null;
  const { PK, SK, GSI1PK, GSI1SK, GSI2PK, GSI2SK, entityType, ...record } = raw;
  return record;
};
const name = (x) =>
  [x.firstName, x.middleName, x.lastName].filter(requiredText).join(' ').trim() ||
  x.displayName ||
  '';
const addressLocation = (...addresses) => {
  for (const address of addresses) {
    if (!address || typeof address !== 'object' || Array.isArray(address)) continue;
    for (const field of ['town', 'city']) {
      const value = typeof address[field] === 'string' ? address[field].trim() : '';
      if (value) return value;
    }
  }
  return '';
};
export function projectM10Directory(entity, items, inst, people = []) {
  if (!validInstitution(inst)) throw Error('M10_INVALID_INSTITUTION');
  if (!['students', 'families', 'enrolments'].includes(entity))
    throw Error('M10_INVALID_DIRECTORY_ENTITY');
  if (!Array.isArray(items)) throw Error('M10_INVALID_DIRECTORY_ITEMS');
  const result = [];
  for (const item of items) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw Error('M10_INVALID_RECORD');
    if (entity === 'students') {
      if (
        !hasScope(item, inst) ||
        !Array.isArray(item.personTypes) ||
        !item.personTypes.includes('student')
      )
        continue;
      const legacy = cleanLegacy(item.legacyPayload);
      if (legacy) {
        // The legacy rollNumber is global to the old record and can belong to
        // another academy. Only expose the roll assigned in this academy.
        const { rollNumber: _legacyRollNumber, ...legacyFields } = legacy;
        const location =
          legacy.location ||
          legacy.preferredLocationId ||
          addressLocation(legacy.address, legacy.contactAddress);
        result.push({
          ...legacyFields,
          ...(location ? { location } : {}),
          version: item.version ?? legacy.version ?? 1,
          rollNumber: item.studentProfile?.rollNumbers?.[inst] || '',
        });
        continue;
      }
      if (!requiredText(item.personId) || !requiredText(item.familyId) || !requiredText(name(item)))
        throw Error('M10_INCOMPLETE_STUDENT');
      const location =
        item.location ||
        item.studentProfile?.preferredLocationId ||
        addressLocation(item.address, item.contactAddress);
      // A guardian who is also enrolled as a learner shares one canonical
      // person record. Preserve that relationship in the legacy-facing view;
      // otherwise the UI incorrectly labels the parent as a child.
      const isParentStudent = item.personTypes.includes('guardian');
      result.push({
        id: item.personId,
        name: name(item),
        phone: item.phone || '',
        ...(location ? { location } : {}),
        familyId: item.familyId,
        createdIn: inst,
        visibleIn: item.institutionIds,
        archived: item.status === 'archived',
        version: item.version ?? 1,
        registrationType: 'family',
        relationship: isParentStudent ? 'parent_guardian' : 'child',
        adultConfirmed: isParentStudent,
        rollNumber: item.studentProfile?.rollNumbers?.[inst] || '',
      });
    } else if (entity === 'families') {
      if (!hasScope(item, inst)) continue;
      const legacy = cleanLegacy(item.legacyPayload);
      if (legacy) {
        const location =
          legacy.location ||
          legacy.preferredLocationId ||
          addressLocation(legacy.address, legacy.contactAddress);
        result.push({
          ...legacy,
          ...(location ? { location } : {}),
          version: item.version ?? legacy.version ?? 1,
          familyNumber: item.familyNumber || legacy.familyNumber || '',
        });
        continue;
      }
      // Join the M9 primary contact. Never guess the guardian identity or use a foreign-institution person.
      const contact = people.find(
        (p) => p.personId === item.primaryContactPersonId && hasScope(p, inst),
      );
      if (
        !contact ||
        !requiredText(name(contact)) ||
        !requiredText(contact.phone) ||
        !requiredText(item.familyId)
      )
        throw Error('M10_FAMILY_CONTACT_JOIN_REQUIRED');
      const location =
        item.location ||
        item.preferredLocationId ||
        contact.location ||
        contact.preferredLocationId ||
        addressLocation(item.address, item.contactAddress, contact.address, contact.contactAddress);
      result.push({
        id: item.familyId,
        familyNumber: item.familyNumber || '',
        parentName: name(contact),
        phone: contact.phone,
        ...(location ? { location } : {}),
        createdIn: inst,
        visibleIn: item.institutionIds,
        archived: item.status === 'archived',
        version: item.version ?? 1,
      });
    } else {
      if (item.institutionId !== inst) continue;
      const legacy = cleanLegacy(item.legacyPayload);
      if (legacy) {
        result.push({
          ...legacy,
          id: item.enrolmentId,
          institution: inst,
          studentId: item.studentId,
          classId: item.classId,
          status: item.status ?? legacy.status ?? '',
          startDate: item.startDate,
          endDate: item.endDate || '',
          archived: item.status === 'archived',
          version: item.version ?? legacy.version ?? 1,
        });
        continue;
      }
      if (
        !requiredText(item.enrolmentId) ||
        !requiredText(item.studentId) ||
        !requiredText(item.classId) ||
        !requiredText(item.startDate)
      )
        throw Error('M10_INCOMPLETE_ENROLMENT');
      result.push({
        id: item.enrolmentId,
        institution: inst,
        studentId: item.studentId,
        classId: item.classId,
        status: item.status,
        startDate: item.startDate,
        endDate: item.endDate || '',
        archived: item.status === 'archived',
        version: item.version ?? 1,
      });
    }
  }
  const ids = new Set();
  for (const record of result) {
    if (ids.has(record.id)) throw Error('M10_DUPLICATE_DIRECTORY_ID');
    ids.add(record.id);
  }
  return { records: result, more: false };
}
