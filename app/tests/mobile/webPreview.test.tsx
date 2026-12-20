import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { useMobileWebPreview } from '../../src/mobile/mobileWebPreview';
import MobileWebWorkspace from '../../src/mobile/MobileWebWorkspace';
import type { CloudSession } from '../../src/CloudAuth';

vi.mock('../../src/App', () => ({
  default: ({ cloud }: { cloud: CloudSession }) => (
    <main>
      <h1>Shared portal for {cloud.staff.role}</h1>
      <button onClick={() => void cloud.signOut()}>Open sign out</button>
    </main>
  ),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  sessionStorage.clear();
  vi.restoreAllMocks();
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
  it('renders a phone-sized frame on wide screens', () => {
    window.history.replaceState({}, '', '/?mobile=1');
    render(<MobileWebWorkspace cloud={cloudFor('admin', vi.fn())} />);
    expect(screen.getByTitle('Sadhana mobile preview')).toHaveAttribute(
      'src',
      expect.stringContaining('mobileFrame=1'),
    );
  });
  it.each(['admin', 'viewer', 'learner'])('uses the shared portal for %s', (role) => {
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(390);
    render(<MobileWebWorkspace cloud={cloudFor(role, vi.fn())} />);
    expect(screen.getByRole('heading', { name: 'Shared portal for ' + role })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Web portal' })).toHaveAttribute('href', '?mobile=0');
  });
  it('confirms sign out before ending the session', async () => {
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(390);
    const cloud = cloudFor('admin', vi.fn());
    render(<MobileWebWorkspace cloud={cloud} />);
    await userEvent.click(screen.getByRole('button', { name: 'Open sign out' }));
    expect(cloud.signOut).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Open sign out' }));
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(cloud.signOut).toHaveBeenCalledOnce();
  });
});
