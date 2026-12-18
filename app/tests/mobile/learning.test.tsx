import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { MobileLearning } from '../../src/mobile/MobileLearning';
import { previewApi } from '../../src/mobile/preview';
import {
  formatSessionDate,
  learnerKey,
  loadLinkedLearners,
  ukDate,
  sessionTimeZoneLabel,
} from '../../src/mobile/model';

afterEach(cleanup);

describe('mobile learner workflows', () => {
  it('shows the next class and saves an RSVP for the selected linked learner', async () => {
    const api = previewApi();
    const save = vi.spyOn(api, 'saveLearnerRsvp');
    render(<MobileLearning api={api} name="Demo" onSignOut={async () => {}} />);
    expect(await screen.findByText('Hello, Mohana')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Attending' }));
    expect(save).toHaveBeenCalledWith('raaga', 'demo-learner', 'demo-session', 'attending');
    expect(await screen.findByRole('status')).toHaveTextContent('RSVP saved.');
    expect(await screen.findByRole('button', { name: 'Attending' })).toBeDisabled();
  });
  it('shows homework and logs practice against the selected class', async () => {
    const api = previewApi();
    const save = vi.spyOn(api, 'saveLearnerPractice');
    render(<MobileLearning api={api} onSignOut={async () => {}} />);
    await screen.findByText('Hello, Mohana');
    await userEvent.click(screen.getByRole('button', { name: 'Learning' }));
    expect(screen.getByText('Practise the opening phrase')).toBeInTheDocument();
    await userEvent.clear(screen.getByLabelText('Minutes'));
    await userEvent.type(screen.getByLabelText('Minutes'), '20');
    await userEvent.type(screen.getByLabelText('Topic'), 'Sa ri ga');
    await userEvent.click(screen.getByRole('button', { name: 'Save practice' }));
    expect(save).toHaveBeenCalledWith('raaga', 'demo-learner', {
      classId: 'demo-class',
      date: ukDate(),
      minutes: 20,
      topic: 'Sa ri ga',
      comments: '',
    });
    expect(await screen.findByRole('status')).toHaveTextContent('Practice logged.');
  });
  it('separates same IDs across academies and switches the data context', async () => {
    const api = previewApi();
    vi.spyOn(api, 'myLinkedStudents').mockImplementation(async (institution) => ({
      records: [
        {
          id: 'same',
          name: institution === 'raaga' ? 'First Student' : 'Second Student',
          rollNumber: '1',
          kind: 'student',
        },
      ],
    }));
    const dashboard = vi.spyOn(api, 'learnerDashboard');
    render(<MobileLearning api={api} onSignOut={async () => {}} />);
    await screen.findByText('Hello, First');
    await userEvent.click(screen.getByRole('button', { name: /Academy Raaga Sudha/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Śruti' }));
    await screen.findByText('Hello, Second');
    expect(dashboard).toHaveBeenCalledWith('sruti', 'same');
  });
  it('keeps sign-out available when no profile is linked and reports partial failures', async () => {
    const api = previewApi();
    vi.spyOn(api, 'myLinkedStudents').mockImplementation(async (institution) => {
      if (institution === 'sruti') throw new Error('offline');
      return { records: [] };
    });
    const signOut = vi.fn(async () => {});
    render(<MobileLearning api={api} onSignOut={signOut} />);
    await screen.findByText('No linked learner profiles');
    expect(screen.getByRole('alert')).toHaveTextContent('Śruti');
    await userEvent.click(screen.getByRole('button', { name: 'Account' }));
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(signOut).toHaveBeenCalled();
  });
  it('reports write errors and does not show success', async () => {
    const api = previewApi();
    vi.spyOn(api, 'saveLearnerRsvp').mockRejectedValue(new Error('Access denied'));
    render(<MobileLearning api={api} onSignOut={async () => {}} />);
    await screen.findByText('Hello, Mohana');
    await userEvent.click(screen.getByRole('button', { name: 'Attending' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Access denied'));
    expect(screen.queryByText('RSVP saved.')).not.toBeInTheDocument();
  });
  it('labels Indian classes and UK daylight saving dates correctly', () => {
    expect(sessionTimeZoneLabel('2026-07-10', 'Asia/Kolkata')).toBe('IST');
    expect(sessionTimeZoneLabel('2026-07-10', 'Europe/London')).toBe('BST');
    expect(sessionTimeZoneLabel('2026-12-10', 'Europe/London')).toBe('GMT');
    expect(sessionTimeZoneLabel('invalid')).toBe('UK time');
  });
  it('deduplicates linked records and handles invalid dates', async () => {
    const api = previewApi();
    const result = await loadLinkedLearners(api);
    expect(result.learners).toHaveLength(1);
    expect(formatSessionDate('bad')).toBe('Date to be confirmed');
  });
});
