import { useMemo, useState } from 'react';
import { MobileSignIn } from './MobileAuthUI';
import { MobileLearning } from './MobileLearning';
import { MobileStaff } from './MobileStaff';
import { previewStaff } from './previewStaff';
import { previewApi } from './preview';

export function PreviewApp({ screen }: { screen: string }) {
  const [page, setPage] = useState(screen);
  const role = screen.startsWith('admin') ? 'admin' : 'teacher';
  const multi = screen.endsWith('-multi');
  const staff = useMemo(() => previewStaff(role, multi), [role, multi]);
  const learner = useMemo(() => previewApi(screen === 'student-multi'), [screen]);
  const signOut = async () => {
    setPage('signin');
  };
  if (page === 'signin') return <MobileSignIn onSignIn={() => setPage(role)} />;
  if (
    page === 'teacher' ||
    page === 'admin' ||
    page === 'signout' ||
    page === 'admin-multi' ||
    page === 'teacher-multi'
  )
    return (
      <MobileStaff key={page} {...staff} onSignOut={signOut} initialConfirm={page === 'signout'} />
    );
  return <MobileLearning api={learner} name="Mohana (demo)" onSignOut={signOut} />;
}
