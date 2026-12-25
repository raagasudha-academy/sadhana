import { useEffect, useState } from 'react';
import './sadhanaAnalytics.css';

type Academy = 'sruti' | 'raaga';
type Scope = Academy | 'combined';
type Preference = 'accepted' | 'declined';
export type PortalAccessRole = 'admin' | 'teacher' | 'parent' | 'viewer';
type Gtag = (...args: unknown[]) => void;
declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: Gtag;
    [key: `ga-disable-${string}`]: boolean | undefined;
  }
}

const hosts: Record<Academy, string> = {
  sruti: 'sadhana.sruti.co.uk',
  raaga: 'sadhana.raagasudhamusic.co.uk',
};
const ids: Record<Academy, string | undefined> = {
  sruti: import.meta.env.VITE_SADHANA_GA_SRUTI_ID || 'G-VDRNKVLHPE',
  raaga: import.meta.env.VITE_SADHANA_GA_RAAGA_ID || 'G-W8CH68BMGF',
};

// Only these fixed labels can leave the portal. Never use the browser URL,
// document title, account details, or user-entered text as analytics fields.
const pages: Record<string, string> = {
  Dashboard: 'Dashboard',
  Timetable: 'Timetable',
  Calendar: 'Calendar',
  'Master classes': 'Master classes',
  'Website Registrations': 'Website Registrations',
  'Families & Students': 'Families and Students',
  Communications: 'Communications',
  Messages: 'Messages',
  Fees: 'Fees',
  'WhatsApp pairing': 'WhatsApp pairing',
  'WhatsApp Group Sources': 'Group Resources',
  'My Classes': 'My Classes',
  'My Students': 'My Students',
  'Student Work': 'Student Work',
  'Syllabus & Resources': 'Syllabus and Resources',
  Teachers: 'Teachers',
  Administrators: 'Administrators',
  Venues: 'Venues',
  'Account Access': 'Account Access',
  'Class reminders': 'Class reminders',
  'My Profile': 'My Profile',
};
const lastPages = new Map<string, string>();
const academies: Academy[] = ['sruti', 'raaga'];

function preference(scope: Scope): Preference | null {
  try {
    const value = localStorage.getItem(`sadhana:analytics:${scope}`);
    // Remember a refusal on this device. Obtain fresh consent for each
    // signed-in session so a shared browser cannot transfer consent.
    return value === 'declined' ? value : null;
  } catch {
    return null;
  }
}

function stopAnalytics(id: string) {
  window[`ga-disable-${id}`] = true;
  lastPages.delete(id);
}

function removeCookies(id: string) {
  const suffix = id.replace(/^G-/, '');
  const names = ['_ga', `_ga_${suffix}`];
  const domainParts = window.location.hostname.split('.');
  for (const name of names) {
    for (let i = 0; i < domainParts.length - 1; i++) {
      const domain = domainParts.slice(i).join('.');
      document.cookie = `${name}=; Max-Age=0; path=/; domain=${domain}; SameSite=Lax; Secure`;
    }
    document.cookie = `${name}=; Max-Age=0; path=/; SameSite=Lax; Secure`;
  }
}

