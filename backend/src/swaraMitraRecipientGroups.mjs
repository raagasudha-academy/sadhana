/** Group class notification recipients by their registered student phone number. */
export function groupEligibleSwaraMitraRecipients(records) {
  const byPhone = new Map();
  for (const record of records ?? []) {
    const studentId = typeof record?.studentId === 'string' ? record.studentId : '';
    const digits = String(record?.phone || '').replace(/\D/g, '');
    if (!studentId || digits.length < 8 || digits.length > 15) continue;
    const phone = `+${digits}`;
    const group = byPhone.get(phone) || { allStudentIds: new Set(), eligibleStudentIds: new Set() };
    group.allStudentIds.add(studentId);
    if (record.whatsappAllowed === true && record.whatsappReady === true)
      group.eligibleStudentIds.add(studentId);
    byPhone.set(phone, group);
  }
  return [...byPhone.values()]
    .filter((group) => group.eligibleStudentIds.size > 0)
    .map((group) => ({
      groupId: [...group.allStudentIds].sort()[0],
      studentIds: [...group.eligibleStudentIds],
    }));
}
