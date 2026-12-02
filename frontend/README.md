# Website

React app built with Vite on Node 22. For setup, see the [first-day setup guide](../SETUP.md). Public settings are listed in [`.env.example`](.env.example). Vite explicitly exposes only the listed public keys; the retired admin token is always blank.

| Command | What it does |
| --- | --- |
| `npm start` | Development server at http://localhost:3000 |
| `npm run lint` | Lint, with warnings treated as failures |
| `npm test -- --runInBand` | Jest component, API and deep-link tests |
| `npm run build` | Production build in `build/` |

Pages are in `src/Pages/`, shared components in `src/components/` and the backend address in `src/config/api.js`. `vercel.json` sets security headers.

Source files containing JSX use `.jsx`. The deployment keeps `build/` as its output directory. The development server stays on port 3000, and Firebase's same-origin `/__/auth/` proxy remains ahead of the application rewrites. Public configuration continues using `REACT_APP_*` names, so existing hosting variables remain valid. There is no environment file committed in the repository.

Dependency overrides keep Firebase's unused Node gRPC dependency patched and use patched Glob/Minimatch releases in Jest. They apply only to modern Glob/Minimatch APIs; legacy consumers retain their compatible major. Remove the overrides when upstream ranges accept the fixed versions. Run lint, tests (including coverage), a build and the local browser journey after changing them.

## Google sign-in on the hosted portal

Google sign-in uses a popup first. If the browser blocks it, a same-tab sign-in returns the user to their original application or admin action. The Vercel configuration proxies Firebase's `/__/auth/` helper on the portal's own origin so browsers can use first-party storage.

Before enabling the same-origin helper on a deployment:

1. In Firebase Authentication, authorize the deployed portal hostname.
2. In the project's Google OAuth web client, register `https://<portal-host>/__/auth/handler` as an authorized redirect URI.
3. Set the frontend build variable `REACT_APP_FIREBASE_AUTH_DOMAIN` to that same hostname and redeploy. For a different Firebase project, also update the helper destination in `vercel.json`.

These settings are specific to the deployed domain. Test a sign-in with popups and third-party storage blocked, then verify the Apply, View My Application and admin sign-in return paths. An extension that blocks all connections to Google or Firebase must allow the identity provider for sign-in to complete.

[Firebase's redirect configuration guide](https://firebase.google.com/docs/auth/web/redirect-best-practices)
