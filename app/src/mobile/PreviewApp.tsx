import { useMemo, useState } from 'react';
import { MobilePasswordSignIn } from './MobilePasswordSignIn';
import { MobileLearning } from './MobileLearning';
import { MobileStaff } from './MobileStaff';
import { previewStaff } from './previewStaff';
import { previewApi } from './preview';

const previewAuth = {
  passwordLogin: async () => ({
    session: { accessToken: 'preview', refreshToken: 'preview', expiresAt: 0 },
  }),
  answerPasswordChallenge: async () => ({
    session: { accessToken: 'preview', refreshToken: 'preview', expiresAt: 0 },
  }),
  forgotPassword: async () => {},
  confirmForgotPassword: async () => {},
};

export function PreviewApp({ screen }: { screen: string }) {
  const [page, setPage] = useState(screen);
  const role = screen.startsWith('admin') ? 'admin' : 'teacher';
  const multi = screen.endsWith('-multi');
  const staff = useMemo(() => previewStaff(role, multi), [role, multi]);
  const learner = useMemo(() => previewApi(screen === 'student-multi'), [screen]);
  const signOut = async () => {
    setPage('signin');
  };
  if (page === 'signin')
    return <MobilePasswordSignIn auth={previewAuth} onAuthenticated={() => setPage(role)} />;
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
