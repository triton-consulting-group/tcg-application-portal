jest.mock("../services/portalSettings");
const express = require("express");
const mongoose = require("mongoose");
const Admin = require("../models/Admin");
const Round = require("../models/RecruitmentRound");
const service = require("../services/roomBoard");
const mockVerifyIdToken = jest.fn();
jest.mock("../config/firebaseAdmin", () => ({ getFirebaseAuth: () => ({ verifyIdToken: mockVerifyIdToken }) }));
const router = require("../routes/roundRooms");
const id = String(new mongoose.Types.ObjectId());
let server;
let url;
beforeAll(done => {
  const app = express();
  app.use("/api/rounds", router);
  server = app.listen(0, () => { url = "http://127.0.0.1:" + server.address().port + "/api/rounds/" + id; done(); });
});
afterAll(done => { server.close(done); });
afterEach(() => jest.restoreAllMocks());
async function request(role, method, path) {
  mockVerifyIdToken.mockResolvedValue({ email: "test@example.test", email_verified: true });
  jest.spyOn(Admin, "findOne").mockResolvedValue(role && { role, email: "test@example.test" });
  jest.spyOn(Round, "findById").mockResolvedValue({ _id: id, status: "draft" });
  return fetch(url + path, { method, headers: { Authorization: "Bearer test" } });
}
test("only admins can read the board and details", async () => {
  jest.spyOn(service, "board").mockResolvedValue({ rooms: [] });
  jest.spyOn(service, "groupDetail").mockResolvedValue({ name: "Tech-A-1", graded: 0 });
  expect((await request(null, "GET", "/rooms")).status).toBe(403);
  expect((await request(null, "GET", "/groups/" + id)).status).toBe(403);
  expect(await (await request("admin", "GET", "/rooms")).json()).toMatchObject({ rooms: [] });
  expect(await (await request("admin", "GET", "/groups/" + id)).json()).toMatchObject({ graded: 0 });
});
test.each([["POST", "/rooms"], ["PATCH", "/rooms/" + id], ["DELETE", "/rooms/" + id],
  ["PUT", "/rooms/" + id + "/casers"], ["PUT", "/groups/" + id + "/room"], ["PATCH", "/groups/" + id],
  ["POST", "/auto-placement"]])("ordinary admin cannot write via %s %s", async (method, path) => {
  expect((await request("admin", method, path)).status).toBe(403);
});
test("super admin reaches the write handler using the verified account", async () => {
  const fakeSession = { withTransaction: async work => work(), endSession: async () => {} };
  jest.spyOn(mongoose, "startSession").mockResolvedValue(fakeSession);
  jest.spyOn(Round, "findOneAndUpdate").mockResolvedValue({ _id: id, status: "draft" });
  const saveRoom = jest.spyOn(service, "saveRoom").mockResolvedValue({ location: "Hall" });
  expect((await request("super_admin", "POST", "/rooms")).status).toBe(201);
  expect(saveRoom.mock.calls[0][2]).toBe("test@example.test");
});
test("a failed round lookup returns a JSON error instead of an HTML page", async () => {
  jest.spyOn(console, "error").mockImplementation(() => {});
  mockVerifyIdToken.mockResolvedValue({ email: "test@example.test", email_verified: true });
  jest.spyOn(Admin, "findOne").mockResolvedValue({ role: "admin", email: "test@example.test" });
  jest.spyOn(Round, "findById").mockRejectedValue(new Error("connection reset"));
  const response = await fetch(url + "/rooms", { headers: { Authorization: "Bearer test" } });
  expect(response.status).toBe(500);
  expect(await response.json()).toEqual({ error: "Unable to load or update the room schedule." });
});
