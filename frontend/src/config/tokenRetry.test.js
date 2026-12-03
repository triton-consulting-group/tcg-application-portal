import { installTokenRetry } from "./tokenRetry";

const api = "https://portal-api.example";
const challenge = 'Bearer error="invalid_token", error_description="expired"';

function setup() {
  const client = {
    request: jest.fn().mockResolvedValue({ status: 201 }),
    getUri: config => config.url,
    interceptors: { response: { use: jest.fn() } },
  };
  const user = { uid: "one", getIdToken: jest.fn().mockResolvedValue("fresh-token") };
  const auth = { currentUser: user };
  installTokenRetry(client, auth, api);
  const retry = client.interceptors.response.use.mock.calls[0][1];
  const config = {
    url: api + "/api/applications",
    method: "post",
    headers: { Authorization: "Bearer test." + btoa(JSON.stringify({ sub: "one" })) + ".test" },
    data: new FormData(),
  };
  const error = { config, response: { status: 401, headers: { "www-authenticate": challenge } } };
  return { client, user, auth, retry, config, error };
}

test("a server-confirmed expiry forces a refresh, retains the upload and retries once", async () => {
  const { client, user, retry, config, error } = setup();
  await expect(retry(error)).resolves.toEqual({ status: 201 });
  expect(user.getIdToken).toHaveBeenCalledWith(true);
  const [replayed] = client.request.mock.calls[0];
  expect(replayed.data).toBe(config.data);
  expect(replayed.headers.Authorization).toBe("Bearer fresh-token");
  const secondError = { ...error, config: replayed };
  await expect(retry(secondError)).rejects.toBe(secondError);
  expect(user.getIdToken).toHaveBeenCalledTimes(1);
});

test.each([
  ["a network timeout", e => { delete e.response; }],
  ["a generic 401", e => { e.response.headers = {}; }],
  ["a permissions response", e => { e.response.status = 403; }],
  ["an unrelated origin", e => { e.config.url = "https://other.example/api/auth"; }],
  ["a different path on the API host", e => { e.config.url = api + "/other"; }],
  ["a different signed-in user", (e, auth) => { auth.currentUser = { uid: "other" }; }],
])("%s never retries the operation", async (_, adjust) => {
  const { client, auth, user, retry, error } = setup();
  adjust(error, auth);
  await expect(retry(error)).rejects.toBe(error);
  expect(user.getIdToken).not.toHaveBeenCalled();
  expect(client.request).not.toHaveBeenCalled();
});

test("concurrent expired requests share a refresh, and signing out cancels both replays", async () => {
  const { client, user, auth, retry, error } = setup();
  let finish;
  user.getIdToken.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const attempts = Promise.allSettled([retry(error), retry(error)]);
  expect(user.getIdToken).toHaveBeenCalledTimes(1);
  auth.currentUser = null;
  finish("new");
  expect((await attempts).map(r => r.status)).toEqual(["rejected", "rejected"]);
  expect(client.request).not.toHaveBeenCalled();
});
