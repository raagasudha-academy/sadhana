import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SwaraMitraAudience } from '../../../src/app/SwaraMitraAudience';

afterEach(cleanup);
test('deduplicates recipients across classes and explains WhatsApp eligibility', async () => {
  const api = {
    listSwaraMitraPreferences: vi.fn(async (inst: string, id: string) => ({
      records:
        id === 'c1'
          ? [
              {
                studentId: 's1',
                displayName: 'Student One',
                whatsappAllowed: true,
                whatsappReady: true,
              },
              {
                studentId: 's2',
                displayName: 'Student Two',
                whatsappAllowed: true,
                whatsappReady: false,
              },
            ]
          : [
              {
                studentId: 's1',
                displayName: 'Student One',
                whatsappAllowed: true,
                whatsappReady: true,
              },
              {
                studentId: 's3',
                displayName: 'Student Three',
                whatsappAllowed: false,
                whatsappReady: true,
              },
            ],
    })),
  };
  const onDraftChange = vi.fn();
  render(
    <SwaraMitraAudience
      cloud={{ api } as any}
      institution="sruti"
      classIds={['c1', 'c2']}
      draft={{ enabled: false, message: '' }}
      suggestedMessage="Class changed"
      onDraftChange={onDraftChange}
    />,
  );
  await screen.findByText('1 eligible for WhatsApp · 2 in-app only');
  expect(screen.getByText('Number unavailable · in-app only')).toBeTruthy();
  expect(screen.getByText('No WhatsApp · in-app only')).toBeTruthy();
  fireEvent.click(screen.getByRole('switch', { name: 'WhatsApp notification' }));
  expect(onDraftChange).toHaveBeenCalledWith({ enabled: true, message: 'Class changed' });
}, 30000);
test('prevents sending when the audience lookup fails and recovers when class changes', async () => {
  const api = {
    listSwaraMitraPreferences: vi
      .fn()
      .mockRejectedValueOnce(Error('Offline'))
      .mockResolvedValue({ records: [] }),
  };
  const props = {
    cloud: { api } as any,
    institution: 'sruti' as const,
    draft: { enabled: false, message: '' },
    suggestedMessage: 'Update',
    onDraftChange: vi.fn(),
  };
  const view = render(<SwaraMitraAudience {...props} classId="c1" />);
  await screen.findByText('Audience preview unavailable: Offline');
  expect((screen.getByRole('switch') as HTMLInputElement).disabled).toBe(true);
  view.rerender(<SwaraMitraAudience {...props} classId="c2" />);
  await screen.findByText('No active students are enrolled in this class.');
  await waitFor(() => expect(api.listSwaraMitraPreferences).toHaveBeenCalledWith('sruti', 'c2'));
}, 30000);
