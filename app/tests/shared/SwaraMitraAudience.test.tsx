import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { SwaraMitraAudience } from '../../src/app/SwaraMitraAudience';

afterEach(() => cleanup());

describe('SwaraMitra audience control', () => {
  it('renders a clear WhatsApp switch and keeps the audience list available', async () => {
    const onDraftChange = vi.fn();
    const listSwaraMitraPreferences = vi.fn().mockResolvedValue({
      records: [
        {
          studentId: 'student-1',
          displayName: 'Student One',
          whatsappAllowed: true,
          whatsappReady: true,
        },
        {
          studentId: 'student-2',
          displayName: 'Student Two',
          whatsappAllowed: false,
          whatsappReady: false,
        },
      ],
    });
    const cloud = { api: { listSwaraMitraPreferences } } as any;

    render(
      <SwaraMitraAudience
        cloud={cloud}
        institution="raaga"
        classId="class-1"
        draft={{ enabled: false, message: '' }}
        suggestedMessage="Class schedule changed."
        onDraftChange={onDraftChange}
      />,
    );

    const toggle = await screen.findByRole('switch', { name: 'WhatsApp notification' });
    expect(toggle).toBeTruthy();
    expect(screen.getByText('1 eligible for WhatsApp · 1 in-app only')).toBeTruthy();

    fireEvent.click(screen.getByText('View students'));
    expect(screen.getByText('Student One')).toBeTruthy();
    expect(screen.getByText('Student Two')).toBeTruthy();

    fireEvent.click(toggle);
    expect(onDraftChange).toHaveBeenCalledWith({
      enabled: true,
      message: 'Class schedule changed.',
    });
  });
});
