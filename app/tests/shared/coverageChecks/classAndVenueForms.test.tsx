import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ClassFormDialog, VenueFormDialog } from '../../../src/ClassManagement';

afterEach(cleanup);
const venue = { id: 'v1', name: 'Town Hall' };
const change = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

test('reviews a new online class and saves the chosen weekday', () => {
  const save = vi.fn();
  render(
    <ClassFormDialog
      workspace="sruti"
      classes={[]}
      venues={[venue]}
      onSave={save}
      onClose={vi.fn()}
    />,
  );
  change('Class name *', 'Chanting');
  change(/Assigned teacher/, 'Teacher One');
  change('Weekly day', '0');
  change('Delivery mode', 'Online');
  expect(screen.queryByLabelText('Teaching venue *')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Review class' }));
  expect(screen.getByText('Sunday, 10:00 UK · 60 min')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Create class' }));
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({ name: 'Chanting', day: 0, mode: 'Online', venue: 'Online class' }),
    undefined,
  );
});

test('prevents duplicate classes and requires a directory venue', () => {
  render(
    <ClassFormDialog
      workspace="sruti"
      classes={[
        { id: 'c1', institution: 'sruti', name: 'Existing', day: 2, time: '11:00', duration: 60 },
      ]}
      venues={[venue]}
      onSave={vi.fn()}
      onClose={vi.fn()}
    />,
  );
  change('Class name *', 'Existing');
  change(/Assigned teacher/, 'Teacher One');
  fireEvent.submit(screen.getByRole('button', { name: 'Review class' }).closest('form')!);
  expect(screen.getByRole('alert').textContent).toContain('Choose a venue');
  change(/Teaching venue/, 'Town Hall');
  fireEvent.click(screen.getByRole('button', { name: 'Review class' }));
  expect(screen.getByRole('alert').textContent).toContain('already exists');
});

test('editing a venue preserves fields and reports a rejected save', async () => {
  const save = vi.fn(async () => {
    throw new Error('Venue changed');
  });
  render(
    <VenueFormDialog
      record={{ ...venue, location: 'Durham', address: '1 High Street' }}
      venues={[venue]}
      onSave={save}
      onClose={vi.fn()}
    />,
  );
  change('Postcode (optional separate field)', 'dh1 5bl');
  fireEvent.click(screen.getByRole('button', { name: 'Save venue' }));
  await screen.findByRole('alert');
  expect(save).toHaveBeenCalledWith(
    expect.objectContaining({ postcode: 'DH1 5BL', name: 'Town Hall' }),
    'v1',
  );
  expect(screen.getByRole('alert').textContent).toContain('Venue changed');
  await waitFor(() =>
    expect((screen.getByRole('button', { name: 'Save venue' }) as HTMLButtonElement).disabled).toBe(
      false,
    ),
  );
});

test('rejects a duplicate venue name before saving', () => {
  const save = vi.fn();
  render(<VenueFormDialog venues={[venue]} onSave={save} onClose={vi.fn()} />);
  change('Venue name *', 'town hall');
  change('Town or city *', 'Durham');
  change('Street address *', '1 High Street');
  fireEvent.click(screen.getByRole('button', { name: 'Add venue' }));
  expect(screen.getByRole('alert').textContent).toContain('already in the directory');
  expect(save).not.toHaveBeenCalled();
});

test('creates a venue with a normalized postcode and saves an edit', async () => {
  const save = vi.fn().mockResolvedValue(undefined);
  const close = vi.fn();
  const view = render(<VenueFormDialog venues={[]} onSave={save} onClose={close} />);
  change('Venue name *', 'Town Hall');
  change('Town or city *', 'Durham');
  change('Street address *', '1 High Street');
  change('Postcode (optional separate field)', 'dh1 5bl');
  fireEvent.click(screen.getByRole('button', { name: 'Add venue' }));
  await waitFor(() =>
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Town Hall',
        location: 'Durham',
        address: '1 High Street',
        postcode: 'DH1 5BL',
      }),
      undefined,
    ),
  );
  view.unmount();
  render(
    <VenueFormDialog
      record={{ ...venue, location: 'Durham', address: '1 High Street' }}
      venues={[venue]}
      onSave={save}
      onClose={close}
    />,
  );
  change('Town or city *', 'Gateshead');
  fireEvent.click(screen.getByRole('button', { name: 'Save venue' }));
  await waitFor(() =>
    expect(save).toHaveBeenLastCalledWith(
      expect.objectContaining({ name: 'Town Hall', location: 'Gateshead' }),
      'v1',
    ),
  );
});
