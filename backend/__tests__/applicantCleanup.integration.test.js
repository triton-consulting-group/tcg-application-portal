const mockDeleteFile = jest.fn();
jest.mock("../config/s3Config", () => ({ deleteFile: (...args) => mockDeleteFile(...args) }));
jest.mock("../config/firebaseAdmin", () => ({ getFirebaseAuth: () => ({}) }));
const mongoose = require("mongoose");
const Application = require("../models/Application");
const Group = require("../models/Group");
const Round = require("../models/RecruitmentRound");
const Evaluation = require("../models/Evaluation");
const Deleted = require("../models/DeletedApplication");
const Cleanup = require("../models/ApplicantFileCleanup");
const Audit = require("../models/AuditLog");
const { deleteApplicant, processFileCleanup, purgeRecruitmentData } = require("../services/applicantCleanup");
const integration = process.env.MONGO_TEST_URI ? describe : describe.skip;
integration("applicant deletion across recruitment, audit and storage", () => {
  const database = `cleanup_test_${process.pid}`;
  let sequence = 0;
  beforeAll(async () => {
    await mongoose.connect(process.env.MONGO_TEST_URI, { dbName: database });
    await Promise.all([Application, Group, Round, Evaluation, Deleted, Cleanup, Audit].map(Model => Model.init()));
  });
  afterAll(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });
  beforeEach(() => { mockDeleteFile.mockReset().mockResolvedValue(true); });
  const fixture = async () => {
    const cycle = `cleanup-${++sequence}`;
    const app = await Application.create({ cycle, email: `synthetic${sequence}@ucsd.edu`, fullName: "Synthetic Applicant", phoneNumber: "+18585550123",
      studentYear: "2nd", major: "Economics", appliedBefore: "No", candidateType: "Tech", reason: "Synthetic", status: "Case Night - Yes", resume: `resumes/synthetic-${sequence}.pdf` });
    const round = await Round.create({ cycle, kind: "case-night", name: "Case Night" });
    const group = await Group.create({ cycle, roundId: round._id, candidateType: "Tech", timeSlot: "A", timeSlotDisplay: "6 PM", groupNumber: 1,
      groupId: "Tech-A-1", members: [{ applicationId: app._id, applicantName: app.fullName, applicantEmail: app.email, assignedBy: "board@ucsd.edu" }] });
    return { cycle, app, round, group };
  };
  const waitFor = async predicate => { for(let i=0;i<60;i++) { if(await predicate()) return; await new Promise(resolve => setTimeout(resolve,20)); } throw new Error("Cleanup did not settle"); };
  test("removes normalized membership and retains an audited recovery record", async () => {
    const { cycle, app, group } = await fixture();
    await deleteApplicant(String(app._id), cycle, "board@ucsd.edu");
    expect(await Application.findById(app._id)).toBeNull();
    expect((await Group.findById(group._id)).members).toHaveLength(0);
    expect(await Deleted.exists({ "application._id": app._id })).toBeTruthy();
    expect(await Audit.exists({ action: "application.deleted", applicationId: app._id })).toBeTruthy();
    await waitFor(async () => !await Cleanup.exists({ applicationId: app._id }));
    expect(mockDeleteFile).toHaveBeenCalledWith(app.resume);
  });
  test("a recovery-write failure rolls back deletion and membership changes", async () => {
    const { cycle, app, group } = await fixture();
    const spy = jest.spyOn(Deleted,"create").mockRejectedValueOnce(new Error("simulated storage failure"));
    try { await expect(deleteApplicant(String(app._id),cycle,"board@ucsd.edu")).rejects.toThrow(); }
    finally { spy.mockRestore(); }
    expect(await Application.exists({ _id: app._id })).toBeTruthy();
    expect((await Group.findById(group._id)).members).toHaveLength(1);
  });
  test("evaluated applicants cannot bypass grade locks through deletion", async () => {
    const { cycle, app, round, group } = await fixture();
    await Evaluation.create({ cycle, roundId: round._id, groupId: group._id, applicationId: app._id, evaluator: "grader@ucsd.edu", result: "Pass" });
    await expect(deleteApplicant(String(app._id),cycle,"board@ucsd.edu")).rejects.toMatchObject({ status: 409 });
    expect(await Application.exists({ _id: app._id })).toBeTruthy();
  });
  test("finalized rounds cannot be changed by deleting their members", async () => {
    const { cycle, app, round } = await fixture();
    await Round.updateOne({ _id: round._id }, { $set: { status: "finalized" } });
    await expect(deleteApplicant(String(app._id),cycle,"board@ucsd.edu")).rejects.toMatchObject({ status: 409 });
    expect(await Application.exists({ _id: app._id })).toBeTruthy();
  });
  test("failed object deletion leaves a retryable outbox entry", async () => {
    const { cycle, app } = await fixture(); mockDeleteFile.mockResolvedValue(false);
    await deleteApplicant(String(app._id),cycle,"board@ucsd.edu");
    await waitFor(async () => !!await Cleanup.exists({ applicationId: app._id, lastError: "StorageDeleteFailed" }));
    const job = await Cleanup.findOne({ applicationId: app._id });
    mockDeleteFile.mockResolvedValue(true); await processFileCleanup(job._id);
    expect(await Cleanup.findById(job._id)).toBeNull();
  });
  test("retention also removes recovery archives and migration originals", async () => {
    const { app } = await fixture();
    await Deleted.create({ application: app.toObject(), deletedBy: "board@ucsd.edu" });
    await mongoose.connection.db.collection("application_cycle_backups").insertOne({ _id: app._id, original: app.toObject() });
    await purgeRecruitmentData([app._id]);
    expect(await Group.exists({ "members.applicationId": app._id })).toBeNull();
    expect(await Deleted.exists({ "application._id": app._id })).toBeNull();
    expect(await mongoose.connection.db.collection("application_cycle_backups").findOne({ _id: app._id })).toBeNull();
  });
});
