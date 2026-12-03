jest.mock("../services/auditLog");
jest.mock("../services/caseGroupStore", () => ({ listAssignments: jest.fn(), replaceAssignments: jest.fn(), getExistingStatus: jest.fn(), editAssignment: jest.fn() }));
const { listAssignments } = require("../services/caseGroupStore");
jest.mock("../services/portalSettings", () => ({
  loadSettings: (req, res, next) => {
    req.portalSettings = { window: require("../config/deadlineConfig"), caseNight: require("../config/caseNightConfig") };
    next();
  }
}));
const mockVerifyIdToken = jest.fn();
jest.mock("../config/firebaseAdmin", () => ({
  getFirebaseAuth: () => ({ verifyIdToken: mockVerifyIdToken })
}));
jest.mock("../models/Admin", () => ({ findOne: jest.fn() }));
jest.mock("../models/CaseGroupAssignment", () => ({
  find: jest.fn(), aggregate: jest.fn(), distinct: jest.fn()
}));
jest.mock("../models/Application", () => ({ find: jest.fn() }));

const express = require("express");
const Admin = require("../models/Admin");
const CaseGroupAssignment = require("../models/CaseGroupAssignment");
const Application = require("../models/Application");
const caseGroups = require("../routes/caseGroups");

let server;
let base;

beforeAll((done) => {
  const app = express();
  app.use("/api/case-groups", caseGroups);
  server = app.listen(0, () => {
    base = `http://127.0.0.1:${server.address().port}/api/case-groups`;
    done();
  });
});

afterAll((done) => {
  server.close(done);
});

beforeEach(() => {
  jest.clearAllMocks();
  mockVerifyIdToken.mockRejectedValue(new Error("invalid token"));
});

const paths = ["/assignments", "/summary", "/export", "/unassigned", "/groups/Tech/slot1/1"];
const bearer = { headers: { Authorization: "Bearer t" } };

const expectNoDbAccess = () => {
  expect(CaseGroupAssignment.find).not.toHaveBeenCalled();
  expect(CaseGroupAssignment.aggregate).not.toHaveBeenCalled();
  expect(CaseGroupAssignment.distinct).not.toHaveBeenCalled();
  expect(Application.find).not.toHaveBeenCalled();
  expect(listAssignments).not.toHaveBeenCalled();
};

test.each(paths)("GET %s without credentials is 401 and never queries the DB", async (path) => {
  const res = await fetch(base + path);
  expect(res.status).toBe(401);
  expectNoDbAccess();
});

test.each(paths)("GET %s with an invalid bearer token is 401", async (path) => {
  const res = await fetch(base + path, bearer);
  expect(res.status).toBe(401);
  expectNoDbAccess();
});

test.each(paths)("GET %s as a signed-in non-admin is 403", async (path) => {
  mockVerifyIdToken.mockResolvedValue({ email: "applicant@ucsd.edu", email_verified: true });
  Admin.findOne.mockResolvedValue(null);
  const res = await fetch(base + path, bearer);
  expect(res.status).toBe(403);
  expectNoDbAccess();
});

test("GET /summary as an active admin reaches the handler", async () => {
  mockVerifyIdToken.mockResolvedValue({ email: "member@ucsd.edu", email_verified: true });
  Admin.findOne.mockResolvedValue({ email: "member@ucsd.edu", role: "admin" });
  listAssignments.mockResolvedValue([{ candidateType: "Tech", timeSlot: "A", groupNumber: 1 }]);
  const res = await fetch(base + "/summary", bearer);
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual([{ _id: { candidateType: "Tech", timeSlot: "A" }, count: 1, groups: [1] }]);
});

test("group exports are released after the verified admin's audit entry is saved", async () => {
  const { recordAudit } = require("../services/auditLog");
  mockVerifyIdToken.mockResolvedValue({ email: "member@example.test", email_verified: true });
  Admin.findOne.mockResolvedValue({ email: "member@example.test", role: "admin" });
  listAssignments.mockResolvedValue([{ _id: "assignment-id", applicantName: "Synthetic", status: "Assigned" }]);
  const res = await fetch(base + "/export?cycle=2027-winter", bearer);
  expect(res.status).toBe(200);
  expect(recordAudit).toHaveBeenCalledWith({ action: "groups.exported", actor: "member@example.test",
    target: "2027-winter", cycle: "2027-winter", count: 1, resourceIds: ["assignment-id"] });
});

describe("admins without application viewing permission", () => {
  const asAdmin = (role, permissions) => {
    mockVerifyIdToken.mockResolvedValue({ email: "member@example.test", email_verified: true });
    Admin.findOne.mockResolvedValue({ email: "member@example.test", role, permissions });
    listAssignments.mockResolvedValue([{ _id: "a1", candidateType: "Tech", timeSlot: "A", groupNumber: 1, applicantName: "Synthetic" }]);
    Application.find.mockReturnValue({ select: () => Promise.resolve([]) });
  };
  const guarded = ["/assignments", "/summary", "/unassigned", "/groups/Tech/A/1", "/export"];

  test.each(guarded)("GET %s is 403 and reads nothing", async (path) => {
    asAdmin("admin", { canViewApplications: false, canGrade: true });
    const res = await fetch(base + path, bearer);
    expect(res.status).toBe(403);
    expect(listAssignments).not.toHaveBeenCalled();
    expect(Application.find).not.toHaveBeenCalled();
  });

  test.each(guarded)("GET %s is 200 for a super admin", async (path) => {
    asAdmin("super_admin", { canViewApplications: false });
    expect((await fetch(base + path, bearer)).status).toBe(200);
  });

  test("an admin with viewing permission can read and export", async () => {
    asAdmin("admin", { canViewApplications: true });
    expect((await fetch(base + "/assignments", bearer)).status).toBe(200);
    expect((await fetch(base + "/export", bearer)).status).toBe(200);
  });
});
