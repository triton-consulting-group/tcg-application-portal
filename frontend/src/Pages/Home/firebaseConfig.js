import { initializeApp } from "firebase/app";
import { getAuth, GoogleAuthProvider, connectAuthEmulator } from "firebase/auth";

const firebaseConfig = {
  apiKey: process.env.REACT_APP_FIREBASE_API_KEY,
  authDomain: process.env.REACT_APP_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.REACT_APP_FIREBASE_PROJECT_ID,
  storageBucket: process.env.REACT_APP_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.REACT_APP_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.REACT_APP_FIREBASE_APP_ID,
  measurementId: process.env.REACT_APP_FIREBASE_MEASUREMENT_ID
};


// Initialize Firebase
const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
// End-to-end tests only (e2e/): sign in against the local Firebase Auth emulator. Never set in production.
if (process.env.REACT_APP_AUTH_EMULATOR_HOST) {
  connectAuthEmulator(auth, `http://${process.env.REACT_APP_AUTH_EMULATOR_HOST}`, { disableWarnings: true });
}
export const provider = new GoogleAuthProvider();
// Always show Google's account picker, so "Switch account" can't silently reuse the current account
provider.setCustomParameters({ prompt: "select_account" });

// User-facing message for a failed Google sign-in
export const getSignInErrorMessage = (error) => {
  if (error.code === "auth/network-request-failed") {
    return "Google sign-in could not connect. Check your connection and allow the sign-in service in your browser.";
  }
  return error.message || "Google sign-in could not finish. Please try again.";
};

export default app;
