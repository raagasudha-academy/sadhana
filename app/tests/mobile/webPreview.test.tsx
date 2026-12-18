import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { useMobileWebPreview } from '../../src/mobile/mobileWebPreview';
import MobileWebWorkspace from '../../src/mobile/MobileWebWorkspace';
import type { CloudSession } from '../../src/CloudAuth';

vi.mock('../../src/mobile/MobileLearning', () => ({
  MobileLearning: () => <p>Learning workspace</p>,
}));
vi.mock('../../src/mobile/MobileStaff', () => ({
  MobileStaff: () => <p>Staff workspace</p>,
}));
vi.mock('../../src/SadhanaMyProfile', () => ({
  default: ({ onPhoneSyncResolved }: { onPhoneSyncResolved: () => void }) => (
    <button onClick={onPhoneSyncResolved}>Complete verification</button>
  ),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  sessionStorage.clear();
  window.history.replaceState({}, '', '/');
});

function cloudFor(role: string, getMyProfile: ReturnType<typeof vi.fn>) {
  return {
    staff: { role, displayName: 'Test User' },
    api: { getMyProfile },
    signOut: vi.fn(),
  } as unknown as CloudSession;
}

describe('Dev mobile web preview', () => {
  it('requires the Dev build flag and retains the choice across sign-in redirects', () => {
    window.history.replaceState({}, '', '/?mobile=1');
    vi.stubEnv('VITE_SADHANA_MOBILE_WEB_PREVIEW', '');
    expect(useMobileWebPreview()).toBe(false);
    vi.stubEnv('VITE_SADHANA_MOBILE_WEB_PREVIEW', 'enabled');
    expect(useMobileWebPreview()).toBe(true);
    window.history.replaceState({}, '', '/');
    expect(useMobileWebPreview()).toBe(true);
    window.history.replaceState({}, '', '/?mobile=0');
    expect(useMobileWebPreview()).toBe(false);
  });
  it('checks phone verification before showing learner data', async () => {
    const profile = vi
      .fn()
      .mockResolvedValue({ hasGuardianProfile: true, phoneVerificationRequired: true });
    render(<MobileWebWorkspace cloud={cloudFor('learner', profile)} />);
    expect(await screen.findByText('Verify your phone number')).toBeInTheDocument();
    expect(screen.queryByText('Learning workspace')).not.toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: 'Complete verification' }));
    expect(await screen.findByText('Learning workspace')).toBeInTheDocument();
  });
  it('retries a failed profile check before opening staff workspace', async () => {
    const profile = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue({});
    render(<MobileWebWorkspace cloud={cloudFor('admin', profile)} />);
    expect(await screen.findByText('We couldn’t check your account')).toBeInTheDocument();
    expect(screen.queryByText('Staff workspace')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Staff workspace')).toBeInTheDocument();
  });
});
