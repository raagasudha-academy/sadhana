import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MobilePasswordSignIn } from '../../src/mobile/MobilePasswordSignIn';

afterEach(cleanup);

function actions() {
  return {
    passwordLogin: vi
      .fn()
      .mockResolvedValue({ session: { accessToken: 'a', refreshToken: 'r', expiresAt: 100 } }),
    answerPasswordChallenge: vi.fn(),
    forgotPassword: vi.fn().mockResolvedValue(undefined),
    confirmForgotPassword: vi.fn().mockResolvedValue(undefined),
  };
}

describe('Sadhana mobile sign-in form', () => {
  it('signs in directly from the email and password fields', async () => {
    const auth = actions();
    const onAuthenticated = vi.fn();
    render(<MobilePasswordSignIn auth={auth} onAuthenticated={onAuthenticated} />);
    await userEvent.type(screen.getByLabelText('Email address or username'), 'demo@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'test-password');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(onAuthenticated).toHaveBeenCalledOnce());
    expect(auth.passwordLogin).toHaveBeenCalledWith('demo@example.com', 'test-password');
  });

  it('supports password recovery and returns to sign-in', async () => {
    const auth = actions();
    render(<MobilePasswordSignIn auth={auth} onAuthenticated={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Forgot password?' }));
    await userEvent.type(screen.getByLabelText('Email address or username'), 'demo@example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Send reset code' }));
    await userEvent.type(await screen.findByLabelText('Verification code'), '123456');
    await userEvent.type(screen.getByLabelText('New password'), 'new-password');
    await userEvent.click(screen.getByRole('button', { name: 'Reset password' }));
    await screen.findByText('Password updated. Sign in with your new password.');
    expect(auth.confirmForgotPassword).toHaveBeenCalledWith(
      'demo@example.com',
      '123456',
      'new-password',
    );
    expect(screen.getByLabelText('Password')).toBeTruthy();
  });
});
