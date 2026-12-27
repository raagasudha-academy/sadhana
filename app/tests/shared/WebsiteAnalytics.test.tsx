import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import WebsiteAnalytics from '../../src/WebsiteAnalytics';

afterEach(cleanup);
it('shows views and changes the requested reporting period', async () => {
  const websiteAnalytics = vi.fn(async (range) => ({
    range,
    checkedAt: '2026-12-24T12:00:00Z',
    properties: [{ key: 'sruti-sadhana', label: 'Śruti Sadhana', views: 42, status: 'ok' }],
  }));
  const portalUsage = vi.fn(async (range) => ({
    range,
    checkedAt: '2026-12-24T12:00:00Z',
    counts: [
      { academy: 'sruti', views: 42 },
      { academy: 'raaga', views: 7 },
    ],
  }));
  const cloud = { api: { websiteAnalytics, portalUsage } } as any;
  render(<WebsiteAnalytics cloud={cloud} />);
  expect(await screen.findByText('42')).toBeTruthy();
  expect(websiteAnalytics).toHaveBeenCalledWith('total');
  fireEvent.change(screen.getByRole('combobox', { name: 'Date range' }), {
    target: { value: 'week' },
  });
  await waitFor(() => expect(websiteAnalytics).toHaveBeenCalledWith('week'));
  expect(portalUsage).toHaveBeenCalledWith('week');
  expect(await screen.findByText('7')).toBeTruthy();
  expect(screen.getAllByText('Views')).toHaveLength(2);
});
