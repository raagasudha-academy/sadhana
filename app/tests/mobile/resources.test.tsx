import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom/vitest';
import { MobileResources, resourceUrl } from '../../src/mobile/MobileResources';
import { previewApi } from '../../src/mobile/preview';
import type { LinkedLearner } from '../../src/mobile/model';

afterEach(cleanup);
const learner = {
  id: 'demo-learner',
  institution: 'raaga',
  name: 'Demo',
  rollNumber: '1',
  kind: 'student',
} as LinkedLearner;

describe('mobile learning resources', () => {
  it('loads the selected learner’s published resources and refreshes links before opening', async () => {
    const api = previewApi();
    const list = vi.spyOn(api, 'listLearningResources');
    const open = vi.fn(async () => {});
    render(<MobileResources api={api} learner={learner} openResource={open} />);
    expect(await screen.findByText('Beginner practice guide')).toBeInTheDocument();
    expect(list).toHaveBeenCalledWith('raaga', 'demo-learner');
    await userEvent.click(screen.getByRole('button', { name: 'Open resource' }));
    await waitFor(() => expect(open).toHaveBeenCalledWith('https://example.com/practice'));
    expect(list).toHaveBeenCalledTimes(2);
  });

  it('does not open unpublished or unsafe resources', async () => {
    const api = previewApi();
    const result = await api.listLearningResources('raaga', 'demo-learner');
    const list = vi.spyOn(api, 'listLearningResources').mockResolvedValue(result);
    const open = vi.fn(async () => {});
    render(<MobileResources api={api} learner={learner} openResource={open} />);
    await screen.findByText('Beginner practice guide');
    list.mockResolvedValue({ ...result, records: [{ ...result.records[0], status: 'archived' }] });
    await userEvent.click(screen.getByRole('button', { name: 'Open resource' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be opened');
    expect(open).not.toHaveBeenCalled();
    expect(resourceUrl('javascript:alert(1)')).toBeNull();
    expect(resourceUrl('https://user:pass@example.com')).toBeNull();
    expect(resourceUrl('http://example.com')).toBeNull();
  });

  it('reports failures and retries', async () => {
    const api = previewApi();
    const result = await api.listLearningResources('raaga', 'demo-learner');
    vi.spyOn(api, 'listLearningResources')
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(result);
    render(<MobileResources api={api} learner={learner} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be loaded');
    await userEvent.click(screen.getByRole('button', { name: 'Refresh resources' }));
    expect(await screen.findByText('Beginner practice guide')).toBeInTheDocument();
  });
});
