# Website

React app built with Create React App. For setup, see the [first-day setup guide](../SETUP.md). Settings are listed in [`.env.example`](.env.example).

| Command | What it does |
| --- | --- |
| `npm start` | Development server at http://localhost:3000 |
| `CI=true npm test -- --watchAll=false` | Tests |
| `npm run build` | Production build in `build/` |

Pages are in `src/Pages/`, shared components in `src/components/` and the backend address in `src/config/api.js`. `vercel.json` sets security headers.
