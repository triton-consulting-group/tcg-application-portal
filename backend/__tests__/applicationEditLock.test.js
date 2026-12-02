jest.mock("../services/portalSettings");
const mockVerifyIdToken = jest.fn();
jest.mock("../config/firebaseAdmin", () => ({
  getFirebaseAuth: () => ({ verifyIdToken: mockVerifyIdToken })
}));
jest.mock("../models/Admin", () => ({ findOne: jest.fn() }));
jest.mock("../models/Application", () => ({ findOne: jest.fn(), findOneAndUpdate: jest.fn() }));
jest.mock("../config/s3Config", () => ({
  s3: {}, S3_CONFIG: { uploadSettings: { maxFileSize: 1024, allowedMimeTypes: [] } }, getFileTypeAndPath: jest.fn(), getFileUrl: jest.fn(),
  getSignedUrl: jest.fn(), isS3Configured: () => false
}));
// Window check off, so these tests reach the lock no matter today's date; deadline tests set it per case
const mockWindow = { isActive: false };
jest.mock("../config/deadlineConfig", () => mockWindow);

const express = require("express");
const Application = require("../models/Application");
const applications = require("../routes/applications");
const { EDITABLE_STATUS, EDITABLE_STATUS_FILTER, isApplicationLocked } = require("../utils/applicationStatus");

let server;
let base;

beforeAll((done) => {
  const app = express();
  app.use(express.json());
  app.use("/api/applications", applications);
  server = app.listen(0, () => {
    base = `http://127.0.0.1:${server.address().port}/api/applications`;
    done();
  });
});

afterAll((done) => {
  server.close(done);
});

const EMAIL = "applicant@ucsd.edu";
const path = `/email/${EMAIL}`;

const edit = (body = { fullName: "New Name" }) =>
  fetch(base + path, {
    method: "PUT",
    headers: { "Content-Type": "application/json", Authorization: "Bearer t" },
    body: JSON.stringify(body)
  });

const storedWithStatus = (status) =>
  Application.findOne.mockResolvedValue(status ? { email: EMAIL, status } : null);

beforeEach(() => {
  jest.clearAllMocks();
  delete mockWindow.applicationDeadline;
  mockWindow.isActive = false;
  mockVerifyIdToken.mockResolvedValue({ email: EMAIL, email_verified: true });
  Application.findOneAndUpdate.mockImplementation(async (filter, update) => ({ email: EMAIL, status: "Under Review", ...update }));
});

test.each(["Case Night - No", "Case Night - Yes", "Final Interview - Yes", "Final Interview - Maybe", "Final Interview - No", "Accepted", "Rejected"])("editing an application with status %s is 403 and saves nothing", async (status) => {
  storedWithStatus(status);
  const res = await edit();
  expect(res.status).toBe(403);
  expect((await res.json()).error).toMatch(/decision/i);
  expect(Application.findOneAndUpdate).not.toHaveBeenCalled();
});

test("editing an Under Review application before the deadline saves and canEdit is true", async () => {
  mockWindow.applicationDeadline = new Date(Date.now() + 3600e3).toISOString();
  storedWithStatus("Under Review");
  const res = await edit();
  expect(res.status).toBe(200);
  const body = await res.json();
  expect(body.application.fullName).toBe("New Name");
  expect(body.application.canEdit).toBe(true);
});

test("editing with no deadline configured only checks status", async () => {
  storedWithStatus("Under Review");
  expect((await edit()).status).toBe(200);
});

test("editing after the deadline is rejected and saves nothing while the window is enforced", async () => {
  mockWindow.isActive = true;
  mockWindow.applicationDeadline = new Date(Date.now() - 3600e3).toISOString();
  storedWithStatus("Under Review");
  const res = await edit();
  expect(res.status).toBeGreaterThanOrEqual(400);
  expect(res.status).toBeLessThan(500);
  expect(Application.findOneAndUpdate).not.toHaveBeenCalled();
});

