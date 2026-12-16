import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { FamilyDetail } from '../../../src/features/registration/registrationFamilies';

afterEach(cleanup);

it('refreshes the guardian contact when the same family is saved', async () => {
  let finishRefresh: (value: unknown) => void = () => {};
  const api = {
    getFamilyContact: vi
      .fn()
      .mockResolvedValueOnce({ phone: '+447700900111', email: 'parent@example.org' })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishRefresh = resolve;
          }),
      ),
  };
  const family = {
    id: 'family-1',
    parentName: 'Example Parent',
    phone: '+447700900111',
    version: 1,
  };
  const props = {
    operationsApi: api,
    members: [],
    enrolments: [],
    classes: [],
    workspace: 'raaga',
  };
  const { rerender } = render(<FamilyDetail {...props} family={family} />);
  await waitFor(() => expect(api.getFamilyContact).toHaveBeenCalledTimes(1));
  await screen.findByText('•••• 0111');

  rerender(<FamilyDetail {...props} family={{ ...family, phone: '+447700900999', version: 2 }} />);
  await waitFor(() => expect(api.getFamilyContact).toHaveBeenCalledTimes(2));
  expect(screen.queryByText('•••• 0111')).toBeNull();
  expect(screen.getByText('•••• 0999')).toBeTruthy();
  finishRefresh({ phone: '+447700900999', email: 'parent@example.org' });
  await waitFor(() => expect(screen.getByText('•••• 0999')).toBeTruthy());
});
