// The portal emits this challenge only when Firebase rejects the old token before the
// route handler runs. An ordinary 401, timeout or network failure must not replay a write.
const EXPIRED_CHALLENGE = 'Bearer error="invalid_token", error_description="expired"';

function bearerUserId(authorization) {
  if (!authorization?.startsWith("Bearer ")) return null;
  try {
    // Identity continuity only. The backend verifies the token on both requests.
    const payload = authorization.slice(7).split(".")[1];
    const decoded = atob(payload.replace(/-/g, "+").replace(/_/g, "/"));
    return JSON.parse(decoded).sub;
  } catch {
    return null;
  }
}

export function installTokenRetry(client, auth, apiBase) {
  const api = new URL(apiBase, window.location.origin);
  const apiPrefix = api.pathname.replace(/\/$/, "") + "/api/";
  const refreshing = new WeakMap();

  return client.interceptors.response.use(undefined, async error => {
    const { config, response } = error;
    if (!config || config._retriedExpiredToken || response?.status !== 401 ||
        response.headers?.["www-authenticate"] !== EXPIRED_CHALLENGE) throw error;

    const url = new URL(client.getUri(config), window.location.origin);
    const user = auth.currentUser;
    const authorization = config.headers?.get?.("Authorization") ?? config.headers?.Authorization;
    if (url.origin !== api.origin || !url.pathname.startsWith(apiPrefix) ||
        !user || bearerUserId(authorization) !== user.uid) throw error;

    if (!refreshing.has(user)) {
      refreshing.set(user, user.getIdToken(true).finally(() => refreshing.delete(user)));
    }
    const token = await refreshing.get(user);
    if (auth.currentUser !== user) throw error;

    return client.request({
      ...config,
      _retriedExpiredToken: true,
      headers: { ...config.headers, Authorization: `Bearer ${token}` },
    });
  });
}
