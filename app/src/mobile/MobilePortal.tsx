import { useMemo, useState } from 'react';
import App from '../App';
import type { CloudSession } from '../CloudAuth';
import '../portalStyles';
import './mobileParity.css';

/** The portal owns navigation, permissions and workflows for every screen size. */
export default function MobilePortal({
  cloud,
  confirmSignOutOnMobile = false,
}: {
  cloud: CloudSession;
  confirmSignOutOnMobile?: boolean;
}) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const mobileCloud = useMemo(
    () => ({
      ...cloud,
      signOut: async () => {
        if (confirmSignOutOnMobile && window.innerWidth > 720) return cloud.signOut();
        setError('');
        setConfirm(true);
      },
    }),
    [cloud, confirmSignOutOnMobile],
  );
  const signOut = async () => {
    setBusy(true);
    try {
      await cloud.signOut();
      setConfirm(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not sign out. Please try again.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mobile-parity-workspace">
      <App cloud={mobileCloud} />
      {confirm && (
        <div className="mobile-parity-overlay">
          <section
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="mobile-signout-title"
            className="mobile-parity-confirm"
          >
            <h2 id="mobile-signout-title">Sign out of Sadhana?</h2>
            <p>You can sign in again whenever you need your academy workspace.</p>
            {error && <p role="alert">{error}</p>}
            <div>
              <button type="button" disabled={busy} onClick={() => setConfirm(false)}>
                Cancel
              </button>
              <button type="button" disabled={busy} onClick={() => void signOut()}>
                {busy ? 'Signing out…' : 'Sign out'}
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
