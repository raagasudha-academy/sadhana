import { useState, type FormEvent } from 'react';
import { ArrowRight, ShieldCheck } from 'lucide-react';
import type { MobileAuth, PasswordChallenge, PasswordResult } from './auth';

type PasswordActions = Pick<
  MobileAuth,
  'passwordLogin' | 'answerPasswordChallenge' | 'forgotPassword' | 'confirmForgotPassword'
>;

function needsPhone(challenge: PasswordChallenge | null) {
  try {
    const fields = JSON.parse(challenge?.parameters.requiredAttributes || '[]');
    return (
      Array.isArray(fields) &&
      fields.some((field) => field === 'phone_number' || field === 'userAttributes.phone_number')
    );
  } catch {
    return false;
  }
}

export function MobilePasswordSignIn({
  auth,
  onAuthenticated,
  onOtherSignIn,
  unavailable = false,
  initialError = '',
}: {
  auth: PasswordActions | null;
  onAuthenticated: () => Promise<void> | void;
  onOtherSignIn?: () => Promise<void> | void;
  unavailable?: boolean;
  initialError?: string;
}) {
  const [mode, setMode] = useState<'login' | 'reset' | 'confirm-reset'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [code, setCode] = useState('');
  const [phone, setPhone] = useState('');
  const [challenge, setChallenge] = useState<PasswordChallenge | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  const accept = async (result: PasswordResult) => {
    if ('session' in result) {
      setPassword('');
      setNewPassword('');
      setCode('');
      setPhone('');
      setChallenge(null);
      await onAuthenticated();
    } else {
      setChallenge(result.challenge);
      if (!['SELECT_CHALLENGE', 'PASSWORD'].includes(result.challenge.name)) setPassword('');
      setCode('');
      setNewPassword('');
      setPhone('');
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!auth || busy || unavailable) return;
    setBusy(true);
    setError('');
    setInfo('');
    try {
      if (challenge) {
        await accept(
          await auth.answerPasswordChallenge(challenge, {
            password,
            newPassword,
            code,
            phone: phone.trim(),
          }),
        );
      } else if (mode === 'reset') {
        await auth.forgotPassword(username);
        setMode('confirm-reset');
        setInfo('If your account supports recovery, a verification code has been sent.');
      } else if (mode === 'confirm-reset') {
        await auth.confirmForgotPassword(username, code, newPassword);
        setMode('login');
        setPassword('');
        setCode('');
        setNewPassword('');
        setInfo('Password updated. Sign in with your new password.');
      } else {
        await accept(await auth.passwordLogin(username, password));
      }
    } catch (e) {
      setError(
        e instanceof Error ? e.message : 'Sign-in could not be completed. Please try again.',
      );
    } finally {
      setBusy(false);
    }
  };

  const back = () => {
    setMode('login');
    setChallenge(null);
    setPassword('');
    setNewPassword('');
    setCode('');
    setPhone('');
    setError('');
    setInfo('');
  };
  const passwordChallenge = challenge && ['SELECT_CHALLENGE', 'PASSWORD'].includes(challenge.name);
  return (
    <main className="mobile-login mobile-welcome mobile-password-login">
      <div className="mobile-welcome-panel">
        <div className="mobile-welcome-mark">
          <img src="/branding/sadhana.webp" alt="" />
        </div>
        <span className="mobile-eyebrow">ACADEMY &amp; LEARNING PORTAL</span>
        <h1>
          {challenge
            ? 'Verify your sign-in'
            : mode === 'login'
              ? 'Sign in to Sadhana'
              : 'Reset password'}
        </h1>
        <form className="mobile-password-form" onSubmit={(event) => void submit(event)}>
          {!challenge && mode !== 'confirm-reset' && (
            <label>
              Email address or username
              <input
                autoComplete="username"
                placeholder="Email or username"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
              />
            </label>
          )}
          {((!challenge && mode === 'login') || passwordChallenge) && (
            <label>
              Password
              <input
                type="password"
                autoComplete="current-password"
                placeholder="Enter your password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
          )}
          {challenge?.name === 'NEW_PASSWORD_REQUIRED' && needsPhone(challenge) && (
            <label>
              Mobile number
              <input
                type="tel"
                autoComplete="tel"
                placeholder="+447700900123"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
              />
            </label>
          )}
          {(mode === 'confirm-reset' ||
            (challenge && !passwordChallenge && challenge.name !== 'NEW_PASSWORD_REQUIRED')) && (
            <label>
              Verification code
              <input
                autoComplete="one-time-code"
                inputMode="numeric"
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
              />
            </label>
          )}
          {(mode === 'confirm-reset' || challenge?.name === 'NEW_PASSWORD_REQUIRED') && (
            <label>
              New password
              <input
                type="password"
                autoComplete="new-password"
                required
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
              />
            </label>
          )}
          {(error || initialError) && (
            <p className="mobile-alert" role="alert">
              {error || initialError}
            </p>
          )}
          {info && <p role="status">{info}</p>}
          <button className="mobile-primary" type="submit" disabled={busy || unavailable || !auth}>
            {busy
              ? 'Please wait…'
              : challenge
                ? 'Continue'
                : mode === 'reset'
                  ? 'Send reset code'
                  : mode === 'confirm-reset'
                    ? 'Reset password'
                    : 'Sign in'}{' '}
            <ArrowRight size={18} />
          </button>
        </form>
        {!challenge && mode === 'login' ? (
          <button
            className="mobile-password-link"
            type="button"
            disabled={busy}
            onClick={() => {
              setMode('reset');
              setPassword('');
              setError('');
              setInfo('');
            }}
          >
            Forgot password?
          </button>
        ) : (
          <button className="mobile-password-link" type="button" disabled={busy} onClick={back}>
            Back to sign in
          </button>
        )}
        {!challenge && mode === 'login' && onOtherSignIn && (
          <button
            className="mobile-password-alternative"
            type="button"
            disabled={busy || unavailable}
            onClick={() => void onOtherSignIn()}
          >
            Other sign-in options
          </button>
        )}
        <div className="mobile-security">
          <ShieldCheck size={18} /> Secure sign-in to Sadhana
        </div>
      </div>
    </main>
  );
}
