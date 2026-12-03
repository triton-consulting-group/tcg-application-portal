jest.mock("../services/portalSettings");
const mockVerifyIdToken = jest.fn();
jest.mock("../config/firebaseAdmin", () => ({ getFirebaseAuth: () => ({ verifyIdToken: mockVerifyIdToken }) }));
jest.mock("../models/Admin", () => ({ findOne: jest.fn() }));
jest.mock("../models/Application", () => ({ find: jest.fn(), findOne: jest.fn() }));
jest.mock("../models/Group", () => ({ find: jest.fn(), findOne: jest.fn() }));
jest.mock("../models/Room", () => ({ find: jest.fn(), exists: jest.fn() }));
jest.mock("../models/RecruitmentRound", () => ({ find: jest.fn() }));
jest.mock("../models/Evaluation", () => ({ find: jest.fn(), findOne: jest.fn() }));
jest.mock("../services/recruitmentRounds", () => ({ findRound: jest.fn(), httpError: (status, message) => Object.assign(new Error(message), { status }) }));
jest.mock("../services/roundFinalization", () => ({ saveEvaluation: jest.fn() }));

const express = require("express");
const Admin = require("../models/Admin");
const Application = require("../models/Application");
const Group = require("../models/Group");
const Room = require("../models/Room");
const Round = require("../models/RecruitmentRound");
const Evaluation = require("../models/Evaluation");
const { findRound } = require("../services/recruitmentRounds");
const { saveEvaluation } = require("../services/roundFinalization");
const routes = require("../routes/grades");
const appId = "64b000000000000000000001";
const roundId = "64b000000000000000000002";
const groupId = "64b000000000000000000003";
const roomId = "64b000000000000000000004";
const me = "grader@ucsd.edu";
const query = value => ({ select() { return this; }, sort() { return this; }, lean: async () => value });
let server, base, cycle, sequence = 0;
beforeAll(done => {
  const app = express(); app.use(express.json()); app.use("/grades", routes);
  server = app.listen(0, "127.0.0.1", () => { base = `http://127.0.0.1:${server.address().port}/grades`; done(); });
});
afterAll(done => { server.close(done); });
beforeEach(() => {
  jest.clearAllMocks();
  cycle = `test-${++sequence}`;
  mockVerifyIdToken.mockResolvedValue({ email: me, email_verified: true, uid: "verified-uid" });
  Admin.findOne.mockResolvedValue({ email: me, role: "super_admin", isActive: true });
  Application.findOne.mockReturnValue(query({ _id: appId, status: "Case Night - Yes" }));
  Application.find.mockReturnValue(query([{ _id: appId, fullName: "Synthetic Applicant", candidateType: "Tech" }]));
  const round = { _id: roundId, kind: "case-night", status: "draft" };
  Round.find.mockReturnValue(query([round])); findRound.mockResolvedValue(round);
  const group = { _id: groupId, roundId, roomId, members: [{ applicationId: appId, status: "Assigned" }] };
  Group.find.mockReturnValue(query([group])); Group.findOne.mockReturnValue(query(group));
  Room.find.mockReturnValue(query([{ _id: roomId, casers: [me] }])); Room.exists.mockResolvedValue(true);
  Evaluation.find.mockReturnValue(query([{ applicationId: appId, roundId, groupId, evaluator: "other@ucsd.edu", result: "Fail" }]));
  Evaluation.findOne.mockReturnValue(query({ result: "Pass", locked: false }));
  saveEvaluation.mockResolvedValue({ result: "Pass", locked: false });
});
const call = (path, body, token = true) => fetch(`${base}${path}?cycle=${cycle}`, {
  method: body ? "PUT" : "GET", headers: { "Content-Type": "application/json", ...(token ? { Authorization: "Bearer test" } : {}) },
  ...(body ? { body: JSON.stringify(body) } : {})
});
test("all grading surfaces require verified sign-in", async () => {
  expect((await call("/progress", null, false)).status).toBe(401);
  expect(Round.find).not.toHaveBeenCalled();
});
test("ordinary admins need the explicit canGrade permission", async () => {
  Admin.findOne.mockResolvedValue({ email: me, role: "admin", permissions: {} });
  expect((await call("/progress")).status).toBe(403);
});
test("progress reads normalized evaluations scoped to the selected cycle", async () => {
  const res = await call("/progress"); const body = await res.json();
  expect(res.status).toBe(200);
  expect(body.applicants[0]).toMatchObject({ round: "case-night", gradeCount: 1, counts: { Pass: 0, Fail: 1 } });
  expect(Evaluation.find).toHaveBeenCalledWith({ cycle, roundId: { $in: [roundId] } });
  expect(Application.find.mock.calls[0][0].cycle).toBe(cycle);
});
test("regular graders see only assigned rooms and blind votes", async () => {
  Admin.findOne.mockResolvedValue({ email: me, role: "admin", permissions: { canGrade: true } });
  const body = await (await call("/progress")).json();
  expect(body.applicants[0]).not.toHaveProperty("counts");
  Room.find.mockReturnValue(query([{ _id: roomId, casers: ["someone@ucsd.edu"] }]));
  cycle += "-other";
  expect((await (await call("/progress")).json()).applicants).toEqual([]);
});
test("same-cycle polls share source reads", async () => {
  await call("/progress"); await call("/progress");
  expect(Evaluation.find).toHaveBeenCalledTimes(1);
});
test("grading delegates to transactional finalization service with verified identity", async () => {
  Admin.findOne.mockResolvedValue({ email: me, role: "admin", permissions: { canGrade: true } });
  expect((await call(`/${appId}`, { decision: "Pass", round: "case-night", actorUid: "forged" })).status).toBe(200);
  expect(saveEvaluation).toHaveBeenCalledWith(expect.objectContaining({ _id: roundId }),
    { applicationId: appId, result: "Pass", notes: undefined }, me,
    { assignedRoomOnly: true, actorUid: "verified-uid" });
});
test("a locked round remains locked through the progress-board endpoint", async () => {
  saveEvaluation.mockRejectedValueOnce(Object.assign(new Error("This round is finalized."), { status: 409 }));
  expect((await call(`/${appId}`, { decision: "Pass", round: "case-night" })).status).toBe(409);
});
test("legacy Maybe votes cannot enter the Pass/Fail evaluation store", async () => {
  expect((await call(`/${appId}`, { decision: "Maybe", round: "case-night" })).status).toBe(400);
  expect(saveEvaluation).not.toHaveBeenCalled();
});
test("a stale applicant status cannot select a different round", async () => {
  Application.findOne.mockReturnValue(query({ _id: appId, status: "Final Interview - Yes" }));
  expect((await call(`/${appId}`, { decision: "Pass", round: "case-night" })).status).toBe(409);
  expect(saveEvaluation).not.toHaveBeenCalled();
});
test("a room grader cannot read another room's evaluation", async () => {
  Admin.findOne.mockResolvedValue({ email: me, role: "admin", permissions: { canGrade: true } });
  Room.exists.mockResolvedValue(false);
  expect((await call(`/${appId}/mine`)).status).toBe(403);
});
test("progress selects the Room casers field and treats a listed admin as assigned", async () => {
  Admin.findOne.mockResolvedValue({ email: me, role: "admin", permissions: { canGrade: true } });
  const select = jest.fn();
  Room.find.mockReturnValue({ select(fields) { select(fields); return { lean: async () => [{ _id: roomId, casers: [me] }] }; } });
  const res = await call("/progress");
  expect(res.status).toBe(200);
  expect(select).toHaveBeenCalledWith("casers");
  expect((await res.json()).applicants).toHaveLength(1);
});
