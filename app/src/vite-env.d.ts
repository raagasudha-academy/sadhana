/// <reference types="vite/client" />
interface ImportMetaEnv {
  readonly VITE_SADHANA_GA_SRUTI_ID?: string;
  readonly VITE_SADHANA_GA_RAAGA_ID?: string;
  readonly VITE_SADHANA_COGNITO_ISSUER?: string;
  readonly VITE_SADHANA_COGNITO_CLIENT_ID?: string;
  readonly VITE_SADHANA_COGNITO_DOMAIN?: string;
  readonly VITE_SADHANA_API_URL?: string;
  readonly VITE_SADHANA_EMAIL_LOGIN_PROXY?: string;
  readonly VITE_SWARAMITRA_HEALTH_URL?: string;
  readonly VITE_SWARAMITRA_PAIRING_API_URL?: string;
  readonly VITE_DEV_ENVIRONMENT_API_URL?: string;
  readonly VITE_SWARAMITRA_PAIRING_STAGE?: 'dev' | 'prod';
}
interface ImportMeta {
  readonly env: ImportMetaEnv;
}
