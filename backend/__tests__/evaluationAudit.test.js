const mongoose = require("mongoose");
const AuditLog = require("../models/AuditLog");
const Evaluation = require("../models/Evaluation");
const Application = require("../models/Application");
const Group = require("../models/Group");
const Room = require("../models/Room");
const { saveEvaluation } = require("../services/roundFinalization");
const { withRoundTransaction } = require("../services/recruitmentRounds");
const { recordAudit, withAuditTransaction } = require("../services/auditLog");

jest.mock("../services/recruitmentRounds", () => ({
  ...jest.requireActual("../services/recruitmentRounds"), withRoundTransaction: jest.fn()
}));

const id = () => new mongoose.Types.ObjectId();
const round = { _id: id(), cycle: "2027-winter" };
const applicant = id();
const group = { _id: id(), roomId: id(), members: [{ applicationId: applicant, status: "Assigned" }] };
const session = {};
const actor = "grader@example.test";
const previous = { _id: id(), result: "Pass", notes: "private notes", groupId: group._id };
const query = (value) => ({ session: jest.fn().mockResolvedValue(value) });

beforeEach(() => {
  withRoundTransaction.mockImplementation((_, work) => work(round, session));
  jest.spyOn(Group, "findOne").mockReturnValue(query(group));
  jest.spyOn(Room, "exists").mockReturnValue(query({ _id: group.roomId }));
  jest.spyOn(Application, "exists").mockReturnValue(query({ _id: applicant }));
  jest.spyOn(Evaluation, "findOne").mockReturnValue(query(previous));
  jest.spyOn(Evaluation, "findOneAndUpdate").mockResolvedValue({ _id: previous._id, result: "Fail" });
  jest.spyOn(AuditLog, "create").mockResolvedValue([]);
});
afterEach(() => jest.restoreAllMocks());

test("corrections record prior and new grades with the evaluation's transaction and no free text", async () => {
  await saveEvaluation(round, { applicationId: String(applicant), result: "Fail", notes: "corrected notes" }, actor, { assignedRoomOnly: true, actorUid: "verified-grader" });
  expect(Room.exists).toHaveBeenCalledWith({ _id: group.roomId, roundId: round._id, cycle: round.cycle, casers: actor });
  expect(Evaluation.findOneAndUpdate.mock.calls[0][2].session).toBe(session);
  expect(AuditLog.create).toHaveBeenCalledWith([{
    action: "evaluation.saved", actor, actorUid: "verified-grader", target: String(previous._id), cycle: round.cycle, roundId: round._id,
    applicationId: String(applicant), previous: "Pass", current: "Fail", notesChanged: true
  }], { session });
});

test("resubmitting an unchanged grade produces no duplicate audit entry", async () => {
  const result = await saveEvaluation(round, { applicationId: String(applicant), result: "Pass", notes: previous.notes }, actor);
  expect(result).toBe(previous);
  expect(AuditLog.create).not.toHaveBeenCalled();
  expect(Evaluation.findOneAndUpdate).not.toHaveBeenCalled();
});

test("regular grader's room assignment must match before recording an evaluation", async () => {
  Room.exists.mockReturnValue(query(null));
  await expect(saveEvaluation(round, { applicationId: String(applicant), result: "Fail" }, actor, { assignedRoomOnly: true }))
    .rejects.toMatchObject({ status: 403 });
  expect(Evaluation.findOneAndUpdate).not.toHaveBeenCalled();
  expect(AuditLog.create).not.toHaveBeenCalled();
});

test("audit failure propagates out of the enclosing transaction", async () => {
  AuditLog.create.mockRejectedValue(new Error("Audit unavailable"));
  await expect(saveEvaluation(round, { applicationId: String(applicant), result: "Fail" }, actor)).rejects.toThrow("Audit unavailable");
});

test("history rejects ordinary model updates, deletion and bulk edits", async () => {
  await expect(AuditLog.updateOne({}, { $set: { current: "Fail" } }).exec()).rejects.toThrow("append-only");
  await expect(AuditLog.deleteMany({}).exec()).rejects.toThrow("append-only");
  expect(() => AuditLog.bulkWrite([])).toThrow("append-only");
});

test("read-side audit events write before releasing protected data", async () => {
  const event = { action: "groups.exported", target: round.cycle, actor, count: 2 };
  await recordAudit(event);
  expect(AuditLog.create).toHaveBeenCalledWith([event], { session: undefined });
});

test("audit transactions return the final callback result after the driver commits", async () => {
  const firstSession = {};
  const retrySession = {};
  jest.spyOn(mongoose.connection, "transaction").mockImplementation(async (callback) => {
    await callback(firstSession);
    await callback(retrySession);
    return { ok: 1 };
  });
  const work = jest.fn().mockResolvedValueOnce({ id: "first" }).mockResolvedValueOnce({ id: "committed" });
  await expect(withAuditTransaction(work)).resolves.toEqual({ id: "committed" });
  expect(work.mock.calls).toEqual([[firstSession], [retrySession]]);
});
