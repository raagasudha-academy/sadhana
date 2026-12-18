export const MOBILE_CALLBACK = 'uk.co.sadhana.academy://auth/callback';
export const MOBILE_LOGOUT = 'uk.co.sadhana.academy://auth/logout';

export type MobileConfig = {
  stage: 'dev' | 'prod';
  issuer: string;
  clientId: string;
  domain: string;
  apiUrl: string;
};

export function mobileConfig(env: Record<string, unknown>): MobileConfig | null {
  const value = (key: string) =>
    String(env[key] || '')
      .trim()
      .replace(/\/$/, '');
  const stage = value('VITE_MOBILE_STAGE');
  const issuer = value('VITE_MOBILE_COGNITO_ISSUER');
  const clientId = value('VITE_MOBILE_COGNITO_CLIENT_ID');
  const domain = value('VITE_MOBILE_COGNITO_DOMAIN');
  const apiUrl = value('VITE_MOBILE_API_URL');
  const httpsUrl = (url: string) => {
    try {
      const parsed = new URL(url);
      return (
        parsed.protocol === 'https:' &&
        !parsed.username &&
        !parsed.password &&
        !parsed.search &&
        !parsed.hash
      );
    } catch {
      return false;
    }
  };
  if (
    (stage !== 'dev' && stage !== 'prod') ||
    !/^https:\/\/cognito-idp\.[a-z0-9-]+\.amazonaws\.com\/[a-z0-9-]+_[A-Za-z0-9]+$/.test(issuer) ||
    !/^[A-Za-z0-9]+$/.test(clientId) ||
    !/^https:\/\/[a-z0-9.-]+$/i.test(domain) ||
    !httpsUrl(apiUrl)
  )
    return null;
  return { stage, issuer, clientId, domain, apiUrl };
}
