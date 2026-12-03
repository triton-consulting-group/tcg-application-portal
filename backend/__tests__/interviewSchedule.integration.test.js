const mongoose = require("mongoose");
const Application = require("../models/Application");
const RecruitmentRound = require("../models/RecruitmentRound");
const Group = require("../models/Group");
const Room = require("../models/Room");
const Evaluation = require("../models/Evaluation");
const AuditLog = require("../models/AuditLog");
const CaseGroupEditLog = require("../models/CaseGroupEditLog");
const { ensureRound } = require("../services/recruitmentRounds");
const { finalizeRound, loadPreview, saveEvaluation } = require("../services/roundFinalization");
const { saveInterviewSlots, schedulingBoard, publishSchedule, applicantSchedule } = require("../services/interviewSchedule");

const uri = process.env.MONGO_TEST_URI;
const local = uri && /^mongodb:\/\/(127\.0\.0\.1|localhost):\d+\//.test(uri);
const cycle = "2030-winter";
const actor = "board@example.test";
const grader = "assigned-grader@example.test";
const slot = "2030-02-15T14:00";
const nextSlot = "2030-02-16T15:30";
const models = [Application, RecruitmentRound, Group, Room, Evaluation, CaseGroupEditLog];

(local ? describe : describe.skip)("interview and applicant schedules on a disposable replica set", () => {
  beforeAll(async () => {
    const endpoint = new URL(uri);
    endpoint.pathname = "/interview_schedule_test_" + process.pid;
    await mongoose.connect(endpoint.toString(), { autoIndex: false });
    for (const model of [...models, AuditLog]) await model.createIndexes();
  }, 30000);
  afterAll(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });
  beforeEach(async () => { for (const model of models) await model.deleteMany({}); });

  async function applicant(name, applicationCycle = cycle) {
    return Application.create({
      fullName: name, email: name.toLowerCase() + "@example.test", cycle: applicationCycle,
      phoneNumber: "+18585550123", studentYear: "2nd", major: "Art", appliedBefore: "No", candidateType: "Tech",
      reason: "Synthetic applicant", status: "Case Night - Yes",
    });
  }
  async function caseNight() {
    const round = await ensureRound(cycle, "case-night");
    const passer = await applicant("Passer"), other = await applicant("Other");
    const room = await Room.create({ cycle, roundId: round._id, name: "Blue", location: "Level 2", timeSlot: "A", capacity: 4, casers: [grader] });
    await Group.create({ cycle, roundId: round._id, roomId: room._id, groupId: "Tech-A-1", candidateType: "Tech", timeSlot: "A",
      timeSlotDisplay: "6–7 PM", groupNumber: 1, members: [passer, other].map(person => ({
        applicationId: person._id, applicantName: person.fullName, applicantEmail: person.email, assignedBy: actor,
      })) });
    // Both receive a passing vote; only the board's final decision grants eligibility.
    for (const person of [passer, other]) await saveEvaluation(round, { applicationId: String(person._id), result: "Pass" }, grader, { assignedRoomOnly: true });
    return { round, passer, other, decisions: [{ applicationId: String(passer._id), result: "Pass" }, { applicationId: String(other._id), result: "Fail" }] };
  }

  test("published personal schedules, recorded eligibility, one-person groups, room matching and grading", async () => {
    const { round, passer, other, decisions } = await caseNight();
    expect(await applicantSchedule(cycle, passer.email)).toEqual([]);
    await publishSchedule(cycle, "case-night", actor);
    const caseSchedule = { kind: "case-night", when: "6–7 PM", group: "Tech-A-1", room: "Blue", location: "Level 2" };
    expect(await applicantSchedule(cycle, passer.email)).toEqual([caseSchedule]);
    const publishedRound = await RecruitmentRound.findById(round._id);
    const preview = await loadPreview(publishedRound, decisions);
    await finalizeRound(publishedRound, decisions, preview.fingerprint, actor);
    await Application.updateOne({ _id: other._id }, { $set: { status: "Final Interview - Yes" } });
    const board = await schedulingBoard(cycle, "final-interview");
    expect(board.applicants.map(row => row.name)).toEqual(["Passer"]);
    const entry = { id: String(passer._id), slot };
    await expect(saveInterviewSlots(cycle, [entry, { id: String(other._id), slot }], actor)).rejects.toMatchObject({ status: 409 });
    expect(await Group.countDocuments({ cycle })).toBe(1);
    const { roundId } = await saveInterviewSlots(cycle, [entry], actor);
    await saveInterviewSlots(cycle, [entry], actor);
    const groups = await Group.find({ roundId });
    expect(groups).toHaveLength(1);
    expect(groups[0].members.map(member => member.applicationId)).toEqual([passer._id]);
    expect(await applicantSchedule(cycle, passer.email)).toEqual([caseSchedule]);
    await expect(publishSchedule(cycle, "final-interview", actor)).rejects.toMatchObject({ status: 409 });
    const oldRoom = await Room.create({ cycle, roundId, name: "Old", timeSlot: slot, capacity: 1 });
    await Group.updateOne({ _id: groups[0]._id }, { $set: { roomId: oldRoom._id } });
    await saveInterviewSlots(cycle, [{ id: entry.id, previousSlot: slot, slot: nextSlot }], actor);
    expect((await Group.findById(groups[0]._id)).roomId).toBeNull();
    await expect(saveInterviewSlots(cycle, [{ id: entry.id, previousSlot: slot, slot }], actor)).rejects.toMatchObject({ status: 409 });
    const room = await Room.create({ cycle, roundId, name: "Green", location: "Main hall", timeSlot: nextSlot, capacity: 1, notes: "internal", casers: [grader] });
    await Group.updateOne({ _id: groups[0]._id }, { $set: { roomId: room._id } });
    await publishSchedule(cycle, "final-interview", actor);
    expect(await applicantSchedule(cycle, passer.email)).toEqual([caseSchedule, {
      kind: "final-interview", when: "2030-02-16 at 15:30 Pacific", room: "Green", location: "Main hall",
    }]);
    expect(await applicantSchedule(cycle, other.email)).toEqual([caseSchedule]);
    expect(await applicantSchedule("2031-winter", passer.email)).toEqual([]);
    const interview = await RecruitmentRound.findById(roundId);
    await saveEvaluation(interview, { applicationId: entry.id, result: "Pass" }, grader, { assignedRoomOnly: true });
    expect(await AuditLog.countDocuments({ roundId, applicationId: passer._id, actor: grader, action: "evaluation.saved" })).toBe(1);
    const interviewDecisions = [{ applicationId: entry.id, result: "Pass" }];
    const finalPreview = await loadPreview(interview, interviewDecisions);
    await finalizeRound(interview, interviewDecisions, finalPreview.fingerprint, actor);
    expect((await Application.findById(passer._id)).status).toBe("Accepted");
    expect((await applicantSchedule(cycle, passer.email)).map(item => item.kind)).toEqual(["case-night", "final-interview"]);
  });

  test("legacy final decisions qualify without publishing a draft schedule", async () => {
    const { round, passer, decisions } = await caseNight();
    const preview = await loadPreview(round, decisions);
    await finalizeRound(round, decisions, preview.fingerprint, actor);
    await Application.updateOne({ _id: passer._id }, { $unset: { "statusHistory.$[].roundId": "", "statusHistory.$[].decision": "" } });
    expect((await schedulingBoard(cycle, "final-interview")).applicants.map(row => row.name)).toEqual(["Passer"]);
    expect(await applicantSchedule(cycle, passer.email)).toEqual([]);
  });
});
