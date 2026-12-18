// This is a UI selector only. Cognito and the API authorize all data access.
export function useMobileWebPreview() {
  if (import.meta.env.VITE_SADHANA_MOBILE_WEB_PREVIEW !== 'enabled') return false;
  const choice = new URLSearchParams(window.location.search).get('mobile');
  try {
    if (choice === '1') sessionStorage.setItem('sadhana:dev-mobile-preview', '1');
    if (choice === '0') sessionStorage.removeItem('sadhana:dev-mobile-preview');
    return sessionStorage.getItem('sadhana:dev-mobile-preview') === '1';
  } catch {
    return choice === '1';
  }
}