function trackPage(id: string, host: string, label: string, combined: boolean) {
  const w = window;
  w[`ga-disable-${id}`] = false;
  w.dataLayer = w.dataLayer || [];
  w.gtag =
    w.gtag ||
    function () {
      // gtag expects the Arguments object used by Google's standard snippet.
      // eslint-disable-next-line prefer-rest-params
      w.dataLayer!.push(arguments);
    };
  const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const location = `https://${host}/view/${combined ? 'all-institutions/' : ''}${slug}`;
  const title = combined ? `All Institutions · ${label}` : label;
  if (location === lastPages.get(id)) return;
  lastPages.set(id, location);
  w.gtag('js', new Date());
  w.gtag('config', id, {
    send_page_view: false,
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
    cookie_domain: 'none',
    page_location: location,
    page_referrer: '',
    page_title: title,
  });
  w.gtag('event', 'page_view', {
    send_to: id,
    page_location: location,
    page_referrer: '',
    page_title: title,
  });
  if (!document.querySelector('script[data-sadhana-analytics]')) {
    const script = document.createElement('script');
    script.async = true;
    script.referrerPolicy = 'no-referrer';
    script.dataset.sadhanaAnalytics = 'true';
    script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`;
    document.head.appendChild(script);
  }
}

export default function SadhanaAnalytics({
  workspace,
  accessRole,
  page,
}: {
  workspace: string;
  accessRole?: PortalAccessRole;
  page: string;
}) {
  const hostAcademy = academies.find((key) => hosts[key] === window.location.hostname);
  const scope: Scope | null = !hostAcademy
    ? null
    : workspace === 'combined' && accessRole === 'admin'
      ? 'combined'
      : workspace === hostAcademy
        ? hostAcademy
        : null;
  const targets = scope === 'combined' ? academies : scope ? [scope] : [];
  const validId = (academy: Academy) => /^G-[A-Z0-9]+$/.test(ids[academy]?.trim() || '');
  // The caller supplies a parent role only for a verified guardian in the
  // guardian view. Direct learner views never receive an access role.
  const eligible = !!scope && !!accessRole && targets.every(validId);
  const [selection, setSelection] = useState<{ scope: Scope; value: Preference } | null>(null);
  const choice = selection?.scope === scope ? selection.value : null;
  const [settings, setSettings] = useState(false);
  const [adult, setAdult] = useState(false);

  useEffect(() => {
    const saved = scope ? preference(scope) : null;
    setSelection(scope && saved ? { scope, value: saved } : null);
    setSettings(false);
    setAdult(false);
  }, [scope]);

  useEffect(() => {
    return () => {
      for (const target of scope === 'combined' ? academies : scope ? [scope] : []) {
        const id = ids[target]?.trim();
        if (id) stopAnalytics(id);
      }
    };
  }, [scope]);

  useEffect(() => {
    if (!scope || !hostAcademy) return;
    for (const target of scope === 'combined' ? academies : [scope]) {
      const id = ids[target]?.trim();
      if (!id) continue;
      if (eligible && choice === 'accepted') {
        trackPage(id, hosts[hostAcademy], pages[page] || 'Other portal page', scope === 'combined');
      } else {
        stopAnalytics(id);
      }
    }
  }, [scope, hostAcademy, choice, eligible, page]);

  function save(value: Preference) {
    if (!scope) return;
    if (value === 'declined') {
      for (const target of scope === 'combined' ? academies : [scope]) {
        const id = ids[target]?.trim();
        if (id) {
          stopAnalytics(id);
          removeCookies(id);
        }
      }
    }
    try {
      if (value === 'declined') localStorage.setItem(`sadhana:analytics:${scope}`, value);
      else localStorage.removeItem(`sadhana:analytics:${scope}`);
    } catch {
      /* Storage may be unavailable. */
    }
    setSelection({ scope, value });
    setSettings(false);
    setAdult(false);
  }

  if (!eligible) return null;
  const show = choice === null || settings;
  return (
    <div className="sadhana-analytics">
      {show && (
        <section className="sadhana-analytics-panel" aria-label="Analytics preferences">
          <strong>Optional usage analytics</strong>
          <p>
            With your permission, Google Analytics uses cookies to count visits by adult staff and
            parents to portal sections. We do not send names, student records or form contents. You
            can change your choice at any time.
            {scope === 'combined' &&
              ' In All Institutions, counts are sent to both the Śruti and Raaga Sudha Sadhana analytics properties.'}
          </p>
          <label>
            <input type="checkbox" checked={adult} onChange={(e) => setAdult(e.target.checked)} /> I
            am 18 or over.
          </label>
          <div className="sadhana-analytics-actions">
            <button type="button" onClick={() => save('accepted')} disabled={!adult}>
              Allow analytics
            </button>
            <button type="button" onClick={() => save('declined')}>
              Decline
            </button>
            {settings && (
              <button type="button" onClick={() => setSettings(false)}>
                Close
              </button>
            )}
          </div>
        </section>
      )}
      <button
        className="sadhana-analytics-link"
        type="button"
        onClick={() => {
          setAdult(false);
          setSettings(true);
        }}
      >
        Analytics preferences
      </button>
    </div>
  );
}
