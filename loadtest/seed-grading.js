// Sets up a mock Case Night in the local test database (run after seed.js and users.js):
// one room per caser, GRADED_APPLICANTS applicants in groups of 4, spread across the rooms.
// Needs a backend with the grading models (see README.md).
const fs = require("fs");
const path = require("path");
const cfg = require("./lib/config");
const mongoose = cfg.backendRequire("mongoose");

const model = (name) => require(path.join(cfg.BACKEND_DIR, "models", name));
const CYCLE = "2026-fall";
const GROUP_SIZE = 4;

const main = async () => {
  const stack = JSON.parse(fs.readFileSync(cfg.STACK_FILE, "utf8"));
  const { admins } = JSON.parse(fs.readFileSync(cfg.TOKENS_FILE, "utf8"));
  const { slots } = require(path.join(cfg.BACKEND_DIR, "config", "caseNightConfig"));
  const slotIds = Object.keys(slots);
  const [Round, Room, Group, Evaluation] = ["RecruitmentRound", "Room", "Group", "Evaluation"].map(model);
  await mongoose.connect(stack.mongoUri);

  for (const Model of [Round, Room, Group, Evaluation]) {
    await Model.collection.drop().catch(() => {});
    await Model.createCollection();
    await Model.createIndexes();
  }

  const applications = mongoose.connection.db.collection("applications");
  await applications.updateMany({}, { $set: { cycle: CYCLE, status: "Under Review" } });
  const graded = await applications.find({}, { projection: { fullName: 1, email: 1, candidateType: 1 } })
    .sort({ _id: 1 }).limit(cfg.GRADED_APPLICANTS).toArray();
  if (graded.length < cfg.GRADED_APPLICANTS) throw new Error(`only ${graded.length} applications seeded; lower GRADED_APPLICANTS or raise APPLICANTS`);
  await applications.updateMany({ _id: { $in: graded.map((a) => a._id) } }, { $set: { status: "Case Night - Yes" } });

  const round = await Round.create({ cycle: CYCLE, kind: "case-night", name: "Case Night" });
  const rooms = await Room.insertMany(admins.map((admin, i) => ({
    cycle: CYCLE, roundId: round._id, name: `Room ${i + 1}`, location: `Room ${i + 1}`,
    timeSlot: slotIds[i % slotIds.length], capacity: Math.ceil(graded.length / GROUP_SIZE), casers: [admin.email],
  })));

  const groups = [];
  for (let i = 0; i * GROUP_SIZE < graded.length; i++) {
    const room = rooms[i % rooms.length];
    const members = graded.slice(i * GROUP_SIZE, (i + 1) * GROUP_SIZE);
    const candidateType = i % 2 ? "Tech" : "Non-Tech";
    groups.push({
      cycle: CYCLE, roundId: round._id, roomId: room._id, groupId: `LOADTEST-${i + 1}`, candidateType,
      timeSlot: room.timeSlot, timeSlotDisplay: slots[room.timeSlot], groupNumber: i + 1,
      members: members.map((a) => ({ applicationId: a._id, applicantName: a.fullName, applicantEmail: a.email, assignedBy: "loadtest" })),
    });
  }
  const savedGroups = await Group.insertMany(groups);

  const casers = admins.map((admin, i) => ({
    email: admin.email, token: admin.token, ip: admin.ip,
    groups: savedGroups.filter((g) => String(g.roomId) === String(rooms[i]._id))
      .map((g) => ({ id: String(g._id), members: g.members.map((m) => String(m.applicationId)) })),
  })).filter((c) => c.groups.length);

  fs.writeFileSync(cfg.GRADING_FILE, JSON.stringify({ cycle: CYCLE, roundId: String(round._id), casers }));
  console.log(`[seed-grading] ${graded.length} applicants in ${savedGroups.length} groups across ${casers.length} casers`);
  await mongoose.disconnect();
};

main().catch((err) => { console.error(`[seed-grading] failed: ${err.message}`); process.exit(1); });
