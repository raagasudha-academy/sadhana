import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import {
  AddChild,
  RegisterFamily,
  RegisterIndependent,
} from '../../../src/features/registration/registrationForms';
import { EnrolModal } from '../../../src/features/registration/registrationEnrolment';
import { UpdateFamily } from '../../../src/features/registration/registrationFamilies';

afterEach(cleanup);
const change = (element: HTMLElement, value: string) =>
  fireEvent.change(element, { target: { value } });
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

test('registers a family with distinct learners and validates duplicate names', () => {
  const onSave = vi.fn();
  render(<RegisterFamily onSave={onSave} onClose={vi.fn()} />);
  change(screen.getByLabelText('Parent / guardian name *'), 'Parent One');
  change(screen.getByLabelText('WhatsApp local number'), '7700900123');
  change(screen.getByPlaceholderText('parent@example.com'), 'PARENT@example.test');
  fireEvent.click(screen.getByLabelText('Parent / guardian is also a student'));
  click('Add another family member');
  const names = screen.getAllByPlaceholderText('Full name').slice(1);
  change(names[0], 'Child One');
  change(names[1], 'Child One');
  click('Create family & learners');
  expect(screen.getByRole('alert').textContent).toMatch(/distinct name/);
  change(names[1], 'Child Two');
  click('Create family & learners');
  expect(onSave).toHaveBeenCalledWith(
    expect.objectContaining({
      parentName: 'Parent One',
      email: 'parent@example.test',
      phone: '+447700900123',
      members: [
        expect.objectContaining({
          name: 'Parent One',
          relationship: 'parent_guardian',
          phone: '+447700900123',
        }),
        expect.objectContaining({ name: 'Child One', relationship: 'child' }),
        expect.objectContaining({ name: 'Child Two', relationship: 'child' }),
      ],
    }),
  );
});

test('registers an independent adult and can add an existing guardian as a student', () => {
  const onSave = vi.fn();
  const view = render(<RegisterIndependent onSave={onSave} onClose={vi.fn()} />);
  change(screen.getByPlaceholderText('Adult learner name'), 'Adult One');
  change(screen.getByPlaceholderText('student@example.com'), 'adult@example.test');
  change(screen.getByLabelText('Student WhatsApp local number'), '7700900123');
  click('Register student');
  expect(screen.getByRole('alert').textContent).toMatch(/18 or older/);
  fireEvent.click(screen.getByLabelText(/confirm that this learner is 18/));
  click('Register student');
  expect(onSave).toHaveBeenCalledWith(
    expect.objectContaining({ name: 'Adult One', phone: '+447700900123' }),
  );
  view.unmount();
  render(<AddChild family={{ id: 'f1', familyNumber: '001' }} onSave={onSave} onClose={vi.fn()} />);
  fireEvent.click(screen.getByLabelText(/Register the existing parent/));
  click('Register parent as student');
  expect(onSave).toHaveBeenLastCalledWith({
    familyId: 'f1',
    relationship: 'parent_guardian',
    existingPersonRole: 'primary_guardian',
  });
});

test('saves only changed family contact values', () => {
  const onSave = vi.fn();
  render(
    <UpdateFamily
      family={{
        parentName: 'Parent One',
        email: 'parent@example.test',
        phone: '+447700900123',
        location: 'Newcastle',
      }}
      onSave={onSave}
      onClose={vi.fn()}
    />,
  );
  click('Save changes');
  expect(screen.getByRole('alert').textContent).toMatch(/No changes/);
  change(screen.getByLabelText('Parent / guardian WhatsApp local number'), '7700900456');
  click('Save changes');
  expect(onSave).toHaveBeenCalledWith({ phone: '+447700900456' });
});

test('reviews a scoped enrolment and prevents duplicate enrolment', () => {
  const onSave = vi.fn();
  const props = {
    workspace: 'sruti',
    members: [{ id: 's1', name: 'Child One', rollNumber: 'SR-001', familyId: 'f1' }],
    families: [{ id: 'f1', familyNumber: '001' }],
    classes: [
      { id: 'c1', name: 'Vedic 1', institution: 'sruti', day: 1, time: '10:00', duration: 60 },
      { id: 'c2', name: 'Vocal', institution: 'raaga', day: 1, time: '10:00', duration: 60 },
    ],
    enrolments: [],
    presetStudent: 's1',
    presetClass: 'c1',
    onSave,
    onClose: vi.fn(),
  };
  const view = render(<EnrolModal {...props} />);
  expect(within(screen.getByLabelText('Class *')).queryByText('Vocal')).toBeNull();
  change(screen.getByLabelText('Enrolment start date *'), '2027-01-01');
  click('Review enrolment');
  expect(screen.getByText('Review enrolment')).toBeTruthy();
  fireEvent.click(screen.getByRole('switch', { name: 'Send WhatsApp notification' }));
  click('Confirm enrolment');
  expect(onSave).toHaveBeenCalledWith({
    studentId: 's1',
    classId: 'c1',
    startDate: '2027-01-01',
    notifyWhatsapp: true,
  });
  view.unmount();
  render(
    <EnrolModal
      {...props}
      enrolments={[{ studentId: 's1', classId: 'c1', startDate: '2020-01-01' }]}
    />,
  );
  expect(screen.getByRole('alert').textContent).toMatch(/Already enrolled/);
  expect(
    (screen.getByRole('button', { name: 'Review enrolment' }) as HTMLButtonElement).disabled,
  ).toBe(true);
});
