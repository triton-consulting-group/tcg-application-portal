# Website

React app built with Create React App. For setup, see the [first-day setup guide](../SETUP.md). Settings are listed in [`.env.example`](.env.example).

| Command | What it does |
| --- | --- |
| `npm start` | Development server at http://localhost:3000 |
| `CI=true npm test -- --watchAll=false` | Tests |
| `npm run build` | Production build in `build/` |

Pages are in `src/Pages/`, shared components in `src/components/` and the backend address in `src/config/api.js`. `vercel.json` sets security headers.

## Google sign-in on the hosted portal

Google sign-in uses a popup first. If the browser blocks it, a same-tab sign-in returns the user to their original application or admin action. The Vercel configuration proxies Firebase's `/__/auth/` helper on the portal's own origin so browsers can use first-party storage.

Before enabling the same-origin helper on a deployment:

1. In Firebase Authentication, authorize the deployed portal hostname.
2. In the project's Google OAuth web client, register `https://<portal-host>/__/auth/handler` as an authorized redirect URI.
3. Set the frontend build variable `REACT_APP_FIREBASE_AUTH_DOMAIN` to that same hostname and redeploy. For a different Firebase project, also update the helper destination in `vercel.json`.

These settings are specific to the deployed domain. Test a sign-in with popups and third-party storage blocked, then verify the Apply, View My Application and admin sign-in return paths. An extension that blocks all connections to Google or Firebase must allow the identity provider for sign-in to complete.

[Firebase's redirect configuration guide](https://firebase.google.com/docs/auth/web/redirect-best-practices)
