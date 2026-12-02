import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

// Retain the deployed public configuration names during the CRA migration.
// Only this explicit list can enter browser code; server secrets never do.
const publicKeys = ["API_BASE_URL", "AUTH_EMULATOR_HOST", "FIREBASE_API_KEY", "FIREBASE_AUTH_DOMAIN",
  "FIREBASE_PROJECT_ID", "FIREBASE_STORAGE_BUCKET", "FIREBASE_MESSAGING_SENDER_ID", "FIREBASE_APP_ID", "FIREBASE_MEASUREMENT_ID"];
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "REACT_APP_");
  return {
    plugins: [react()],
    define: Object.fromEntries([
      ...publicKeys.map(key => [`process.env.REACT_APP_${key}`, JSON.stringify(env[`REACT_APP_${key}`] || "")]),
      ["process.env.REACT_APP_ADMIN_API_TOKEN", JSON.stringify("")],
    ]),
    server: { host: "localhost", port: 3000, strictPort: true },
    build: { outDir: "build", sourcemap: false },
  };
});
