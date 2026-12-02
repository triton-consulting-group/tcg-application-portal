jest.mock("../services/portalSettings");
const mockVerifyIdToken = jest.fn();
jest.mock("../config/firebaseAdmin", () => ({ getFirebaseAuth: () => ({ verifyIdToken: mockVerifyIdToken }) }));
jest.mock("../services/applicantCleanup", () => ({ deleteApplicant: jest.fn() }));
jest.mock("../models/Admin", () => ({ findOne: jest.fn() }));
const express = require("express");
const Admin = require("../models/Admin");
const { deleteApplicant } = require("../services/applicantCleanup");
const id = "64b000000000000000000001";
let server, base;
beforeAll(done => {
  const app = express(); app.use(express.json()); app.use("/applications", require("../routes/applications"));
  server = app.listen(0, "127.0.0.1", () => { base = `http://127.0.0.1:${server.address().port}/applications`; done(); });
});
afterAll(done => { server.close(done); });
beforeEach(() => {
  jest.clearAllMocks();
  mockVerifyIdToken.mockResolvedValue({ email: "board@ucsd.edu", email_verified: true, uid: "board" });
  Admin.findOne.mockResolvedValue({ email: "board@ucsd.edu", role: "super_admin", isActive: true });
  deleteApplicant.mockResolvedValue({ deleted: true, fileCleanupPending: true });
});
const send = (body = { confirmation: id }, token = true, target = id) => fetch(`${base}/${target}?cycle=2027-winter`, {
  method: "DELETE", headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer test" } : {}) }, body: JSON.stringify(body)
});
test("unsigned requests cannot delete", async () => {
  expect((await send(undefined, false)).status).toBe(401); expect(deleteApplicant).not.toHaveBeenCalled();
});
test("a regular admin cannot delete even with the legacy delete flag", async () => {
  Admin.findOne.mockResolvedValue({ role: "admin", permissions: { canDeleteApplications: true } });
  expect((await send()).status).toBe(403); expect(deleteApplicant).not.toHaveBeenCalled();
});
test("a mismatched confirmation cannot delete the wrong application", async () => {
  expect((await send({ confirmation: "another-id" })).status).toBe(400); expect(deleteApplicant).not.toHaveBeenCalled();
});
test("deletion uses the selected cycle and verified actor", async () => {
  expect((await send({ confirmation: id, actor: "forged" })).status).toBe(200);
  expect(deleteApplicant).toHaveBeenCalledWith(id, "2027-winter", "board@ucsd.edu");
});
test("finalized-round protection is returned to the operator", async () => {
  deleteApplicant.mockRejectedValueOnce(Object.assign(new Error("Round is finalized"), { status: 409 }));
  expect((await send()).status).toBe(409);
});
test("invalid identifiers never reach the cleanup service", async () => {
  expect((await send({}, true, "invalid")).status).toBe(400); expect(deleteApplicant).not.toHaveBeenCalled();
});
