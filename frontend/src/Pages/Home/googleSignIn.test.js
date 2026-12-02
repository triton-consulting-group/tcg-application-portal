import { getRedirectResult, signInWithPopup, signInWithRedirect } from "firebase/auth";
import axios from "axios";
import { startGoogleSignIn, finishGoogleRedirect } from "./googleSignIn";

jest.mock("firebase/auth", () => ({
  getRedirectResult: jest.fn(), signInWithPopup: jest.fn(), signInWithRedirect: jest.fn(),
}));
jest.mock("./firebaseConfig", () => ({ auth: {}, provider: {} }));
jest.mock("axios", () => ({ post: jest.fn() }));

const user = { email: "applicant+test@example.org", getIdToken: jest.fn() };
beforeEach(() => {
  sessionStorage.clear();
  user.getIdToken.mockResolvedValue("fresh");
});

test.each([
  ["home", "/"], ["apply", "/application?email=applicant%2Btest%40example.org"],
  ["view", "/application/view?email=applicant%2Btest%40example.org"],
])("a blocked popup preserves the %s destination across the redirect", async (intent, path) => {
  signInWithPopup.mockRejectedValueOnce({ code: "auth/popup-blocked" });
  signInWithRedirect.mockResolvedValueOnce(undefined);
  await expect(startGoogleSignIn(intent)).resolves.toBeNull();
  getRedirectResult.mockResolvedValueOnce({ user });
  const first = finishGoogleRedirect();
  expect(finishGoogleRedirect()).toBe(first);
  await expect(first).resolves.toBe(path);
  expect(getRedirectResult).toHaveBeenCalledTimes(1);
  expect(finishGoogleRedirect()).toBeNull();
});

test("popup success needs no redirect or stored intent", async () => {
  signInWithPopup.mockResolvedValueOnce({ user });
  await expect(startGoogleSignIn("home")).resolves.toBe("/");
  expect(signInWithRedirect).not.toHaveBeenCalled();
  expect(finishGoogleRedirect()).toBeNull();
});

test("a cancelled popup never starts another sign-in", async () => {
  const cancellation = { code: "auth/popup-closed-by-user" };
  signInWithPopup.mockRejectedValueOnce(cancellation);
  await expect(startGoogleSignIn("apply")).rejects.toBe(cancellation);
  expect(signInWithRedirect).not.toHaveBeenCalled();
});

test("a blocked popup connection falls back, and failed redirects clear the intent", async () => {
  signInWithPopup.mockRejectedValueOnce({ code: "auth/network-request-failed" });
  signInWithRedirect.mockRejectedValueOnce(new Error("Unable to reach provider"));
  await expect(startGoogleSignIn("apply")).rejects.toThrow("Unable to reach provider");
  expect(finishGoogleRedirect()).toBeNull();
});

test.each([true, false])("admin redirect checks the verified server role (allowed: %s)", async allowed => {
  signInWithPopup.mockRejectedValueOnce({ code: "auth/popup-blocked" });
  await startGoogleSignIn("admin");
  getRedirectResult.mockResolvedValueOnce({ user });
  axios.post.mockResolvedValueOnce({ data: { isAdmin: allowed } });
  const result = finishGoogleRedirect();
  if (allowed) await expect(result).resolves.toBe("/associate");
  else await expect(result).rejects.toThrow("Access denied");
  expect(axios.post).toHaveBeenCalledWith(expect.stringMatching(/\/api\/admin\/check$/),
    { email: user.email }, expect.objectContaining({ headers: { Authorization: "Bearer fresh" } }));
});
