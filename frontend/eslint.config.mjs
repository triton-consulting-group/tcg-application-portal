import js from "@eslint/js";
import globals from "globals";
import react from "eslint-plugin-react";
import hooks from "eslint-plugin-react-hooks";

export default [{ ignores: ["build/**", "node_modules/**", "**/*.test.js", "src/setupTests.js"] }, {
  files: ["src/**/*.{js,jsx}"],
  languageOptions: { ecmaVersion: "latest", sourceType: "module", parserOptions: { ecmaFeatures: { jsx: true } }, globals: globals.browser },
  settings: { react: { version: "18.3" } },
  plugins: { react, "react-hooks": hooks },
  rules: {
    ...js.configs.recommended.rules,
    "react/jsx-uses-react": "error", "react/jsx-uses-vars": "error",
    "react-hooks/rules-of-hooks": "error", "react-hooks/exhaustive-deps": "warn",
    "no-unused-vars": ["error", { argsIgnorePattern: "^_", caughtErrors: "none" }],
  },
}, {
  files: ["src/config/api.js", "src/Pages/Home/firebaseConfig.js"],
  languageOptions: { globals: { process: "readonly" } },
}];
