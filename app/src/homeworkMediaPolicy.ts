const homeworkMediaTypes: Record<
  string,
  { kind: 'image' | 'audio' | 'video' | 'document' | 'spreadsheet'; max: number }
> = {
  'image/jpeg': { kind: 'image', max: 5_000_000 },
  'image/png': { kind: 'image', max: 5_000_000 },
  'image/webp': { kind: 'image', max: 5_000_000 },
  'image/heic': { kind: 'image', max: 10_000_000 },
  'image/heif': { kind: 'image', max: 10_000_000 },
  'audio/mpeg': { kind: 'audio', max: 20_000_000 },
  'audio/mp4': { kind: 'audio', max: 20_000_000 },
  'audio/x-m4a': { kind: 'audio', max: 20_000_000 },
  'audio/webm': { kind: 'audio', max: 20_000_000 },
  'audio/aac': { kind: 'audio', max: 20_000_000 },
  'audio/wav': { kind: 'audio', max: 20_000_000 },
  'audio/x-wav': { kind: 'audio', max: 20_000_000 },
  'video/mp4': { kind: 'video', max: 100_000_000 },
  'video/quicktime': { kind: 'video', max: 100_000_000 },
  'video/3gpp': { kind: 'video', max: 100_000_000 },
};

const teacherHomeworkMediaTypes = {
  ...homeworkMediaTypes,
  'application/pdf': { kind: 'document', max: 20_000_000 },
  'application/msword': { kind: 'document', max: 20_000_000 },
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': {
    kind: 'document',
    max: 20_000_000,
  },
  'application/vnd.ms-excel': { kind: 'spreadsheet', max: 20_000_000 },
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': {
    kind: 'spreadsheet',
    max: 20_000_000,
  },
  'text/csv': { kind: 'spreadsheet', max: 10_000_000 },
};

export const homeworkMediaAccept =
  'image/jpeg,image/png,image/webp,image/heic,image/heif,audio/mpeg,audio/mp4,audio/x-m4a,audio/webm,audio/aac,audio/wav,audio/x-wav,video/mp4,video/quicktime,video/3gpp,.jpg,.jpeg,.png,.webp,.heic,.heif,.mp3,.m4a,.webm,.aac,.wav,.mp4,.mov,.3gp';
export const teacherHomeworkMediaAccept = `${homeworkMediaAccept},application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv,.pdf,.doc,.docx,.xls,.xlsx,.csv`;

export const homeworkMimeForFile = (file: File) => {
  if (file.type && file.type !== 'application/octet-stream') return file.type;
  const extension = file.name.split('.').pop()?.toLowerCase();
  const byExtension: Record<string, string> = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    heic: 'image/heic',
    heif: 'image/heif',
    mp3: 'audio/mpeg',
    m4a: 'audio/mp4',
    webm: 'audio/webm',
    aac: 'audio/aac',
    wav: 'audio/wav',
    mp4: 'video/mp4',
    mov: 'video/quicktime',
    '3gp': 'video/3gpp',
    pdf: 'application/pdf',
    doc: 'application/msword',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xls: 'application/vnd.ms-excel',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    csv: 'text/csv',
  };
  return (
    (!file.type || file.type === 'application/octet-stream'
      ? byExtension[extension || '']
      : file.type) || ''
  );
};

export const homeworkFileAllowed = (file: File) => {
  const rule = homeworkMediaTypes[homeworkMimeForFile(file)];
  return !!rule && file.size > 0 && file.size <= rule.max;
};
export const teacherHomeworkFileAllowed = (file: File) => {
  const rule =
    teacherHomeworkMediaTypes[homeworkMimeForFile(file) as keyof typeof teacherHomeworkMediaTypes];
  return !!rule && file.size > 0 && file.size <= rule.max;
};

export const homeworkSelectionAllowed = (mimes: string[]) => {
  if (mimes.length > 4) return false;
  return mimes.every((mime) => Boolean(homeworkMediaTypes[mime]));
};
export const teacherHomeworkSelectionAllowed = (mimes: string[]) => {
  if (mimes.length > 4) return false;
  return mimes.every((mime) =>
    Boolean(teacherHomeworkMediaTypes[mime as keyof typeof teacherHomeworkMediaTypes]),
  );
};

export const learnerHomeworkSelectionAllowed = (mimes: string[]) => {
  if (mimes.length > 4) return false;
  return mimes.every((mime) => Boolean(homeworkMediaTypes[mime]));
};

export const homeworkMediaMaxBytes = (mime: string) => homeworkMediaTypes[mime]?.max || 0;
