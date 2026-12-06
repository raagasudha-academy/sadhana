import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { compactSource } from '../../sourceText';
const teacher = readFileSync('app/src/TeacherWorkspace.tsx', 'utf8');
const materials = readFileSync('app/src/HomeworkMaterials.tsx', 'utf8');
const homeworkStyles = readFileSync('app/src/homeworkIcons.css', 'utf8');
const media = compactSource(readFileSync('backend/src/homeworkMediaPolicy.ts', 'utf8'));
describe('v13.6.1 homework scope regression', () => {
  it('keeps upload controls in the teacher form without published-card materials panel', () => {
    expect(teacher).toContain('Attachments · {homeworkAttachmentCount}/4');
    expect(teacher.indexOf('Attachments · {homeworkAttachmentCount}/4')).toBeLessThan(
      teacher.indexOf('Publish homework'),
    );
    expect(teacher).toContain('multiple');
    expect(teacher).toContain('Add attachments');
    expect(teacher).not.toContain('<TeacherHomeworkMaterials');
  });
  it('offers PDF, Word, Excel, and CSV homework attachments', () => {
    expect(materials).not.toContain('Document (soon)');
    expect(teacher).toContain(
      'Add up to four images, documents, spreadsheets, audio files, or videos.',
    );
    expect(readFileSync('app/src/homeworkMediaPolicy.ts', 'utf8')).toContain('application/pdf');
    expect(readFileSync('app/src/homeworkMediaPolicy.ts', 'utf8')).toContain('.xlsx');
  });
  it('retains the four-file attachment limit and per-file type/size policy', () => {
    expect(media).toContain('5_000_000');
    expect(media).toContain('image/jpeg');
    expect(media).toContain('image/png');
    expect(media).toContain('image/webp');
    expect(media).toContain(compactSource('mimes.length > 4'));
    expect(media).toContain(compactSource('mimes.length > 4'));
    expect(media).toContain("'video/mp4'");
    expect(media).toContain("'audio/mp4'");
    expect(compactSource(teacher)).toContain('setEditingHomework({id,version})');
  });
  it('enables a WhatsApp update by default when editing and keeps the current preview as fallback', () => {
    expect(teacher).toContain("setHomeworkWhatsAppDraft({ enabled: true, message: '' })");
    expect(teacher).toContain('homeworkWhatsAppDraft.message.trim() ||');
    expect(teacher).toContain("title: wasEditing ? 'Homework updated' : 'New homework'");
  });
  it('renders a single full-sized switch track in the teacher homework form', () => {
    expect(homeworkStyles).toContain('grid-template-columns: 44px minmax(0, 1fr);');
    expect(homeworkStyles).toContain('height: 26px;');
    expect(homeworkStyles).not.toContain('grid-template-columns: 18px 18px minmax(0, 1fr);');
  });
  it('locks homework feedback after review and labels the action Reviewed', () => {
    expect(teacher).toContain('row.reviewedAt');
    expect(teacher).toContain("'Reviewed'");
    expect(teacher).toContain('is-reviewed');
  });
});
