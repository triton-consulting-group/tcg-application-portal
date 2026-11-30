import { installAuthRetry } from "./authRetry";

// CRA's Jest can't load axios's ES module build; the tests pass their own client
jest.mock("axios", () => ({ __esModule: true, default: {} }));
jest.mock("../Pages/Home/firebaseConfig", () => ({ auth: { currentUser: null } }));

// A stand-in axios client that records the installed error handler
const makeClient = () => {
  const client = jest.fn(async (config) => ({ status: 200, config }));
  client.interceptors = { response: { use: jest.fn((_ok, onError) => { client.onError = onError; }) } };
  return client;
};

const authError = (status, headers = { Authorization: "Bearer stale" }, extra = {}) =>
  ({ response: { status }, config: { url: "/x", headers, ...extra } });

const makeUser = () => ({ getIdToken: jest.fn(async () => "fresh") });

describe("installAuthRetry", () => {
  it("retries a 401 once with a force-refreshed token", async () => {
    const client = makeClient();
    const user = makeUser();
    installAuthRetry(client, () => user);

    const result = await client.onError(authError(401));

    expect(user.getIdToken).toHaveBeenCalledWith(true);
    expect(client).toHaveBeenCalledTimes(1);
    expect(result.config.headers.Authorization).toBe("Bearer fresh");
    expect(result.config._authRetried).toBe(true);
  });

  it("sets the header through AxiosHeaders-style objects", async () => {
    const client = makeClient();
    installAuthRetry(client, makeUser);
    const store = { Authorization: "Bearer stale" };
    const headers = { get: (k) => store[k], set: (k, v) => { store[k] = v; } };

    await client.onError(authError(401, headers));

    expect(store.Authorization).toBe("Bearer fresh");
  });

  it("does not retry a request that was already retried", async () => {
    const client = makeClient();
    installAuthRetry(client, makeUser);
    const error = authError(401, undefined, { _authRetried: true });

    await expect(client.onError(error)).rejects.toBe(error);
    expect(client).not.toHaveBeenCalled();
  });

  it.each([
    ["a non-401 error", authError(403)],
    ["a request without a bearer token", authError(401, {})],
    ["a network error", { config: { headers: { Authorization: "Bearer stale" } } }],
  ])("passes through %s", async (_label, error) => {
    const client = makeClient();
    installAuthRetry(client, makeUser);

    await expect(client.onError(error)).rejects.toBe(error);
    expect(client).not.toHaveBeenCalled();
  });

  it("passes through when no one is signed in", async () => {
    const client = makeClient();
    installAuthRetry(client, () => null);
    const error = authError(401);

    await expect(client.onError(error)).rejects.toBe(error);
  });

  it("surfaces the original error when the refresh fails", async () => {
    const client = makeClient();
    const user = { getIdToken: jest.fn(async () => { throw new Error("offline"); }) };
    installAuthRetry(client, () => user);
    const error = authError(401);

    await expect(client.onError(error)).rejects.toBe(error);
    expect(client).not.toHaveBeenCalled();
  });

  it("shares one refresh between concurrent 401s", async () => {
    const client = makeClient();
    const user = makeUser();
    installAuthRetry(client, () => user);

    await Promise.all([client.onError(authError(401)), client.onError(authError(401))]);

    expect(user.getIdToken).toHaveBeenCalledTimes(1);
    expect(client).toHaveBeenCalledTimes(2);
  });
});
