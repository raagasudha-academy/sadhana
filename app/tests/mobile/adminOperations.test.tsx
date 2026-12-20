import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { MobileStaff } from '../../src/mobile/MobileStaff';
import { MobileRegistrations } from '../../src/mobile/MobileRegistrations';
import { MobileRsvps } from '../../src/mobile/MobileRsvps';
import { previewStaff } from '../../src/mobile/previewStaff';

afterEach(cleanup);

describe('mobile admin operations', () => {
  it('approves a Raaga application after confirmation from Manage', async () => {
    const { api, staff } = previewStaff('admin');
    const save = vi.spyOn(api, 'reviewWebsiteRegistration');
    render(<MobileStaff api={api} staff={staff} onSignOut={async () => {}} />);
    await screen.findByText('Hello, Mohana Kamanooru');
    await userEvent.click(screen.getByRole('button', { name: 'Manage' }));
    await userEvent.click(screen.getByRole('button', { name: /Registrations/ }));
    await userEvent.click(await screen.findByRole('button', { name: /Kavya Rao/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Approve application' }));
    expect(save).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await userEvent.click(screen.getByRole('button', { name: 'Approve application' }));
    await userEvent.click(screen.getByRole('button', { name: 'Confirm approval' }));
    expect(save).toHaveBeenCalledWith('RS-DEMO-01', 'approved');
    expect(await screen.findByRole('status')).toHaveTextContent('Application approved');
  });

  it('uses the Śruti version when discarding and preserves review errors', async () => {
    const { api } = previewStaff('admin', true);
    const save = vi
      .spyOn(api, 'reviewSrutiWebsiteRegistration')
      .mockRejectedValueOnce(new Error('This registration has changed.'));
    render(<MobileRegistrations api={api} institution="sruti" />);
    await userEvent.click(await screen.findByRole('button', { name: /Nila Menon/ }));
    await screen.findByText('Arun Menon');
    await userEvent.click(screen.getByRole('button', { name: 'Discard application' }));
    await userEvent.click(screen.getByRole('button', { name: 'Confirm discard' }));
    expect(save).toHaveBeenCalledWith('SR-DEMO-01', 'discarded', 1);
    expect(await screen.findByRole('alert')).toHaveTextContent('This registration has changed.');
    await screen.findByRole('button', { name: 'Discard application' });
  });

  it('blocks unavailable reviews and rejects cross-academy details', async () => {
    const { api } = previewStaff('admin', true);
    vi.spyOn(api, 'getSrutiWebsiteRegistration').mockResolvedValueOnce({
      record: {
        registrationId: 'SR-DEMO-01',
        institutionId: 'sruti',
        reviewStatus: 'pending',
        version: 1,
      },
      reviewAvailable: false,
    });
    const { unmount } = render(<MobileRegistrations api={api} institution="sruti" />);
    await userEvent.click(await screen.findByRole('button', { name: /Nila Menon/ }));
    expect(await screen.findByText(/Approval is currently unavailable/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve application' })).not.toBeInTheDocument();
    unmount();
    vi.spyOn(api, 'getSrutiWebsiteRegistration').mockResolvedValueOnce({
      record: { registrationId: 'SR-DEMO-01', institutionId: 'raaga', reviewStatus: 'pending' },
      reviewAvailable: true,
    });
    render(<MobileRegistrations api={api} institution="sruti" />);
    await userEvent.click(await screen.findByRole('button', { name: /Nila Menon/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Unexpected registration details');
  });

  it('shows RSVP details, filters and reveals the remaining records', async () => {
    const { api } = previewStaff('admin');
    const schedule = (await api.listSchedule('raaga')).records;
    const responses = Array.from({ length: 12 }, (_, i) => ({
      id: 'r-' + i,
      institution: 'raaga',
      studentId: i === 11 ? 'missing' : 'student-1',
      sessionId: 'session-1',
      intention: i === 0 ? 'not_attending' : 'attending',
      note: i === 0 ? 'Away' : '',
    }));
    const list = vi.spyOn(api, 'listOperations').mockResolvedValue({ records: responses });
    render(
      <MobileRsvps
        api={api}
        institution="raaga"
        schedule={schedule}
        students={[{ id: 'student-1', name: 'Asha Rao', rollNumber: 'DEMO-01' }]}
      />,
    );
    expect(await screen.findByText('12 of 12 recorded responses')).toBeInTheDocument();
    expect(list).toHaveBeenCalledWith('rsvp', 'raaga');
    expect(screen.getByText('Note · Away')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Show more' }));
    expect(screen.getByText('Student details unavailable')).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Response'), 'not_attending');
    expect(screen.getByText('1 of 12 recorded responses')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Search RSVPs'), 'unmatched');
    expect(screen.getByText('No matching responses.')).toBeInTheDocument();
  });

  it('reports RSVP failures and retries', async () => {
    const { api } = previewStaff('admin');
    const list = vi.spyOn(api, 'listOperations').mockRejectedValueOnce(new Error('Unavailable'));
    render(<MobileRsvps api={api} institution="raaga" students={[]} schedule={[]} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Unavailable');
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    expect(await screen.findByText(/2 of 2 recorded responses/)).toBeInTheDocument();
  });
});
