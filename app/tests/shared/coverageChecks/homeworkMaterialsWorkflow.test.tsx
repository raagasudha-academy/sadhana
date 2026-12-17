import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  LearnerHomeworkMaterials,
  TeacherHomeworkMaterials,
  HomeworkMediaPreview,
} from '../../../src/HomeworkMaterials';
import type { CloudSession } from '../../../src/CloudAuth';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const cloudWith = (api: object) => ({ api }) as unknown as CloudSession;
const original = {
  id: 'old',
  mime: 'application/pdf',
  size: 1000,
  fileName: 'Guide.pdf',
  url: 'https://files.example.test/guide',
};
const added = {
  id: 'new',
  mime: 'audio/mpeg',
  size: 1000,
  fileName: 'Chant.mp3',
  url: 'https://files.example.test/chant',
};

test('teacher uploads privately, publishes and removes attachments with the current version', async () => {
  let records = [original];
  const api = {
    teacherHomeworkMaterialLinks: vi.fn(async () => ({ records })),
    beginTeacherHomeworkMaterial: vi.fn(async () => ({
      key: 'private/new',
      uploadUrl: 'https://upload.example.test',
      headers: { 'x-test': 'signed' },
    })),
    finishTeacherHomeworkMaterial: vi.fn(async () => ({ record: added })),
    setTeacherHomeworkMaterials: vi.fn(async (_inst, _class, _hw, ids) => {
      records = ids.map((id: string) => (id === 'old' ? original : added));
    }),
  };
  const fetcher = vi.fn(async () => ({ ok: true }));
  vi.stubGlobal('fetch', fetcher);
  render(
    <TeacherHomeworkMaterials
      cloud={cloudWith(api)}
      inst="sruti"
      classId="c1"
      homeworkId="h1"
      initialVersion={4}
      editable
    />,
  );
  await screen.findByText(/Guide.pdf/);
  const file = new File(['audio'], 'Chant.mp3', { type: 'audio/mpeg' });
  fireEvent.change(screen.getByLabelText('Add assignment attachments'), {
    target: { files: [file] },
  });
  await screen.findByText(/Chant.mp3 uploaded privately/);
  expect(api.setTeacherHomeworkMaterials).not.toHaveBeenCalled();
  expect(fetcher).toHaveBeenCalledWith('https://upload.example.test', {
    method: 'PUT',
    headers: { 'x-test': 'signed', 'Content-Type': 'audio/mpeg' },
    body: file,
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save attachments' }));
  await screen.findByRole('link', { name: /Chant.mp3/ });
  expect(api.setTeacherHomeworkMaterials).toHaveBeenLastCalledWith(
    'sruti',
    'c1',
    'h1',
    ['old', 'new'],
    4,
  );
  fireEvent.click(screen.getAllByRole('button', { name: 'Remove' })[0]);
  await waitFor(() =>
    expect(api.setTeacherHomeworkMaterials).toHaveBeenLastCalledWith(
      'sruti',
      'c1',
      'h1',
      ['new'],
      5,
    ),
  );
  await waitFor(() => expect(screen.queryByText(/Guide.pdf/)).toBeNull());
});

test('invalid uploads and failed saves leave existing material available', async () => {
  const api = {
    teacherHomeworkMaterialLinks: vi.fn(async () => ({ records: [original] })),
    setTeacherHomeworkMaterials: vi.fn(async () => {
      throw new Error('Version changed');
    }),
    beginTeacherHomeworkMaterial: vi.fn(),
  };
  render(
    <TeacherHomeworkMaterials
      cloud={cloudWith(api)}
      inst="raaga"
      classId="c1"
      homeworkId="h1"
      initialVersion={1}
      editable
    />,
  );
  await screen.findByText(/Guide.pdf/);
  fireEvent.change(screen.getByLabelText('Add assignment attachments'), {
    target: { files: [new File(['bad'], 'bad.exe')] },
  });
  await screen.findByRole('alert');
  expect(api.beginTeacherHomeworkMaterial).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
  await screen.findByText('Version changed');
  expect(screen.getByText(/Guide.pdf/)).toBeTruthy();
});

test('learners see scoped materials with appropriate media previews and error feedback', async () => {
  const api = {
    learnerHomeworkMaterialLinks: vi
      .fn()
      .mockResolvedValueOnce({
        records: [
          original,
          added,
          {
            id: 'img',
            mime: 'image/png',
            size: 100,
            fileName: 'Score',
            url: 'https://files.example.test/score',
          },
        ],
      })
      .mockRejectedValueOnce(new Error('Access expired')),
  };
  const cloud = cloudWith(api);
  const view = render(
    <LearnerHomeworkMaterials cloud={cloud} inst="sruti" studentId="s1" homeworkId="h1" />,
  );
  await screen.findByRole('link', { name: 'Open Guide.pdf' });
  expect(screen.getByLabelText('Chant.mp3').tagName).toBe('AUDIO');
  expect(screen.getByRole('img', { name: 'Score' })).toBeTruthy();
  expect(api.learnerHomeworkMaterialLinks).toHaveBeenCalledWith('sruti', 's1', 'h1');
  view.rerender(
    <LearnerHomeworkMaterials cloud={cloud} inst="sruti" studentId="s1" homeworkId="h2" />,
  );
  await screen.findByText('Access expired');
  view.unmount();
  render(
    <HomeworkMediaPreview
      mime="video/mp4"
      url="https://files.example.test/video"
      alt="Demonstration"
    />,
  );
  expect(screen.getByLabelText('Demonstration').tagName).toBe('VIDEO');
});
