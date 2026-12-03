const Application = require("../models/Application");
const Group = require("../models/Group");
const Room = require("../models/Room");
const Evaluation = require("../models/Evaluation");
const RecruitmentRound = require("../models/RecruitmentRound");
const { ensureRound, withRoundTransaction, httpError } = require("./recruitmentRounds");

// A local campus time is also the slot ID used by rooms and grading.
function interviewTimeLabel(slot) {
  if (typeof slot !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(slot)) {
    throw httpError(400, "Choose a valid interview date and time in Pacific time.");
  }
  const date = new Date(slot + ":00Z");
  if (!Number.isFinite(date.valueOf()) || date.toISOString().slice(0, 16) !== slot) {
    throw httpError(400, "Choose a valid interview date and time in Pacific time.");
  }
  return slot.slice(0, 10) + " at " + slot.slice(11) + " Pacific";
}

// The board's final decision can differ from individual evaluators' votes.
// Read the status-history entry written atomically with Case Night finalization.
// Earlier portal versions stored that decision as a timestamped history entry.
async function eligibleInterviewApplicants(cycle, session = null) {
  const source = await RecruitmentRound.findOne({ cycle, kind: "case-night", status: "finalized" }).session(session).lean();
  if (!source?.finalizedAt || !source.finalizedBy) return [];
  const groups = await Group.find({ cycle, roundId: source._id }).select("candidateType members.applicationId members.status").session(session).lean();
  const tracks = new Map(groups.flatMap(group => group.members.filter(member => member.status !== "Cancelled")
    .map(member => [String(member.applicationId), group.candidateType])));
  const applications = await Application.find({
    cycle, _id: { $in: [...tracks.keys()] }, status: "Final Interview - Yes",
    statusHistory: { $elemMatch: {
      status: "Final Interview - Yes", $or: [
        { roundId: source._id, decision: "Pass" },
        { roundId: { $exists: false }, changedAt: source.finalizedAt, changedBy: source.finalizedBy, notes: source.name + " finalized: board decision Pass." }
      ]
    } }
  }).select("fullName email").sort({ fullName: 1, _id: 1 }).session(session).lean();
  return applications.map(app => ({ ...app, candidateType: tracks.get(String(app._id)) }));
}

async function schedulingBoard(cycle, kind) {
  const round = await RecruitmentRound.findOne({ cycle, kind }).lean();
  const summary = round ? { id: round._id, status: round.status } : null;
  if (kind !== "final-interview") return { round: summary, applicants: [] };
  const candidates = await eligibleInterviewApplicants(cycle);
  const groups = round ? await Group.find({ cycle, roundId: round._id }).select("timeSlot members.applicationId").lean() : [];
  const slots = new Map(groups.flatMap(group => group.members.map(member => [String(member.applicationId), group.timeSlot])));
  return { round: summary, applicants: candidates.map(app => ({
    id: app._id, name: app.fullName, slot: slots.get(String(app._id)) || null
  })) };
}

async function saveInterviewSlots(cycle, entries, actor) {
  if (!Array.isArray(entries) || !entries.length || entries.length > 2000) throw httpError(400, "Choose at least one interview time.");
  const requested = new Set();
  for (const entry of entries) {
    if (!entry || typeof entry.id !== "string" || !/^[0-9a-f]{24}$/i.test(entry.id) || requested.has(entry.id)) throw httpError(400, "Supply each applicant once.");
    interviewTimeLabel(entry.slot);
    requested.add(entry.id);
  }
  const round = await ensureRound(cycle, "final-interview");
  return withRoundTransaction(round._id, async (locked, session) => {
    if (locked.status !== "draft") throw httpError(409, "This schedule has already been published.");
    const candidates = await eligibleInterviewApplicants(cycle, session);
    const eligible = new Map(candidates.map(app => [String(app._id), app]));
    const groups = await Group.find({ cycle, roundId: locked._id }).session(session);
    const scheduled = new Map(groups.flatMap(group => group.members.map(member => [String(member.applicationId), group])));
    let number = groups.reduce((max, group) => Math.max(max, group.groupNumber), 0);
    for (const { id, slot, previousSlot = null } of entries) {
      const app = eligible.get(id);
      if (!app) throw httpError(409, "Only applicants who passed the finalized Case Night round can be scheduled.");
      let group = scheduled.get(id);
      if (group?.timeSlot === slot) continue;
      if ((group?.timeSlot || null) !== previousSlot) throw httpError(409, "An interview time changed. Reload the schedule and try again.");
      if (group && await Evaluation.exists({ roundId: locked._id, groupId: group._id }).session(session)) throw httpError(409, "An interview with a recorded grade cannot be rescheduled.");
      if (!group) {
        number += 1;
        group = new Group({ cycle, roundId: locked._id, groupNumber: number, groupId: "Interview-" + number, candidateType: app.candidateType,
          members: [{ applicationId: app._id, applicantName: app.fullName, applicantEmail: app.email, assignedBy: actor }]
        });
      }
      group.timeSlot = slot;
      group.timeSlotDisplay = interviewTimeLabel(slot);
      group.roomId = null;
      await group.save({ session });
    }
    return { roundId: locked._id };
  });
}

