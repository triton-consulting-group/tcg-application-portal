const { initializeApp } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");

let app = null;

// Only the project ID is needed to verify ID tokens; no service account required.
const getFirebaseAuth = () => {
  if (!app) {
    if (!process.env.FIREBASE_PROJECT_ID) {
      throw new Error("FIREBASE_PROJECT_ID is not set");
    }
    app = initializeApp({ projectId: process.env.FIREBASE_PROJECT_ID });
  }
  return getAuth(app);
};

module.exports = { getFirebaseAuth };
