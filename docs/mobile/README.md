# Sadhana mobile app

The feature branch is `feature/sadhana-mobile-app`. It contains a Capacitor iOS and Android shell around a separate React mobile interface. The existing web portal remains available.

## Current scope

- Sign-in through Cognito Hosted UI using authorization code with PKCE, plus a sign-out confirmation for all roles.
- Teacher workspace with assigned classes, students and written homework feedback.
- Administrator workspace with calendar, people, venues, registrations and RSVP summaries. Fee management remains in the web portal.
- Linked learner and academy selection, class schedule, RSVP, homework overview, learning resources and practice logging.
- Resource links are refreshed before opening. File links are short-lived.
- Class time labels use the class timezone, including IST and UK daylight saving time.

The mobile preview uses synthetic in-memory data. It cannot access real accounts or persist changes.

## Preview locally

Install dependencies with `npm ci`, then run `npm run mobile:preview`. Open the URL printed by Vite and append `/?preview=1`. Use /?preview=teacher, /?preview=admin, /?preview=admin-multi, /?preview=teacher-multi, /?preview=student-multi, /?preview=signin or /?preview=signout for the staff and authentication screens. No AWS configuration is needed for this preview.

Run `npx vitest run app/tests/mobile`, `npm run typecheck`, `npm --prefix backend run typecheck` and `npm run mobile:build` to check the implementation.

The authenticated Dev web preview is available at https://sadhana-dev.sruti.co.uk/?mobile=1. Use the Web portal link to return to the standard portal. It uses the existing Dev web Cognito client and API. The native app requires its own client configuration.\n\n## Device testing

1. Copy `.env.mobile.example` to `.env.mobile.local` and populate the public Dev values. Never put client secrets or AWS credentials in these variables.
2. Use a dedicated public Cognito app client in the existing Dev user pool with authorization code grant, PKCE, the `openid email phone` scopes and no client secret. Configure the callback `uk.co.sadhana.academy://auth/callback` and logout URL `uk.co.sadhana.academy://auth/logout`.
3. The API authorizer must explicitly include that mobile client ID in its audience. The optional `CognitoMobileAppClientId` SAM parameter defaults to empty. Review a Dev changeset before applying it. The existing web client must remain in the audience.
4. Set `VITE_MOBILE_COGNITO_ISSUER`, `VITE_MOBILE_COGNITO_CLIENT_ID`, `VITE_MOBILE_COGNITO_DOMAIN` and `VITE_MOBILE_API_URL` for the same Dev environment. Set `VITE_MOBILE_STAGE=dev`.
5. With Xcode and iOS SDKs or Android Studio, a JDK and Android SDK installed, run `npm run mobile:ios` or `npm run mobile:android`. Configure signing in the native IDE and test on a simulator or device.
6. Verify sign-in and sign-out, teacher assignment boundaries, admin academy switching, homework feedback, linked profile switching, class timezone and RSVP, homework, resources, practice logging, token refresh and sign-out with approved Dev accounts.

No mobile infrastructure is deployed by building the web bundle. Production distribution and mobile client configuration require a separate release review.

## Mobile playground

Run npm run test:mobile:playground to check mobile navigation and screenshot baselines using synthetic data. Install Chromium with npx playwright install chromium first. Update baselines intentionally with npm run test:mobile:playground -- --update-snapshots and review the images.
