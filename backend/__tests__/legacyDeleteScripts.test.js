jest.mock("../config/s3Config", () => ({ deleteFile: jest.fn().mockResolvedValue(true) }));
jest.mock("../config/firebaseAdmin", () => ({ getFirebaseAuth: () => ({}) }));
const mongoose = require("mongoose");
const Application = require("../models/Application");
const Group = require("../models/Group");
const Round = require("../models/RecruitmentRound");
const Deleted = require("../models/DeletedApplication");
const Cleanup = require("../models/ApplicantFileCleanup");
const Audit = require("../models/AuditLog");
const PortalSettings = require("../models/PortalSettings");
const defaults = require("../config/portalSettingsDefaults");
const integration = process.env.MONGO_TEST_URI ? describe : describe.skip;

integration("legacy deletion scripts", () => {
  const database = `legacy_delete_test_${process.pid}`;
  const ACTIVE = "2027-winter";
  const OTHER = "2026-fall";
  let seq = 0;
  let logSpy;
  beforeAll(async () => {
    await mongoose.connect(process.env.MONGO_TEST_URI, { dbName: database });
    await Promise.all([Application, Group, Round, Deleted, Cleanup, Audit, PortalSettings].map(Model => Model.init()));
    // Duplicate emails within a cycle cannot exist under the current unique index; the script targets legacy data.
    await Application.collection.dropIndex("cycle_1_email_1");
    await PortalSettings.create({ _id: "portal", revision: 1, values: { ...defaults, activeCycle: ACTIVE } });
  });
  afterAll(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });
  beforeEach(() => { logSpy = jest.spyOn(console, "log").mockImplementation(() => {}); });
  afterEach(() => logSpy.mockRestore());
  const make = (cycle, email, createdAt = new Date()) => Application.create({ cycle, email, fullName: "Synthetic Applicant", phoneNumber: "+18585550123",
    studentYear: "2nd", major: "Economics", appliedBefore: "No", candidateType: "Tech", reason: "Synthetic", status: "Case Night - Yes", createdAt, resume: `resumes/s-${++seq}.pdf` });
  const waitCleanup = async () => { for (let i = 0; i < 100 && await Cleanup.exists({}); i++) await new Promise(r => setTimeout(r, 20)); };

  test("deleteApplication removes only the saved active cycle record, through deleteApplicant", async () => {
    const email = "one@ucsd.edu";
    const active = await make(ACTIVE, email);
    const other = await make(OTHER, email);
    const round = await Round.create({ cycle: ACTIVE, kind: "case-night", name: "Case Night" });
    const group = await Group.create({ cycle: ACTIVE, roundId: round._id, candidateType: "Tech", timeSlot: "A", timeSlotDisplay: "6 PM", groupNumber: 1,
      groupId: "Tech-A-1", members: [{ applicationId: active._id, applicantName: "Synthetic Applicant", applicantEmail: email, assignedBy: "board@ucsd.edu" }] });
    await require("../scripts/deleteApplication").run([email]);
    expect(await Application.exists({ _id: active._id })).toBeNull();
    expect(await Application.exists({ _id: other._id })).toBeTruthy();
    expect((await Group.findById(group._id)).members).toHaveLength(0);
    expect(await Deleted.exists({ "application._id": active._id, deletedBy: "script:deleteApplication" })).toBeTruthy();
    expect(await Audit.exists({ action: "application.deleted", applicationId: active._id, cycle: ACTIVE })).toBeTruthy();
    await waitCleanup();
  });

  test("deleteDuplicateApplications dedupes only the active cycle, through deleteApplicant", async () => {
    const email = "dup@ucsd.edu";
    const older = await make(ACTIVE, email, new Date("2027-01-01"));
    const newer = await make(ACTIVE, email, new Date("2027-01-02"));
    const otherA = await make(OTHER, email, new Date("2026-01-01"));
    const otherB = await make(OTHER, email, new Date("2026-01-02"));
    const dry = require("../scripts/deleteDuplicateApplications");
    await dry.run(["--dry-run"]);
    expect(await Application.countDocuments({ email })).toBe(4);
    await dry.run(["--force"]);
    expect(await Application.exists({ _id: older._id })).toBeTruthy();
    expect(await Application.exists({ _id: newer._id })).toBeNull();
    expect(await Application.exists({ _id: otherA._id })).toBeTruthy();
    expect(await Application.exists({ _id: otherB._id })).toBeTruthy();
    expect(await Deleted.exists({ "application._id": newer._id })).toBeTruthy();
    expect(await Audit.exists({ action: "application.deleted", applicationId: newer._id })).toBeTruthy();
    await waitCleanup();
  });
});
