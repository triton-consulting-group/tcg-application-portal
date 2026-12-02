const mongoose = require("mongoose");
const Room = require("../models/Room");
const Group = require("../models/Group");
const Application = require("../models/Application");
const Evaluation = require("../models/Evaluation");
const Round = require("../models/RecruitmentRound");
const EditLog = require("../models/CaseGroupEditLog");
const { withRoundTransaction } = require("../services/recruitmentRounds");
const { saveRoom, placeGroup, autoPlacement, groupDetail, updateNotes, deleteRoom } = require("../services/roomBoard");

const uri = process.env.MONGO_TEST_URI;
const local = uri && /^mongodb:\/\/(127\.0\.0\.1|localhost):\d+\//.test(uri);
(local ? describe : describe.skip)("room scheduling and graded group detail", () => {
  const by = "board@example.test";
  let round;
  const write = task => withRoundTransaction(round._id, (locked, session) => task(locked, session, by));

  beforeAll(async () => {
    const testUrl = new URL(uri);
    testUrl.pathname = "/room_board_" + process.pid;
    await mongoose.connect(testUrl.toString(), { autoIndex: false });
    for (const model of [Round, Room, Group, Application, Evaluation, EditLog]) await model.createCollection();
    for (const model of [Round, Room, Group, Evaluation]) await model.createIndexes();
  }, 30000);
  afterAll(async () => { await mongoose.connection.dropDatabase(); await mongoose.disconnect(); });
  beforeEach(async () => {
    for (const model of [Round, Room, Group, Application, Evaluation, EditLog]) await model.deleteMany({});
    round = await Round.create({ name: "Case Night", kind: "case-night", cycle: "test-cycle" });
  });

  test("rooms, placements and changes persist atomically and a finalized round stays locked", async () => {
    const room = await write((...args) => saveRoom(...args, { location: "Room A", timeSlot: "A", capacity: 1 }));
    const { insertedId } = await Application.collection.insertOne({ cycle: round.cycle, fullName: "Synthetic Person", email: "person@example.test",
      studentYear: "2nd", candidateType: "Tech", comments: [{ comment: "Private board note" }] });
    const group = await Group.create({ cycle: round.cycle, roundId: round._id, timeSlot: "A", timeSlotDisplay: "First slot",
      candidateType: "Tech", groupId: "Tech-A-1", groupNumber: 1, members: [{ applicationId: insertedId, applicantName: "Person", applicantEmail: "person@example.test", assignedBy: by }] });
    const preview = await autoPlacement(round, null);
    await expect(write((locked, session, actor) => autoPlacement(locked, session, actor, "stale"))).rejects.toMatchObject({ status: 409 });
    expect((await Group.findById(group._id)).roomId).toBeNull();
    await write((locked, session, actor) => autoPlacement(locked, session, actor, preview.fingerprint));
    await expect(write((...args) => deleteRoom(...args, room._id))).rejects.toMatchObject({ status: 409 });
    await write((...args) => updateNotes(...args, group._id, "Board note"));
    await Evaluation.create({ cycle: round.cycle, roundId: round._id, groupId: group._id, applicationId: insertedId, evaluator: by, result: "Pass" });
    const details = await groupDetail(round, group._id, { role: "super_admin" }, by);
    expect(details).toMatchObject({ name: "Tech-A-1", room: { location: "Room A" }, graded: 1, total: 1, notes: "Board note", canEdit: true });
    expect(details.members).toEqual([{ applicationId: insertedId, name: "Synthetic Person", year: "2nd", track: "Tech", cancelled: false, graded: true, grade: "Pass", myDecision: "Pass" }]);
    const hidden = await groupDetail(round, group._id, { role: "admin" }, "someone@example.test");
    expect(hidden).toMatchObject({ gradesVisible: false, graded: null, canEdit: false });
    expect(hidden.members[0]).not.toHaveProperty("grade");
    expect(await EditLog.countDocuments({ by, roundId: round._id })).toBe(3);
    await Round.updateOne({ _id: round._id }, { $set: { status: "finalized" } });
    await expect(write((...args) => placeGroup(...args, group._id, { roomId: null }))).rejects.toMatchObject({ status: 409 });
    expect(String((await Group.findById(group._id)).roomId)).toBe(String(room._id));
  });
});
