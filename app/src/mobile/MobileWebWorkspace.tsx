import { lazy, Suspense, useEffect, useState } from 'react';
import type { CloudSession } from '../CloudAuth';
import { MobileLearning } from './MobileLearning';
import { MobileStaff } from './MobileStaff';
import './mobile.css';

const Profile = lazy(() => import('../SadhanaMyProfile'));

export default function MobileWebWorkspace({ cloud }: { cloud: CloudSession }) {
  const [gate, setGate] = useState<'checking' | 'required' | 'error' | 'clear'>('checking');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    setGate('checking');
    void cloud.api
      .getMyProfile()
      .then((profile) => {
        if (active)
          setGate(
            (profile.hasGuardianProfile || cloud.staff.role === 'learner') &&
              (profile.phoneVerificationRequired || profile.phoneSyncRequired)
              ? 'required'
              : 'clear',
          );
      })
      .catch(() => {
        if (active) setGate('error');
      });
    return () => {
      active = false;
    };
  }, [cloud.api, cloud.staff.role, revision]);
  return (
    <div className="mobile-web-preview">
      <div className="mobile-web-bar">
        <span>Dev · Mobile preview</span>
        <a href="?mobile=0">Web portal</a>
      </div>
      {gate === 'checking' || gate === 'error' || gate === 'required' ? (
        <main className="mobile-login">
          <section>
            {gate === 'checking' && <p role="status">Checking your account…</p>}
            {gate === 'error' && (
              <>
                <h1>We couldn’t check your account</h1>
                <button onClick={() => setRevision((n) => n + 1)}>Try again</button>
                <button onClick={() => void cloud.signOut()}>Sign out</button>
              </>
            )}
            {gate === 'required' && (
              <>
                <h1>Verify your phone number</h1>
                <Suspense fallback={<p role="status">Loading verification…</p>}>
                  <Profile
                    cloud={cloud}
                    phoneVerificationOnly
                    onPhoneSyncResolved={() => setGate('clear')}
                  />
                </Suspense>
                <button onClick={() => void cloud.signOut()}>Sign out</button>
              </>
            )}
          </section>
        </main>
      ) : cloud.staff.role === 'learner' ? (
        <MobileLearning api={cloud.api} name={cloud.staff.displayName} onSignOut={cloud.signOut} />
      ) : (
        <MobileStaff api={cloud.api} staff={cloud.staff} onSignOut={cloud.signOut} />
      )}
    </div>
  );
}