async function publishSchedule(cycle, kind, actor) {
  const round = await RecruitmentRound.findOne({ cycle, kind }).lean();
  if (!round) throw httpError(409, "Create the round and assign rooms before publishing.");
  return withRoundTransaction(round._id, async (locked, session) => {
    if (locked.status === "published") return { published: true };
    const groups = await Group.find({ cycle, roundId: locked._id }).session(session).lean();
    const rooms = await Room.find({ cycle, roundId: locked._id }).session(session).lean();
    const available = new Map(rooms.map(room => [String(room._id), room]));
    const activeGroups = groups.filter(group => group.members.some(member => member.status !== "Cancelled"));
    if (!activeGroups.length) throw httpError(409, "Assign applicants before publishing.");
    for (const group of activeGroups) {
      const room = available.get(String(group.roomId));
      if (!room || room.timeSlot !== group.timeSlot) throw httpError(409, "Assign a room in the correct time slot to every scheduled group.");
    }
    if (kind === "final-interview") {
      const candidates = await eligibleInterviewApplicants(cycle, session);
      const eligible = new Set(candidates.map(app => String(app._id)));
      if (activeGroups.some(group => group.members.length !== 1 || !eligible.has(String(group.members[0].applicationId)))) {
        throw httpError(409, "Each interview must have exactly one eligible Case Night passer.");
      }
      if (activeGroups.length !== eligible.size) throw httpError(409, "Schedule all eligible interview applicants before publishing.");
    }
    await RecruitmentRound.updateOne({ _id: locked._id }, { $set: { status: "published", publishedAt: new Date(), publishedBy: actor } }, { session });
    return { published: true };
  });
}

async function applicantSchedule(cycle, email) {
  const application = await Application.findOne({ cycle, email: email.toLowerCase() }).select("_id").lean();
  if (!application) return [];
  const rounds = await RecruitmentRound.find({ cycle, $or: [{ status: "published" }, { status: "finalized", publishedAt: { $type: "date" } }] }).select("kind").lean();
  const roundKinds = new Map(rounds.map(round => [String(round._id), round.kind]));
  const groups = await Group.find({ cycle, roundId: { $in: rounds.map(round => round._id) }, members: {
    $elemMatch: { applicationId: application._id, status: { $ne: "Cancelled" } }
  } }).select("roundId groupId timeSlot timeSlotDisplay roomId").lean();
  const rooms = await Room.find({ cycle, _id: { $in: groups.map(group => group.roomId).filter(Boolean) } }).select("roundId timeSlot name location").lean();
  const byId = new Map(rooms.map(room => [String(room._id), room]));
  const schedules = [];
  for (const group of groups) {
    const room = byId.get(String(group.roomId));
    if (!room || String(room.roundId) !== String(group.roundId) || room.timeSlot !== group.timeSlot) continue;
    const kind = roundKinds.get(String(group.roundId));
    schedules.push({ kind, when: group.timeSlotDisplay, room: room.name, location: room.location || "",
      ...(kind === "case-night" && { group: group.groupId }) });
  }
  return schedules.sort((a, b) => a.kind.localeCompare(b.kind));
}
module.exports = { schedulingBoard, saveInterviewSlots, publishSchedule, applicantSchedule, interviewTimeLabel };
