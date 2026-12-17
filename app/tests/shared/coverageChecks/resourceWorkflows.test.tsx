import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import SyllabusLibrary from '../../../src/features/learning/SyllabusLibrary';
import type { CloudSession } from '../../../src/CloudAuth';

vi.mock('../../../src/app/SwaraMitraAudience', () => ({ SwaraMitraAudience: () => null }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const change = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const click = (name: string | RegExp) =>
  fireEvent.click(screen.getAllByRole('button', { name })[0]);

test('teacher shares a folder resource, edits it and manages the folder lifecycle', async () => {
  let folders: any[] = [];
  let records: any[] = [];
  const api = {
    listLearningResources: vi.fn(async () => ({ folders, records, stages: [] })),
    listLearningResourceClasses: vi.fn(async () => ({
      records: [{ classId: 'c1', name: 'Chanting' }],
    })),
    createLearningResourceFolder: vi.fn(async (_inst, data) => {
      const folder = { ...data, id: 'f1', version: 1, status: 'active', resourceCount: 0 };
      folders = [folder];
      return { folder };
    }),
    updateLearningResourceFolder: vi.fn(async (_inst, _id, data) => {
      folders = [{ ...folders[0], ...data, version: 2 }];
      return { folder: folders[0] };
    }),
    createLearningResource: vi.fn(async (_inst, data) => {
      const record = { ...data, id: 'r1', version: 1, canManage: true };
      records = [record];
      folders = [{ ...folders[0], resourceCount: 1 }];
      return { record };
    }),
    updateLearningResource: vi.fn(async (_inst, _id, data) => {
      records = [{ ...records[0], ...data, version: (records[0].version || 0) + 1 }];
    }),
    deleteLearningResource: vi.fn(async () => {
      records = [];
      folders = [{ ...folders[0], resourceCount: 0 }];
    }),
    setLearningResourceFolderArchived: vi.fn(async (_inst, _id, data) => {
      folders = [
        {
          ...folders[0],
          status: data.archived ? 'archived' : 'active',
          version: folders[0].version + 1,
        },
      ];
    }),
    deleteLearningResourceFolder: vi.fn(async () => {
      folders = [];
    }),
  };
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  const cloud = {
    api,
    staff: { role: 'teacher', institutions: ['sruti'] },
  } as unknown as CloudSession;
  render(<SyllabusLibrary cloud={cloud} institution="sruti" canManageResources />);
  fireEvent.click(await screen.findByRole('tab', { name: 'Resources' }));
  await screen.findAllByRole('button', { name: 'Add folder' });
  click('Add folder');
  change('Folder name', 'Mantra Pushpam');
  fireEvent.click(screen.getByLabelText('Chanting'));
  click('Create folder');
  await screen.findByText('Folder created. Add resources inside it.');
  expect(api.createLearningResourceFolder).toHaveBeenCalledWith('sruti', {
    name: 'Mantra Pushpam',
    classIds: ['c1'],
  });
  click('Edit folder');
  change('Folder name', 'Mantra Pushpam scripts');
  click('Save folder');
  await screen.findByText('Folder updated.');
  click('Add resource');
  change('Title', 'Script');
  change(/Resource link/, 'https://example.org/script');
  change(/Version label/, '2026');
  click('Save content');
  await screen.findByText('Resource saved.');
  expect(api.createLearningResource).toHaveBeenCalledWith(
    'sruti',
    expect.objectContaining({
      title: 'Script',
      folderId: 'f1',
      classIds: ['c1'],
      versionLabel: '2026',
      status: 'draft',
    }),
  );
  click('Edit Script');
  change('Title', 'Script revised');
  change('Status', 'published');
  click('Save changes');
  await waitFor(() =>
    expect(api.updateLearningResource).toHaveBeenCalledWith(
      'sruti',
      'r1',
      expect.objectContaining({ title: 'Script revised', status: 'published', expectedVersion: 1 }),
    ),
  );
  await screen.findByRole('button', { name: 'Archive Script revised' });
  click('Archive Script revised');
  await screen.findByRole('button', { name: 'Republish' });
  click('Republish');
  click('Save changes');
  await screen.findByRole('button', { name: 'Archive Script revised' });
  click('Delete Script revised');
  await waitFor(() => expect(api.deleteLearningResource).toHaveBeenCalled());
  click('Archive folder');
  await screen.findByRole('button', { name: 'Restore folder' });
  click('Restore folder');
  await screen.findByRole('button', { name: 'Archive folder' });
  click('Delete folder Mantra Pushpam scripts');
  await screen.findByText('Folder deleted.');
  expect(api.deleteLearningResourceFolder).toHaveBeenCalledWith('sruti', 'f1', expect.any(Number));
}, 30000);

test('administrator publishes and updates a syllabus stage', async () => {
  let records: any[] = [];
  const api = {
    listLearningResources: vi.fn(async () => ({ records, folders: [], stages: [] })),
    listLearningResourceClasses: vi.fn(async () => ({ records: [] })),
    createLearningResource: vi.fn(async (_inst, data) => {
      const record = { ...data, id: 'syllabus1', version: 1, canManage: true };
      records = [record];
      return { record };
    }),
    updateLearningResource: vi.fn(async (_inst, _id, data) => {
      records = [{ ...records[0], ...data, version: 2 }];
    }),
  };
  const cloud = {
    api,
    staff: { role: 'admin', institutions: ['sruti'] },
  } as unknown as CloudSession;
  render(<SyllabusLibrary cloud={cloud} institution="sruti" canEditSyllabus />);
  fireEvent.click(await screen.findByRole('tab', { name: 'Syllabus' }));
  click('Add syllabus');
  change('Programme', 'Vedic Chanting');
  change('Stage', 'Praveśa');
  change(/Sequence number/, '0');
  change('Title', 'Entry');
  change(/Objective/, 'Learn the sounds');
  change('Status', 'published');
  click('Save content');
  await screen.findByText('Resource saved.');
  expect(api.createLearningResource).toHaveBeenCalledWith(
    'sruti',
    expect.objectContaining({
      category: 'syllabus',
      programme: 'Vedic Chanting',
      stage: 'Praveśa',
      levelNumber: 0,
      title: 'Entry',
      status: 'published',
      objective: 'Learn the sounds',
    }),
  );
  click('Edit Entry');
  change('Title', 'Entry revised');
  click('Save changes');
  await waitFor(() =>
    expect(api.updateLearningResource).toHaveBeenCalledWith(
      'sruti',
      'syllabus1',
      expect.objectContaining({ title: 'Entry revised', expectedVersion: 1 }),
    ),
  );
});
