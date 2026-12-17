import { afterEach, expect, test, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import RegistrationModule from '../../../src/RegistrationModule';
import TeacherWorkspace from '../../../src/TeacherWorkspace';

afterEach(() => {
  cleanup();
  sessionStorage.clear();
});
const props = () => ({
  workspace: 'sruti',
  families: [{ id: 'f1', parentName: 'Parent One' }],
  members: [
    { id: 's1', name: 'Student One', familyId: 'f1', createdIn: 'sruti', rollNumber: 'SR-001' },
    { id: 's2', name: 'Student Two', familyId: 'f1', createdIn: 'sruti', rollNumber: 'SR-002' },
  ],
  enrolments: [
    { id: 'e1', studentId: 's1', classId: 'c1', institution: 'sruti', startDate: '2025-01-01' },
  ],
  classes: [{ id: 'c1', name: 'Chanting', institution: 'sruti' }],
  setFamilies: vi.fn(),
  setMembers: vi.fn(),
  setEnrolments: vi.fn(),
});

test('directory search, view selection and family navigation retain scope', () => {
  render(<RegistrationModule {...props()} />);
  fireEvent.click(screen.getByRole('button', { name: 'List' }));
  const search = screen.getByLabelText('Search family or student');
  fireEvent.change(search, { target: { value: 'Student One' } });
  expect(screen.getByText('Student One')).toBeTruthy();
  expect(screen.queryByText('Student Two')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Family & Relationships' }));
  expect(screen.getByText('Parent One')).toBeTruthy();
  expect(sessionStorage.getItem('sadhana:registration:sruti:area')).toBe('families');
});

test('directory table and list preferences persist without modifying records', () => {
  const p = props();
  render(<RegistrationModule {...p} />);
  fireEvent.click(screen.getByRole('button', { name: 'List' }));
  fireEvent.click(screen.getByRole('button', { name: 'Table' }));
  expect(screen.getByRole('button', { name: 'Table' }).getAttribute('aria-pressed')).toBe('true');
  expect(sessionStorage.getItem('sadhana:registration:sruti:view')).toBe('table');
  expect(p.setMembers).not.toHaveBeenCalled();
});

test('teacher workspace switches between available sections', () => {
  render(<TeacherWorkspace workspace="sruti" />);
  for (const label of ['My Students', 'Attendance', 'Class Notes', 'Assign Homework', 'History']) {
    const button = screen
      .getByRole('navigation', { name: 'My Students sections' })
      .querySelectorAll('button');
    const target = [...button].find((b) => b.textContent === label)!;
    fireEvent.click(target);
    expect(target.getAttribute('aria-current')).toBe('page');
  }
});
