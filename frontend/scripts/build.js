// Also enforced by the explicit public-key allowlist in vite.config.mjs.
process.env.REACT_APP_ADMIN_API_TOKEN = "";

import("vite").then(({ build }) => build()).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
