jest.mock("../services/portalSettings");
const express = require("express");
const mongoose = require("mongoose");
const Admin = require("../models/Admin");
const Round = require("../models/RecruitmentRound");
const Room = require("../models/Room");
const Group = require("../models/Group");
const Evaluation = require("../models/Evaluation");
const Application = require("../models/Application");
const mockVerifyIdToken = jest.fn();
jest.mock("../config/firebaseAdmin", () => ({ getFirebaseAuth: () => ({ verifyIdToken: mockVerifyIdToken }) }));
jest.mock("../services/auditLog");
const { recordAudit } = require("../services/auditLog");
const router = require("../routes/roundExports");

const oid = () => String(new mongoose.Types.ObjectId());
const roundId = oid();
const roomId = oid();
const groupId = oid();
const gradedId = oid();
const ungradedId = oid();
const round = { _id: roundId, cycle: "test-cycle", kind: "case-night", name: "Case Night", status: "finalized" };
const room = { _id: roomId, location: "Center Hall 101", name: "Center Hall 101", timeSlot: "A", capacity: 2,
  casers: ["caser@example.test"], notes: "Bring markers" };
const group = { _id: groupId, groupId: "Tech-A-1", candidateType: "Tech", timeSlot: "A", timeSlotDisplay: "6:00 PM – 7:00 PM",
  groupNumber: 1, roomId, notes: "Strong group", members: [
    { applicationId: gradedId, applicantName: "Graded Person", applicantEmail: "graded@example.test", status: "Assigned",
      assignedBy: "board@example.test", assignedAt: "2026-11-20T18:00:00.000Z" },
    { applicationId: ungradedId, applicantName: "Ungraded Person", applicantEmail: "ungraded@example.test", status: "Assigned",
      assignedBy: "board@example.test", assignedAt: "2026-11-20T18:00:00.000Z" }
  ] };
const evaluation = { applicationId: gradedId, evaluator: "grader@example.test", result: "Pass", notes: "Clear structure",
  locked: true, updatedAt: "2026-11-21T03:00:00.000Z" };
const applications = [
  { _id: gradedId, fullName: "Graded Person", email: "graded@example.test", status: "Final Interview - Yes",
    statusHistory: [{ status: "Final Interview - Yes", roundId, decision: "Pass", changedBy: "board@example.test" }] },
  { _id: ungradedId, fullName: "Ungraded Person", email: "ungraded@example.test", status: "Case Night - Yes", statusHistory: [] }
];

let server;
let base;
beforeAll(done => {
  const app = express();
  app.use("/api/rounds", router);
  server = app.listen(0, () => { base = "http://127.0.0.1:" + server.address().port + "/api/rounds/"; done(); });
});
afterAll(done => { server.close(done); });
afterEach(() => jest.restoreAllMocks());

// A stand-in for a Mongoose query: .sort() and .select() chain, .lean() resolves
const query = (value) => ({ sort() { return this; }, select() { return this; }, lean: () => Promise.resolve(value) });

function stubRound({ rooms = [room], groups = [group], evaluations = [evaluation], apps = applications, found = round } = {}) {
  jest.spyOn(Round, "findById").mockResolvedValue(found);
  jest.spyOn(Room, "find").mockReturnValue(query(rooms));
  jest.spyOn(Group, "find").mockReturnValue(query(groups));
  jest.spyOn(Evaluation, "find").mockReturnValue(query(evaluations));
  jest.spyOn(Application, "find").mockReturnValue(query(apps));
}

async function request(role, path, { signedIn = true } = {}) {
  if (signedIn) mockVerifyIdToken.mockResolvedValue({ email: "test@example.test", email_verified: true });
  else mockVerifyIdToken.mockRejectedValue(new Error("no token"));
  jest.spyOn(Admin, "findOne").mockResolvedValue(role && { role, email: "test@example.test" });
  return fetch(base + path, { headers: { Authorization: "Bearer test" } });
}

// Every cell is quoted by csvCell, so a row splits cleanly on the "," between cells
const parse = (text) => text.split("\n").map((line) => line.slice(1, -1).split('","').map((cell) => cell.replace(/""/g, '"')));

beforeEach(() => recordAudit.mockClear());

const exportsList = ["rooms", "groups", "schedule", "results"];

test.each(exportsList)("%s export rejects anyone who isn't signed in or isn't an admin", async (name) => {
  stubRound();
  expect((await request(null, roundId + "/exports/" + name, { signedIn: false })).status).toBe(401);
  expect((await request(null, roundId + "/exports/" + name)).status).toBe(403);
  expect(recordAudit).not.toHaveBeenCalled();
});

test.each(["rooms", "groups", "schedule"])("a regular admin can export %s", async (name) => {
  stubRound();
  const res = await request("admin", roundId + "/exports/" + name);
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toMatch(/text\/csv/);
  expect(res.headers.get("content-disposition")).toBe(`attachment; filename="${name}-test-cycle-case-night.csv"`);
});

test("results are super-admin only", async () => {
  stubRound();
  expect((await request("admin", roundId + "/exports/results")).status).toBe(403);
  expect((await request("super_admin", roundId + "/exports/results")).status).toBe(200);
});

