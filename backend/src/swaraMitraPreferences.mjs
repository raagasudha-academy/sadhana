/** Cognito-protected teacher/admin controls for student WhatsApp delivery. */
import { groupEligibleSwaraMitraRecipients } from './swaraMitraRecipientGroups.mjs';

export async function swaraMitraPreferencesRoute(context, deps, access, env = process.env) {
  if (env.SADHANA_ENTITY_TABLE_SET !== 'final') return undefined;
  const { parts, method, query = {}, claims, event = {} } = context;
  if (parts?.[0] !== 'integrations' || parts?.[1] !== 'swaramitra' || parts?.[2] !== 'preferences')
    return undefined;
  if (env.SADHANA_DATA_MODE === 'split' || env.SADHANA_ENTITY_FINAL_ACK !== 'enabled')
    return { status: 503, body: { error: 'Canonical tables not acknowledged.' } };
  if (env.SADHANA_SWARAMITRA_WHATSAPP !== 'enabled')
    return { status: 503, body: { error: 'SwaraMitra communication settings are disabled.' } };
  if (!claims?.sub) return { status: 401, body: { error: 'Sign in to Sadhana.' } };
  const inst = query.institution ?? context.inst;
  if (inst !== 'raaga' && inst !== 'sruti')
    return { status: 400, body: { error: 'Invalid academy.' } };

  const isList = method === 'GET' && parts.length === 3;
  const isHistory = method === 'GET' && parts.length === 4 && parts[3] === 'history';
  const isUpdate = method === 'PATCH' && parts.length === 4;
  const isSend = method === 'POST' && parts.length === 4 && parts[3] === 'send';
  const isEnrolmentChange =
    method === 'POST' && parts.length === 4 && parts[3] === 'enrolment-change';
  if (!isList && !isHistory && !isUpdate && !isSend && !isEnrolmentChange) return undefined;
  const classId = isList ? query.classId : undefined;
  let input;
  if (isUpdate || isSend || isEnrolmentChange) {
    try {
      input = event.body
        ? JSON.parse(
            event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body,
          )
        : {};
    } catch {
      return { status: 400, body: { error: 'Invalid JSON.' } };
    }
    if (!input || typeof input !== 'object' || Array.isArray(input))
      return { status: 400, body: { error: 'Invalid settings.' } };
  }
  access.view(claims, inst);
  const isAdmin = access.permittedInstitutions(claims).includes(inst);
  if (isEnrolmentChange) {
    access.admin(claims, inst);
    if (typeof input.enrolmentId !== 'string' || !input.enrolmentId.trim())
      return { status: 400, body: { error: 'Enrolment ID is required.' } };
    const enrolments = (await deps.core('enrolments', inst, claims))?.records ?? [];
    const enrolment = enrolments.find((row) => row.id === input.enrolmentId);
    if (!enrolment || enrolment.institution !== inst)
      return { status: 404, body: { error: 'Enrolment not found in this academy.' } };
    const ended = enrolment.archived === true || enrolment.status === 'archived';
    const active = enrolment.archived === false || enrolment.status === 'active';
    if (!ended && !active)
      return { status: 409, body: { error: 'Enrolment state is not ready for notification.' } };
    const classes = await deps.directory('classes', inst, claims);
    const targetClass = (classes?.records ?? []).find((row) => row.id === enrolment.classId);
    const recipients = await deps.preferences.listRecipients(inst, [enrolment.studentId]);
    const student = recipients.find((row) => row.studentId === enrolment.studentId);
    if (!student || student.whatsappAllowed !== true || student.whatsappReady !== true)
      return {
        status: 200,
        body: { queued: 0, eligible: 0, status: 'not-eligible' },
      };
    const action = ended ? 'ended' : 'added';
    const className = String(targetClass?.name || targetClass?.className || 'your class');
    const academyName = inst === 'raaga' ? 'Raaga Sudha' : 'Śruti Vedam';
    const title = ended ? 'Class enrolment ended' : 'Class enrolment added';
    const message = ended
      ? `Your enrolment in ${className} at ${academyName} has ended. Contact the academy if you have questions.`
      : `You have been enrolled in ${className} at ${academyName} from ${enrolment.startDate || 'now'}. Open Sadhana to view class details.`;
    const result = await deps.outbox.enqueue({
      institution: inst,
      classId: enrolment.classId,
      className,
      studentIds: [enrolment.studentId],
      resourceId: `enrolment:${enrolment.id}:${action}`,
      title,
      message,
      requestId: `enrolment:${inst}:${enrolment.id}:${action}`,
      membershipChange: {
        enrolmentId: enrolment.id,
        expectedStatus: ended ? 'archived' : 'active',
      },
    });
    return {
      status: 201,
      body: {
        queued: result.queued,
        eligible: 1,
        status: result.queued ? 'queued' : 'already-queued',
      },
    };
  }
  if (isHistory) {
    let classScope;
    if (!isAdmin) {
      const teacher = await deps.directory('teacherMe', inst, claims);
      if (!teacher?.linked || !teacher.teacherId)
        return { status: 403, body: { error: 'Verified academy teacher required.' } };
      const classes = await deps.directory('classes', inst, claims);
      classScope = (classes?.records ?? [])
        .filter(
          (row) =>
            row.teacherId === teacher.teacherId &&
            row.archived !== true &&
            row.lifecycleStatus !== 'archived',
        )
        .map((row) => row.id);
    }
    const limit = Number(query.limit) || 20;
    return { status: 200, body: await deps.outbox.history(inst, limit, classScope) };
  }

  const requestedClassId = isList ? classId : input.classId;
  if (typeof requestedClassId !== 'string' || !requestedClassId.trim())
    return { status: 400, body: { error: 'Choose a class.' } };

  const classes = await deps.directory('classes', inst, claims);
  const targetClass = (classes?.records ?? []).find(
    (row) =>
      row.id === requestedClassId && row.archived !== true && row.lifecycleStatus !== 'archived',
  );
  if (!targetClass) return { status: 404, body: { error: 'Active class not found.' } };

  let assignedClassIds;
  if (!isAdmin) {
    const teacher = await deps.directory('teacherMe', inst, claims);
    if (!teacher?.linked || !teacher.teacherId)
      return { status: 403, body: { error: 'Verified academy teacher required.' } };
    assignedClassIds = new Set(
      (classes?.records ?? [])
        .filter(
          (row) =>
            row.teacherId === teacher.teacherId &&
            row.archived !== true &&
            row.lifecycleStatus !== 'archived',
        )
        .map((row) => row.id),
    );
    if (!assignedClassIds.has(requestedClassId))
      return { status: 403, body: { error: 'This class is not assigned to you.' } };
  }
  const enrolmentRows = isAdmin
    ? ((await deps.core('enrolments', inst, claims))?.records ?? [])
    : ((await deps.teacherEnrolments(inst, assignedClassIds))?.records ?? []);
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/London',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const studentIds = [
    ...new Set(
      enrolmentRows
        .filter(
          (row) =>
            row.classId === requestedClassId &&
            row.archived !== true &&
            row.status !== 'inactive' &&
            (!row.startDate || row.startDate <= today) &&
            (!row.endDate || row.endDate >= today),
        )
        .map((row) => row.studentId)
        .filter((id) => typeof id === 'string'),
    ),
  ];
  if (isList) {
    const records = await deps.preferences.list(inst, studentIds);
    return { status: 200, body: { records } };
  }
  if (isSend) {
    const { resourceId, title, message, requestId, recipientStudentId } = input;
    if (
      typeof resourceId !== 'string' ||
      !resourceId.trim() ||
      typeof title !== 'string' ||
      !title.trim() ||
      title.length > 120 ||
      typeof message !== 'string' ||
      !message.trim() ||
      message.length > 1000 ||
      typeof requestId !== 'string' ||
      !/^[0-9a-f-]{36}$/i.test(requestId)
    )
      return { status: 400, body: { error: 'Provide a short message and unique request ID.' } };
    const recipients = await deps.preferences.listRecipients(inst, studentIds);
    if (
      recipientStudentId !== undefined &&
      (typeof recipientStudentId !== 'string' || !studentIds.includes(recipientStudentId))
    )
      return { status: 403, body: { error: 'Student is not actively enrolled in this class.' } };
    const eligibleRecipients = recipients
      .filter((record) => record.whatsappAllowed === true && record.whatsappReady === true)
      .filter(
        (record) => recipientStudentId === undefined || record.studentId === recipientStudentId,
      );
    const eligibleIds = eligibleRecipients.map((record) => record.studentId);
    const recipientGroups =
      recipientStudentId === undefined
        ? groupEligibleSwaraMitraRecipients(eligibleRecipients)
        : undefined;
    const result = await deps.outbox.enqueue({
      institution: inst,
      classId: requestedClassId,
      className: String(targetClass.name || targetClass.className || targetClass.title || 'Class'),
      studentIds: recipientGroups ? [] : eligibleIds,
      ...(recipientGroups ? { recipientGroups } : {}),
      resourceId,
      title: title.trim(),
      message: message.trim(),
      requestId,
    });
    return {
      status: 201,
      body: {
        queued: result.queued,
        eligible: recipientGroups ? recipientGroups.length : eligibleIds.length,
        eligibleStudents: eligibleIds.length,
      },
    };
  }
  if (!studentIds.includes(parts[3]))
    return { status: 403, body: { error: 'Student is not actively enrolled in this class.' } };
  if (env.SADHANA_FINAL_CORE_WRITES !== 'enabled')
    return { status: 503, body: { error: 'Student communication settings are read-only.' } };
  const record = await deps.preferences.update(inst, parts[3], claims, {
    whatsappAllowed: input.whatsappAllowed,
  });
  return { status: 200, body: { record } };
}
