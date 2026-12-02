import { getRedirectResult, signInWithPopup, signInWithRedirect } from "firebase/auth";
import axios from "axios";
import { auth, provider } from "./firebaseConfig";
import API_BASE_URL from "../../config/api";

const REDIRECT_INTENT = "tcg.google-sign-in";
const redirectErrors = new Set([
  "auth/popup-blocked",
  "auth/operation-not-supported-in-this-environment",
  "auth/network-request-failed",
  "auth/timeout",
]);

async function destination(intent, user) {
  switch (intent) {
    case "home": return "/";
    case "apply": return `/application?email=${encodeURIComponent(user.email)}`;
    case "view": return `/application/view?email=${encodeURIComponent(user.email)}`;
    case "associate": return "/associate";
    case "settings": return "/admin/settings";
    case "admin": {
      const headers = { Authorization: `Bearer ${await user.getIdToken()}` };
      const response = await axios.post(`${API_BASE_URL}/api/admin/check`, { email: user.email }, {
        headers,
        validateStatus: status => status === 200 || status === 404,
      });
      if (!response.data.isAdmin) throw new Error("Access denied. This email is not registered as an admin.");
      return "/associate";
    }
    default: return "/";
  }
}

export async function startGoogleSignIn(intent) {
  let result;
  try {
    result = await signInWithPopup(auth, provider);
  } catch (error) {
    if (!redirectErrors.has(error.code)) throw error;
    // Store only a known action. No token, email, or caller-controlled return URL.
    sessionStorage.setItem(REDIRECT_INTENT, intent);
    try {
      await signInWithRedirect(auth, provider);
    } catch (redirectError) {
      sessionStorage.removeItem(REDIRECT_INTENT);
      throw redirectError;
    }
    return null;
  }
  return destination(intent, result.user);
}

let pendingRedirect;
export function finishGoogleRedirect() {
  if (pendingRedirect) return pendingRedirect;
  // Popup sign-in can still work in browsers where session storage is unavailable.
  let intent;
  try { intent = sessionStorage.getItem(REDIRECT_INTENT); } catch { return null; }
  if (!intent) return null;
  pendingRedirect = getRedirectResult(auth).then(result => {
    if (!result?.user) throw new Error("Google sign-in did not finish. Try signing in again.");
    return destination(intent, result.user);
  }).finally(() => {
    sessionStorage.removeItem(REDIRECT_INTENT);
    pendingRedirect = undefined;
  });
  return pendingRedirect;
}