test("an unknown or malformed round is 404", async () => {
  stubRound({ found: null });
  expect((await request("admin", oid() + "/exports/rooms")).status).toBe(404);
  expect((await request("admin", "not-an-id/exports/rooms")).status).toBe(404);
});

test("a round with nothing to export is 404 and isn't audited", async () => {
  stubRound({ rooms: [], groups: [], evaluations: [], apps: [] });
  const res = await request("super_admin", roundId + "/exports/rooms");
  expect(res.status).toBe(404);
  expect(await res.json()).toEqual({ error: "Nothing to export yet." });
  expect(recordAudit).not.toHaveBeenCalled();
});

test("rooms CSV lists each room with its placed groups and casers, and is audited", async () => {
  stubRound();
  const rows = parse(await (await request("admin", roundId + "/exports/rooms")).text());
  expect(rows).toEqual([
    ["Time Slot", "Location", "Capacity (groups)", "Groups Placed", "Casers", "Notes"],
    ["6:00 PM – 7:00 PM", "Center Hall 101", "2", "1", "caser@example.test", "Bring markers"]
  ]);
  expect(recordAudit).toHaveBeenCalledWith({ action: "groups.exported", actor: "test@example.test",
    target: "test-cycle/case-night/rooms", cycle: "test-cycle", roundId, count: 1 });
});

test("groups CSV has one row per member with their room", async () => {
  stubRound();
  const rows = parse(await (await request("admin", roundId + "/exports/groups")).text());
  expect(rows[0]).toEqual(["Group", "Track", "Time Slot", "Room", "Applicant Name", "Email", "Member Status",
    "Assigned By", "Assigned At", "Group Notes"]);
  expect(rows.slice(1).map((row) => row[4])).toEqual(["Graded Person", "Ungraded Person"]);
  expect(rows[1].slice(0, 4)).toEqual(["Tech-A-1", "Tech", "6:00 PM – 7:00 PM", "Center Hall 101"]);
});

test("schedule CSV has one row per group and marks unplaced groups", async () => {
  const unplaced = { ...group, _id: oid(), groupId: "Tech-B-1", timeSlot: "B", timeSlotDisplay: "7:00 PM – 8:00 PM", roomId: null,
    groupNumber: 2, members: [] };
  stubRound({ groups: [group, unplaced] });
  const rows = parse(await (await request("admin", roundId + "/exports/schedule")).text());
  expect(rows).toEqual([
    ["Time Slot", "Location", "Group", "Track", "Members", "Casers"],
    ["6:00 PM – 7:00 PM", "Center Hall 101", "Tech-A-1", "Tech", "Graded Person; Ungraded Person", "caser@example.test"],
    ["7:00 PM – 8:00 PM", "Unplaced", "Tech-B-1", "Tech", "", ""]
  ]);
});

test("results CSV shows each grade, the board's decision, and applicants without grades", async () => {
  stubRound();
  const rows = parse(await (await request("super_admin", roundId + "/exports/results")).text());
  expect(rows).toEqual([
    ["Applicant Name", "Email", "Track", "Group", "Room", "Grader", "Result", "Grader Notes", "Graded At", "Locked",
      "Board Decision", "Current Status"],
    ["Graded Person", "graded@example.test", "Tech", "Tech-A-1", "Center Hall 101", "grader@example.test", "Pass",
      "Clear structure", "2026-11-21T03:00:00.000Z", "Yes", "Pass", "Final Interview - Yes"],
    ["Ungraded Person", "ungraded@example.test", "Tech", "Tech-A-1", "Center Hall 101", "", "", "", "", "", "", "Case Night - Yes"]
  ]);
  expect(recordAudit).toHaveBeenCalledWith(expect.objectContaining({ action: "applications.exported",
    target: "test-cycle/case-night/results", count: 2 }));
});

test("text that looks like a spreadsheet formula is neutralized", async () => {
  stubRound({ rooms: [{ ...room, location: "=HYPERLINK(\"http://x\")", notes: "+1 extra" }] });
  const rows = parse(await (await request("admin", roundId + "/exports/rooms")).text());
  expect(rows[1][1]).toBe("'=HYPERLINK(\"http://x\")");
  expect(rows[1][5]).toBe("'+1 extra");
});

test.each(exportsList)("%s export is 403 for an admin without application viewing permission", async (name) => {
  stubRound();
  mockVerifyIdToken.mockResolvedValue({ email: "test@example.test", email_verified: true });
  jest.spyOn(Admin, "findOne").mockResolvedValue({ role: "admin", email: "test@example.test", permissions: { canViewApplications: false, canGrade: true } });
  const res = await fetch(base + roundId + "/exports/" + name, { headers: { Authorization: "Bearer test" } });
  expect(res.status).toBe(403);
  expect(recordAudit).not.toHaveBeenCalled();
});

test.each(["rooms", "groups", "schedule", "results"])("super admin can export %s even with viewing flag off", async (name) => {
  stubRound();
  mockVerifyIdToken.mockResolvedValue({ email: "test@example.test", email_verified: true });
  jest.spyOn(Admin, "findOne").mockResolvedValue({ role: "super_admin", email: "test@example.test", permissions: { canViewApplications: false } });
  expect((await fetch(base + roundId + "/exports/" + name, { headers: { Authorization: "Bearer test" } })).status).toBe(200);
});
