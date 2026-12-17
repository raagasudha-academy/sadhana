/** Limit the Charu projection to the fields needed for class-scoped answers. */
export function projectSwaraMitraEnrolments(
  enrolments: Array<Record<string, unknown>>,
  students: Array<Record<string, unknown>>,
  classNames: ReadonlyMap<string, string>,
  includeIds = false,
) {
  const studentsById = new Map(
    students.filter((row) => row.archived !== true).map((row) => [row.id, row]),
  );
  return enrolments.flatMap((row) => {
    if (row.status !== 'active' || row.archived === true) return [];
    const student = studentsById.get(String(row.studentId));
    const className = classNames.get(String(row.classId));
    if (!student || typeof student.name !== 'string' || !className) return [];
    return [
      {
        studentName: student.name,
        ...(includeIds ? { studentId: row.studentId } : {}),
        ...(typeof student.rollNumber === 'string' && student.rollNumber
          ? { rollNumber: student.rollNumber }
          : {}),
        classId: row.classId,
        className,
        status: row.status,
        ...(typeof row.startDate === 'string' ? { startDate: row.startDate } : {}),
        ...(typeof row.endDate === 'string' && row.endDate ? { endDate: row.endDate } : {}),
      },
    ];
  });
}
