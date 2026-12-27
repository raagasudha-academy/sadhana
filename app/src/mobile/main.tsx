import { lazy, StrictMode, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { App as NativeApp } from '@capacitor/app';
import { Browser } from '@capacitor/browser';
import { createSadhanaApi, type StaffResponse } from '../api/sadhanaClient';
import { MobileAuth } from './auth';
import { MOBILE_CALLBACK, MOBILE_LOGOUT, mobileConfig } from './config';
import {
  createCognitoRequest,
  isNativeMobile,
  nativeApiFetch,
  nativeStorage,
  tokenRequest,
} from './native';
import type { CloudSession } from '../CloudAuth';
import { createPhoneActions } from './phoneActions';
import { MobilePasswordSignIn } from './MobilePasswordSignIn';
import './mobile.css';

const MobilePortal = lazy(() => import('./MobilePortal'));
const config = mobileConfig(import.meta.env);
const auth = config
  ? new MobileAuth(
      config,
      nativeStorage,
      tokenRequest,
      Date.now,
      createCognitoRequest(config.issuer),
    )
  : null;
const message = (e: unknown) => (e instanceof Error ? e.message : 'Please try again.');

function MobileRoot() {
  const [staff, setStaff] = useState<StaffResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const lastCallback = useRef('');
  const api = useMemo(
    () =>
      config && auth
        ? createSadhanaApi({
            baseUrl: config.apiUrl,
            getAccessToken: () => auth.accessToken(),
            fetcher: nativeApiFetch,
          })
        : null,
    [],
  );
  const check = async () => {
    if (!auth || !api) return;
    const session = await auth.session();
    if (!session) {
      setStaff(null);
      return;
    }
    setStaff(await api.currentStaff());
  };
  useEffect(() => {
    if (!isNativeMobile() || !auth || !api) {
      setLoading(false);
      return;
    }
    let active = true;
    const handle = async (url: string) => {
      if (url === MOBILE_LOGOUT) {
        await Browser.close().catch(() => {});
        return;
      }
      if (!url.startsWith(MOBILE_CALLBACK + '?') || lastCallback.current === url) return;
      lastCallback.current = url;
      setLoading(true);
      setError('');
      try {
        await auth.finishLogin(url);
        await Browser.close().catch(() => {});
        await check();
      } catch (e) {
        await Browser.close().catch(() => {});
        if (active) setError(message(e));
      } finally {
        if (active) setLoading(false);
      }
    };
    const listeners = Promise.all([
      NativeApp.addListener('appUrlOpen', ({ url }) => {
        void handle(url);
      }),
    ]);
    void listeners
      .then(async () => {
        const launch = await NativeApp.getLaunchUrl();
        if (
          launch?.url &&
          (launch.url === MOBILE_LOGOUT || launch.url.startsWith(MOBILE_CALLBACK + '?'))
        )
          await handle(launch.url);
        else await check();
      })
      .catch((e) => {
        if (active) setError(message(e));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      void listeners
        .then((handles) => handles.forEach((handle) => void handle.remove()))
        .catch(() => {});
    };
    // The native client and API are constant for the lifetime of this build.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const signOut = async () => {
    setError('');
    try {
      if (!auth) return;
      const result = await auth.signOut();
      setStaff(null);
      if (!result.passwordSession) {
        await Browser.open({ url: result.logoutUrl }).catch(() => {
          setError('Signed out on this device. Browser sign-out could not be completed.');
        });
      }
      if (!result.revoked)
        setError('Signed out on this device. The remote session could not be revoked.');
    } catch (e) {
      setError(message(e));
      throw e;
    }
  };
  const otherSignIn = async () => {
    if (!auth) return;
    setError('');
    try {
      await Browser.open({ url: await auth.startLogin() });
    } catch (e) {
      setError(message(e));
    }
  };
  const cloud = useMemo<CloudSession | null>(() => {
    if (!staff || !api || !auth || !config) return null;
    const getAccessToken = () => auth.accessToken();
    return {
      staff,
      api,
      getAccessToken,
      fetcher: nativeApiFetch,
      signOut,
      ...createPhoneActions(config.issuer, getAccessToken, nativeApiFetch),
    };
    // signOut only uses the module-level auth and stable state setters.
  }, [staff, api]);
  useEffect(() => {
    if (!isNativeMobile()) return;
    const openExternal = (event: MouseEvent) => {
      const link = (event.target as Element | null)?.closest?.('a[target="_blank"]');
      if (!(link instanceof HTMLAnchorElement) || !/^https?:\/\//i.test(link.href)) return;
      event.preventDefault();
      void Browser.open({ url: link.href }).catch(() => {});
    };
    document.addEventListener('click', openExternal);
    return () => document.removeEventListener('click', openExternal);
  }, []);
  if (cloud)
    return (
      <Suspense
        fallback={
          <main className="mobile-login">
            <p role="status">Loading your workspace…</p>
          </main>
        }
      >
        <MobilePortal cloud={cloud} />
      </Suspense>
    );
  if (loading)
    return (
      <main className="mobile-login">
        <p role="status">Checking your session…</p>
      </main>
    );
  return (
    <MobilePasswordSignIn
      auth={auth}
      onAuthenticated={async () => {
        setError('');
        await check();
      }}
      onOtherSignIn={otherSignIn}
      unavailable={!config || !isNativeMobile()}
      initialError={
        error ||
        (!config
          ? 'Mobile configuration is missing. Set the mobile environment values before building.'
          : !isNativeMobile()
            ? 'Open the installed app to sign in securely.'
            : '')
      }
    />
  );
}

async function start() {
  const root = createRoot(document.getElementById('root')!);
  // Synthetic, offline previews exist only in the Vite development server.
  const preview = new URLSearchParams(window.location.search).get('preview');
  if (import.meta.env.DEV && preview) {
    const { PreviewApp } = await import('./PreviewApp');
    root.render(<PreviewApp screen={preview} />);
    return;
  }
  root.render(
    <StrictMode>
      <MobileRoot />
    </StrictMode>,
  );
}
void start();
