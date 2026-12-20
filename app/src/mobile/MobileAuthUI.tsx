import { useState } from 'react';
import { ArrowRight, LogOut, ShieldCheck, X } from 'lucide-react';

export function MobileSignIn({
  onSignIn,
  waiting = false,
  onCancel,
  error,
  unavailable = false,
}: {
  onSignIn: () => void;
  waiting?: boolean;
  onCancel?: () => void;
  error?: string;
  unavailable?: boolean;
}) {
  return (
    <main className="mobile-login mobile-welcome">
      <div className="mobile-welcome-panel">
        <div className="mobile-welcome-mark">
          <img src="/branding/sadhana.webp" alt="" />
        </div>
        <span className="mobile-eyebrow">SADHANA MOBILE</span>
        <h1>Sign in to Sadhana</h1>
        <p>Your classes, learning and academy workspace, wherever you are.</p>
        <button className="mobile-primary" disabled={waiting || unavailable} onClick={onSignIn}>
          {waiting ? 'Opening secure sign-in…' : 'Continue to sign in'} <ArrowRight size={18} />
        </button>
        {waiting && onCancel && <button onClick={onCancel}>Cancel</button>}
        <div className="mobile-security">
          <ShieldCheck size={18} /> Secure sign-in opens in your browser
        </div>
        {error && (
          <p className="mobile-alert" role="alert">
            {error}
          </p>
        )}
      </div>
    </main>
  );
}

export function MobileAccount({
  name,
  role,
  detail,
  onSignOut,
  initialConfirm = false,
}: {
  name?: string;
  role: string;
  detail?: string;
  onSignOut: () => Promise<void>;
  initialConfirm?: boolean;
}) {
  const [confirm, setConfirm] = useState(initialConfirm);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await onSignOut();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not sign out. Please try again.');
    } finally {
      setBusy(false);
    }
  };
  if (confirm)
    return (
      <section className="mobile-card mobile-confirm" aria-labelledby="signout-title">
        <div className="mobile-icon-tile">
          <LogOut size={23} />
        </div>
        <span className="mobile-eyebrow">ACCOUNT</span>
        <h1 id="signout-title">Sign out of Sadhana?</h1>
        <p>You can sign in again whenever you need your academy workspace.</p>
        {error && (
          <p className="mobile-alert" role="alert">
            {error}
          </p>
        )}
        <button className="mobile-primary" disabled={busy} onClick={() => void submit()}>
          {busy ? 'Signing out…' : 'Sign out'}
        </button>
        <button
          disabled={busy}
          onClick={() => {
            setConfirm(false);
            setError('');
          }}
        >
          <X size={16} /> Cancel
        </button>
      </section>
    );
  return (
    <section className="mobile-card">
      <span className="mobile-eyebrow">SADHANA</span>
      <h1>Account</h1>
      <h2>{name || 'Sadhana account'}</h2>
      <p>
        {role}
        {detail ? ' · ' + detail : ''}
      </p>
      <button className="mobile-signout" onClick={() => setConfirm(true)}>
        <LogOut size={17} /> Sign out
      </button>
    </section>
  );
}
