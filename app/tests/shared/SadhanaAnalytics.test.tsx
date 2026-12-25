// @vitest-environment-options {"url":"https://sadhana.sruti.co.uk/"}
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import SadhanaAnalytics from '../../src/SadhanaAnalytics';

afterEach(() => {
  cleanup();
  localStorage.clear();
  document.querySelectorAll('script[data-sadhana-analytics]').forEach((script) => script.remove());
  delete window.gtag;
  delete window.dataLayer;
  delete window['ga-disable-G-VDRNKVLHPE'];
  delete window['ga-disable-G-W8CH68BMGF'];
});

describe('Sadhana usage analytics', () => {
  it.each(['admin', 'teacher', 'parent', 'viewer'] as const)(
    'requires adult consent for %s access and sends only fixed page labels',
    (role) => {
      const gtag = vi.fn();
      window.gtag = gtag;
      const { rerender } = render(
        <SadhanaAnalytics workspace="sruti" accessRole={role} page="Dashboard" />,
      );
      expect(gtag).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: 'Allow analytics' })).toHaveProperty(
        'disabled',
        true,
      );
      fireEvent.click(screen.getByRole('checkbox', { name: 'I am 18 or over.' }));
      fireEvent.click(screen.getByRole('button', { name: 'Allow analytics' }));
      expect(gtag).toHaveBeenCalledWith('event', 'page_view', {
        send_to: 'G-VDRNKVLHPE',
        page_location: 'https://sadhana.sruti.co.uk/view/dashboard',
        page_referrer: '',
        page_title: 'Dashboard',
      });
      rerender(<SadhanaAnalytics workspace="sruti" accessRole={role} page="Private child name" />);
      expect(gtag).toHaveBeenCalledWith('event', 'page_view', {
        send_to: 'G-VDRNKVLHPE',
        page_location: 'https://sadhana.sruti.co.uk/view/other-portal-page',
        page_referrer: '',
        page_title: 'Other portal page',
      });
      expect(JSON.stringify(gtag.mock.calls)).not.toContain('Private child name');
      expect(JSON.stringify(gtag.mock.calls)).not.toContain('portal_access_');
    },
  );

  it('never loads analytics for a learner without an eligible role', () => {
    const gtag = vi.fn();
    window.gtag = gtag;
    render(<SadhanaAnalytics workspace="sruti" page="Dashboard" />);
    expect(screen.queryByText('Optional usage analytics')).toBeNull();
    expect(gtag).not.toHaveBeenCalled();
    expect(document.querySelector('script[data-sadhana-analytics]')).toBeNull();
  });

  it('counts consenting All Institutions admin views once in both properties', () => {
    const gtag = vi.fn();
    window.gtag = gtag;
    const { rerender } = render(
      <SadhanaAnalytics workspace="combined" accessRole="admin" page="Dashboard" />,
    );
    expect(screen.getByText(/counts are sent to both/)).toBeTruthy();
    expect(gtag).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('checkbox', { name: 'I am 18 or over.' }));
    fireEvent.click(screen.getByRole('button', { name: 'Allow analytics' }));
    const event = {
      page_location: 'https://sadhana.sruti.co.uk/view/all-institutions/dashboard',
      page_referrer: '',
      page_title: 'All Institutions · Dashboard',
    };
    expect(gtag).toHaveBeenCalledWith('event', 'page_view', { ...event, send_to: 'G-VDRNKVLHPE' });
    expect(gtag).toHaveBeenCalledWith('event', 'page_view', { ...event, send_to: 'G-W8CH68BMGF' });
    rerender(<SadhanaAnalytics workspace="combined" accessRole="admin" page="Dashboard" />);
    expect(gtag.mock.calls.filter(([kind]) => kind === 'event')).toHaveLength(2);
    rerender(<SadhanaAnalytics workspace="combined" accessRole="admin" page="Calendar" />);
    expect(gtag.mock.calls.filter(([kind]) => kind === 'event')).toHaveLength(4);
    rerender(<SadhanaAnalytics workspace="sruti" accessRole="admin" page="Calendar" />);
    expect(screen.getByRole('button', { name: 'Allow analytics' })).toBeTruthy();
    expect(gtag.mock.calls.filter(([kind]) => kind === 'event')).toHaveLength(4);
  });

  it('does not count combined learner views and stops both properties on refusal', () => {
    const gtag = vi.fn();
    window.gtag = gtag;
    const { rerender } = render(<SadhanaAnalytics workspace="combined" page="Dashboard" />);
    expect(screen.queryByText('Optional usage analytics')).toBeNull();
    expect(gtag).not.toHaveBeenCalled();
    rerender(<SadhanaAnalytics workspace="combined" accessRole="admin" page="Dashboard" />);
    fireEvent.click(screen.getByRole('checkbox', { name: 'I am 18 or over.' }));
    fireEvent.click(screen.getByRole('button', { name: 'Allow analytics' }));
    fireEvent.click(screen.getByRole('button', { name: 'Analytics preferences' }));
    fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
    expect(window['ga-disable-G-VDRNKVLHPE']).toBe(true);
    expect(window['ga-disable-G-W8CH68BMGF']).toBe(true);
    expect(localStorage.getItem('sadhana:analytics:combined')).toBe('declined');
  });

  it('honours a refusal and stops tracking when consent is withdrawn', () => {
    const gtag = vi.fn();
    window.gtag = gtag;
    render(<SadhanaAnalytics workspace="sruti" accessRole="parent" page="Dashboard" />);
    fireEvent.click(screen.getByRole('checkbox', { name: 'I am 18 or over.' }));
    fireEvent.click(screen.getByRole('button', { name: 'Allow analytics' }));
    fireEvent.click(screen.getByRole('button', { name: 'Analytics preferences' }));
    fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
    expect(window['ga-disable-G-VDRNKVLHPE']).toBe(true);
    expect(localStorage.getItem('sadhana:analytics:sruti')).toBe('declined');
  });
});
