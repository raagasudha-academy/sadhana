type Row = Record<string, unknown>;

const normalizedName = (value: unknown) =>
  typeof value === 'string' ? value.normalize('NFKC').trim().toLocaleLowerCase('en-GB') : '';

/** A dated teacher assignment takes precedence over the master class. */
export function scopeSwaraMitraTeacherSchedule(
  rows: Row[],
  classes: Row[],
  teacherId: string,
): Row[] {
  const masters = new Map(classes.map((row) => [row.id, row]));
  const teacherNames = new Set(
    classes
      .filter((row) => row.teacherId === teacherId)
      .map((row) => normalizedName(row.teacher))
      .filter(Boolean),
  );
  return rows.filter((row) => {
    if (row.recordType !== 'class-session') return false;
    const master = masters.get(row.classId);
    if (!master || master.archived === true || master.lifecycleStatus === 'archived') return false;
    if (typeof row.teacherId === 'string' && row.teacherId) {
      const sessionName = normalizedName(row.teacher);
      return (
        row.teacherId === teacherId &&
        (!sessionName || !teacherNames.size || teacherNames.has(sessionName))
      );
    }
    if (master.teacherId !== teacherId) return false;
    // Legacy sessions may only carry a teacher name. An explicit different name
    // must never inherit the master's authorization.
    const sessionName = normalizedName(row.teacher);
    const masterName = normalizedName(master.teacher);
    if (
      Array.isArray(row.sessionOverrideFields) &&
      row.sessionOverrideFields.includes('teacher') &&
      !sessionName
    )
      return false;
    return Boolean(masterName && (!sessionName || sessionName === masterName));
  });
}
