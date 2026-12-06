import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  homeworkMediaAllowed,
  teacherHomeworkMediaAllowed,
  validateHomeworkMediaCounts,
  validateTeacherHomeworkMediaCounts,
} from '../homeworkMediaPolicy.ts';

test('homework accepts up to four generic attachments', () => {
  assert.equal(validateHomeworkMediaCounts([]), true);
  assert.equal(validateHomeworkMediaCounts(['image/jpeg']), true);
  assert.equal(validateHomeworkMediaCounts(['image/jpeg', 'image/png']), true);
  assert.equal(
    validateHomeworkMediaCounts(['image/jpeg', 'image/png', 'image/webp', 'image/heic']),
    true,
  );
  assert.equal(
    validateHomeworkMediaCounts([
      'audio/mpeg',
      'audio/mp4',
      'audio/webm',
      'audio/aac',
      'audio/wav',
    ]),
    false,
  );
});

test('homework accepts audio and video attachments', () => {
  for (const mime of ['audio/mpeg', 'audio/mp4', 'audio/x-m4a', 'video/mp4']) {
    assert.equal(homeworkMediaAllowed(mime, 1000), true);
    assert.equal(validateHomeworkMediaCounts([mime]), true);
  }
  assert.equal(
    validateHomeworkMediaCounts(['image/jpeg', 'image/png', 'audio/mpeg', 'video/mp4']),
    true,
  );
  assert.equal(validateHomeworkMediaCounts(['audio/mpeg', 'audio/mp4']), true);
});

test('teacher attachments accept PDF, Word, Excel, and CSV with per-file limits', () => {
  for (const mime of [
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'text/csv',
  ]) {
    assert.equal(teacherHomeworkMediaAllowed(mime, 1000), true);
    assert.equal(validateTeacherHomeworkMediaCounts([mime]), true);
    assert.equal(homeworkMediaAllowed(mime, 1000), false);
    assert.equal(validateHomeworkMediaCounts([mime]), false);
  }
  assert.equal(teacherHomeworkMediaAllowed('application/pdf', 20_000_000), true);
  assert.equal(teacherHomeworkMediaAllowed('application/pdf', 20_000_001), false);
  assert.equal(
    teacherHomeworkMediaAllowed(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      20_000_001,
    ),
    false,
  );
  assert.equal(teacherHomeworkMediaAllowed('text/csv', 10_000_001), false);
  assert.equal(
    validateTeacherHomeworkMediaCounts(['image/jpeg', 'image/png', 'audio/mpeg', 'video/mp4']),
    true,
  );
  assert.equal(
    validateTeacherHomeworkMediaCounts([
      'image/jpeg',
      'image/png',
      'image/webp',
      'image/heic',
      'application/pdf',
    ]),
    false,
  );
});

test('each image is limited to 5 MB', () => {
  for (const mime of ['image/jpeg', 'image/png', 'image/webp']) {
    assert.equal(homeworkMediaAllowed(mime, 5_000_000), true);
    assert.equal(homeworkMediaAllowed(mime, 5_000_001), false);
    assert.equal(homeworkMediaAllowed(mime, 0), false);
  }
  for (const mime of ['image/heic', 'image/heif']) {
    assert.equal(homeworkMediaAllowed(mime, 10_000_000), true);
    assert.equal(homeworkMediaAllowed(mime, 10_000_001), false);
  }
});
