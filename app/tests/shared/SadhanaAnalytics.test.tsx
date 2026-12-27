// @vitest-environment-options {"url":"https://sadhana.sruti.co.uk/"}
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import SadhanaAnalytics from '../../src/SadhanaAnalytics';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('aggregate portal counts', () => {
  it('counts signed-in page changes without a Google tag or account data', () => {
    const recordPortalView = vi.fn(async () => ({ ok: true }));
    const api = { recordPortalView } as any;
    const { rerender } = render(
      <SadhanaAnalytics
        api={api}
        sessionKey="private-account"
        workspace="sruti"
        page="Dashboard"
      />,
    );
    expect(recordPortalView).toHaveBeenCalledExactlyOnceWith('sruti');
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(document.querySelector('script[data-sadhana-analytics]')).toBeNull();
    rerender(
      <SadhanaAnalytics
        api={api}
        sessionKey="private-account"
        workspace="sruti"
        page="My profile"
      />,
    );
    expect(recordPortalView).toHaveBeenCalledTimes(2);
    expect(recordPortalView.mock.calls).toEqual([['sruti'], ['sruti']]);
  });

  it('honours existing refusals and lets users pause or resume', () => {
    localStorage.setItem('sadhana:analytics:sruti', 'declined');
    const recordPortalView = vi.fn(async () => ({ ok: true }));
    const api = { recordPortalView } as any;
    render(<SadhanaAnalytics api={api} sessionKey="test" workspace="sruti" page="Dashboard" />);
    expect(recordPortalView).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Usage count preferences' }));
    fireEvent.click(screen.getByRole('button', { name: 'Resume counting' }));
    expect(recordPortalView).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Usage count preferences' }));
    fireEvent.click(screen.getByRole('button', { name: 'Pause counting' }));
    expect(localStorage.getItem('sadhana:usage-counts')).toBe('paused');
  });

  it('does not count signed-out views', () => {
    render(<SadhanaAnalytics workspace="sruti" page="Dashboard" />);
    expect(screen.queryByText(/Portal page views are counted/)).toBeNull();
  });
});
