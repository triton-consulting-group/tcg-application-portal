import axios from "axios";
import { auth } from "../Pages/Home/firebaseConfig";

// The Firebase SDK decides when to refresh an ID token using the device clock.
// If that clock is wrong or jumps (e.g. an NTP correction), it can hand out a
// token the backend already considers expired. When a request carrying a
// bearer token comes back 401, force a fresh token and retry it once.

const getHeader = (headers, name) =>
  typeof headers?.get === "function" ? headers.get(name) : headers?.[name];

const setHeader = (headers, name, value) => {
  if (typeof headers?.set === "function") {
    headers.set(name, value);
    return headers;
  }
  return { ...headers, [name]: value };
};

const hasBearerToken = (headers) =>
  String(getHeader(headers, "Authorization") || "").startsWith("Bearer ");

export const installAuthRetry = (client = axios, getUser = () => auth.currentUser) => {
  // Requests that fail together share one forced refresh.
  let refreshing = null;
  const refreshToken = (user) => {
    if (!refreshing) {
      refreshing = user.getIdToken(true).finally(() => {
        refreshing = null;
      });
    }
    return refreshing;
  };

  return client.interceptors.response.use(undefined, async (error) => {
    const config = error.config;
    const user = getUser();
    if (
      error.response?.status !== 401 ||
      !config ||
      config._authRetried ||
      !user ||
      !hasBearerToken(config.headers)
    ) {
      throw error;
    }

    let token;
    try {
      token = await refreshToken(user);
    } catch {
      throw error; // Couldn't refresh (offline, signed out): surface the original 401
    }

    config._authRetried = true;
    config.headers = setHeader(config.headers, "Authorization", `Bearer ${token}`);
    return client(config);
  });
};
