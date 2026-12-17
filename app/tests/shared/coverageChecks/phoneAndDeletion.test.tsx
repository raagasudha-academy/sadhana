import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import PhoneField, { normalizePhone, parsePhone } from '../../../src/PhoneField';
import CascadeDeleteControl from '../../../src/CascadeDeleteControl';

afterEach(cleanup);

test('phone inputs normalize national numbers and handle incomplete numbers', () => {
  expect(parsePhone('+919876543210')).toEqual({ code: '+91', local: '9876543210' });
  expect(parsePhone('')).toEqual({ code: '+44', local: '' });
  expect(normalizePhone('+44', '07700 900123')).toBe('+447700900123');
  expect(normalizePhone('+44', '123')).toBeNull();
  expect(normalizePhone('+44', '')).toBe('');
  const onChange = vi.fn();
  render(<PhoneField label="Phone" value="+447700900123" onChange={onChange} />);
  fireEvent.change(screen.getByLabelText('Phone country code'), { target: { value: '+91' } });
  expect(onChange).toHaveBeenLastCalledWith('+917700900123');
  fireEvent.change(screen.getByLabelText('Phone local number'), { target: { value: '12' } });
  expect(onChange).toHaveBeenLastCalledWith('INVALID:+9112');
});

const target = { type: 'family', id: 'family-1', name: 'Test family', version: 2 };
const preview = {
  targetType: 'family',
  targetId: 'family-1',
  expectedVersion: 2,
  signature: 'signed',
  total: 2,
  counts: [
    { label: 'family', count: 1 },
    { label: 'student', count: 1 },
  ],
  executionEnabled: true,
};

test('permanent deletion requires an accurate preview and explicit confirmation', async () => {
  const api = {
    previewCascadeDelete: vi.fn().mockResolvedValue(preview),
    executeCascadeDelete: vi.fn().mockResolvedValue({ deleted: true }),
  };
  const onDeleted = vi.fn();
  render(
    <CascadeDeleteControl
      allowed
      api={api}
      institution="sruti"
      target={target}
      onDeleted={onDeleted}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Review deletion' }));
  const confirm = await screen.findByRole('textbox', { name: /Type DELETE/ });
  const remove = screen.getByRole('button', { name: 'Delete permanently' }) as HTMLButtonElement;
  expect(remove.disabled).toBe(true);
  fireEvent.change(confirm, { target: { value: 'DELETE' } });
  expect(remove.disabled).toBe(false);
  fireEvent.click(remove);
  await vi.waitFor(() => expect(onDeleted).toHaveBeenCalledOnce());
  expect(api.executeCascadeDelete).toHaveBeenCalledWith('sruti', target, 'signed');
});

test('incomplete or blocked deletion previews cannot execute', async () => {
  const api = {
    previewCascadeDelete: vi
      .fn()
      .mockResolvedValueOnce({ ...preview, targetId: 'other' })
      .mockResolvedValueOnce({
        ...preview,
        executionBlocked: true,
        executionReason: 'Review required',
      }),
    executeCascadeDelete: vi.fn(),
  };
  render(
    <CascadeDeleteControl
      allowed
      api={api}
      institution="sruti"
      target={target}
      onDeleted={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Review deletion' }));
  expect((await screen.findByRole('alert')).textContent).toContain('incomplete');
  fireEvent.click(screen.getByRole('button', { name: 'Refresh preview' }));
  expect((await screen.findByText(/Review required/)).textContent).toContain('Preview only');
  expect(
    (screen.getByRole('button', { name: 'Delete permanently' }) as HTMLButtonElement).disabled,
  ).toBe(true);
  expect(api.executeCascadeDelete).not.toHaveBeenCalled();
});