test("turning window enforcement off reopens edits after the deadline, like the window routes", async () => {
  mockWindow.isActive = false;
  mockWindow.applicationDeadline = new Date(Date.now() - 3600e3).toISOString();
  storedWithStatus("Under Review");
  expect((await edit()).status).toBe(200);
  storedWithStatus("Case Night - No");
  expect((await edit()).status).toBe(403);
});

test("a decided application before the deadline gets the decision message", async () => {
  mockWindow.applicationDeadline = new Date(Date.now() + 3600e3).toISOString();
  storedWithStatus("Case Night - No");
  const res = await edit();
  expect(res.status).toBe(403);
  expect((await res.json()).error).toMatch(/decision/i);
});

test("GET reports canEdit from status and deadline", async () => {
  const get = async () => (await fetch(base + path, { headers: { Authorization: "Bearer t" } })).json();
  mockWindow.applicationDeadline = new Date(Date.now() + 3600e3).toISOString();
  storedWithStatus("Under Review");
  expect((await get()).canEdit).toBe(true);
  storedWithStatus("Case Night - No");
  expect((await get()).canEdit).toBe(false);
  mockWindow.isActive = true;
  mockWindow.applicationDeadline = new Date(Date.now() - 3600e3).toISOString();
  storedWithStatus("Under Review");
  expect((await get()).canEdit).toBe(false);
  mockWindow.isActive = false;
  expect((await get()).canEdit).toBe(true);
});

test("the save only matches an Under Review application", async () => {
  storedWithStatus("Under Review");
  await edit();
  const [filter] = Application.findOneAndUpdate.mock.calls[0];
  const applicationKey = { cycle: "2026-fall", email: EMAIL };
  expect(Application.findOne).toHaveBeenCalledWith(applicationKey);
  expect(filter).toEqual({ ...applicationKey, status: EDITABLE_STATUS_FILTER });
});

test("a decision made between the check and the save is 403", async () => {
  storedWithStatus("Under Review");
  Application.findOneAndUpdate.mockResolvedValue(null); // locked while the request was in flight
  const res = await edit();
  expect(res.status).toBe(403);
  expect((await res.json()).error).toMatch(/decision/i);
});

test("a missing application is still 404", async () => {
  storedWithStatus(null);
  const res = await edit();
  expect(res.status).toBe(404);
  expect(Application.findOneAndUpdate).not.toHaveBeenCalled();
});

test("someone else's application is 403 before the lock check runs", async () => {
  mockVerifyIdToken.mockResolvedValue({ email: "other@ucsd.edu", email_verified: true });
  const res = await edit();
  expect(res.status).toBe(403);
  expect(Application.findOne).not.toHaveBeenCalled();
});

test("isApplicationLocked locks every status but Under Review, and anything past the deadline", () => {
  const deadline = new Date("2026-10-10T00:00:00Z");
  const before = new Date("2026-10-09T00:00:00Z");
  const after = new Date("2026-10-11T00:00:00Z");
  expect(isApplicationLocked("Under Review")).toBe(false);
  expect(isApplicationLocked("Under Review", { deadline, now: before })).toBe(false);
  expect(isApplicationLocked("Under Review", { deadline, now: after })).toBe(true);
  expect(isApplicationLocked("Under Review", { deadline: null, now: after })).toBe(false);
  for (const status of ["Case Night - No", "Case Night - Yes", "Final Interview - Yes", "Accepted", "Rejected"]) {
    expect(isApplicationLocked(status, { deadline, now: before })).toBe(true);
  }
  // A record stored before statuses existed counts as Under Review, like the schema default
  expect(isApplicationLocked(undefined, { deadline, now: before })).toBe(false);
  expect(isApplicationLocked(null, { deadline, now: after })).toBe(true);
  expect(EDITABLE_STATUS_FILTER).toEqual({ $in: [EDITABLE_STATUS, null] });
});
