jest.mock("../services/portalSettings");
const mockVerifyIdToken = jest.fn();
jest.mock("../config/firebaseAdmin", () => ({ getFirebaseAuth: () => ({ verifyIdToken: mockVerifyIdToken }) }));
jest.mock("../services/interviewSchedule", () => ({ applicantSchedule: jest.fn() }));
const express = require("express");
const { applicantSchedule } = require("../services/interviewSchedule");
const applications = require("../routes/applications");
const { getActiveCycle } = require("../config/cycleConfig");
let server;
let base;
beforeAll(done => {
  const app = express();
  app.use("/api/applications", applications);
  server = app.listen(0, () => { base = "http://127.0.0.1:" + server.address().port + "/api/applications/email/"; done(); });
});
afterAll(done => { server.close(done); });
afterEach(() => jest.clearAllMocks());

test("applicant schedule uses the verified owner and active recruitment cycle", async () => {
  mockVerifyIdToken.mockResolvedValue({ email: "Passer@example.test", email_verified: true });
  applicantSchedule.mockResolvedValue([{ kind: "final-interview", when: "2030-05-15 at 09:15 Pacific", room: "Blue", location: "Hall" }]);
  const response = await fetch(base + "passer%40example.test/schedule?cycle=other", { headers: { Authorization: "Bearer synthetic" } });
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(applicantSchedule).toHaveBeenCalledWith(getActiveCycle(), "Passer@example.test");
  expect((await response.json()).schedules).toHaveLength(1);
});

test("a schedule for a different applicant is never retrieved", async () => {
  mockVerifyIdToken.mockResolvedValue({ email: "person@example.test", email_verified: true });
  const response = await fetch(base + "other%40example.test/schedule", { headers: { Authorization: "Bearer synthetic" } });
  expect(response.status).toBe(403);
  expect(applicantSchedule).not.toHaveBeenCalled();
});
