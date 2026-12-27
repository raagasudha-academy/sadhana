# Sadhana mobile app

The feature branch is `feature/sadhana-mobile-app`. The Capacitor iOS and Android shell and the authenticated Dev mobile preview use the same role-aware portal components, API client and permission checks as the desktop portal.

## Scope

- Administrators can access the same academy workspaces, registration reviews, calendars, venues, people, resources, messages and other authorised portal operations.
- Teachers see their assigned classes, students, homework and feedback, resources, messages and the read-only academy directory.
- Students and guardians can switch between authorised linked learners and academies, and use the full learning, attendance, RSVP, practice, resource and profile workflows.
- Venue creation, editing, archive, restore and eligible deletion use the existing desktop workflows. Fees appear only for Raaga Sudha.
- Native sign-in uses the Sadhana email and password form with Cognito. Sessions use secure device storage. Other sign-in options can use Cognito hosted sign-in with PKCE. Phone verification, signed media uploads and authenticated operations use the native HTTP transport.

## Preview locally

Install dependencies with `npm ci`, then run `npm run mobile:preview`. The original synthetic playground is available at `/?preview=admin`, `/?preview=teacher`, `/?preview=student-multi`, `/?preview=signin` and the other existing preview routes.

The full shared portal is exercised with synthetic accounts at `/e2e-fixtures/roles.html?scenario=mobile-parity&scope=sruti&role=admin`. Change `role` to `teacher`, `student` or `guardian`. These fixtures never write to AWS.

The authenticated Dev web preview is at https://sadhana-dev.sruti.co.uk/?mobile=1. Use the Web portal link to return to the standard portal. It uses the existing Dev web Cognito client and API. Native builds require their own client configuration.

The production web build enables the shared responsive portal directly. Phones use the mobile layout at either production portal address, with no preview toolbar or URL parameter. Desktop screens retain the standard portal layout.

## Device testing

1. Copy `.env.mobile.example` to `.env.mobile.local` and populate the public Dev values. Never put client secrets or AWS credentials in these variables.
2. Use a dedicated public Cognito app client in the existing Dev user pool with `ALLOW_USER_AUTH`, `ALLOW_REFRESH_TOKEN_AUTH` and no client secret. For hosted sign-in options, also enable authorization code grant and the `openid email phone aws.cognito.signin.user.admin` scopes. Configure the callback `uk.co.sadhana.academy://auth/callback` and logout URL `uk.co.sadhana.academy://auth/logout`.
3. The API authorizer must explicitly include that mobile client ID in its audience. The optional `CognitoMobileAppClientId` SAM parameter defaults to empty. Review a Dev changeset before applying it. The existing web client must remain in the audience.
4. Set `VITE_MOBILE_COGNITO_ISSUER`, `VITE_MOBILE_COGNITO_CLIENT_ID`, `VITE_MOBILE_COGNITO_DOMAIN` and `VITE_MOBILE_API_URL` for the same Dev environment. Set `VITE_MOBILE_STAGE=dev`.
   To enable the authorised SwaraMitra and Dev controls, also set `VITE_SWARAMITRA_PAIRING_API_URL`, `VITE_SWARAMITRA_PAIRING_STAGE` and `VITE_DEV_ENVIRONMENT_API_URL` to the matching environment values. Keep production and Dev configurations separate.
5. With Xcode and iOS SDKs or Android Studio, a JDK and Android SDK installed, run `npm run mobile:ios` or `npm run mobile:android`. Configure signing in the native IDE and test on a simulator or device.
6. Verify sign-in and sign-out, teacher assignment boundaries, admin academy switching, homework feedback, linked profile switching, class timezone and RSVP, homework, resources, practice logging, token refresh and sign-out with approved Dev accounts.

No mobile infrastructure is deployed by building the web bundle. Production distribution and mobile client configuration require a separate release review.

## Mobile playground

Run `npm run test:mobile:playground` to check mobile navigation and screenshot baselines using synthetic data. Install Chromium with npx playwright install chromium first. Update baselines intentionally with npm run test:mobile:playground -- --update-snapshots and review the images.

The parity suite exercises the shared portal at mobile width, including venue lifecycle actions and role boundaries. Native microphone, file uploads and sign-in still require device or simulator verification.
