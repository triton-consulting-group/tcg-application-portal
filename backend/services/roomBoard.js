const crypto = require("crypto");
const Room = require("../models/Room");
const Group = require("../models/Group");
const Admin = require("../models/Admin");
const Evaluation = require("../models/Evaluation");
const CaseGroupEditLog = require("../models/CaseGroupEditLog");
const config = require("../config/caseNightConfig");
const { httpError } = require("./recruitmentRounds");
const { summarizeGrades } = require("./gradeProgress");

const sameId = (a, b) => String(a) === String(b);
const scope = (round) => ({ cycle: round.cycle, roundId: round._id });
const lower = email => String(email).trim().toLowerCase();
// Admin emails are stored as entered, so match them without regard to case.
const caseInsensitive = { locale: "en", strength: 2 };
const groupList = (round, session) => Group.find(scope(round)).select("groupId candidateType timeSlot timeSlotDisplay groupNumber roomId")
  .sort({ timeSlot: 1, candidateType: 1, groupNumber: 1, _id: 1 }).session(session).lean();
const roomList = (round, session) => Room.find(scope(round)).sort({ timeSlot: 1, location: 1, _id: 1 }).session(session).lean();

function slotsFor(round, groups, caseNightConfig = config) {
  if (round.timeSlots?.length) return Object.fromEntries(round.timeSlots.map(slot => [slot.id, slot.label]));
  if (round.kind === "case-night") return caseNightConfig.slots;
  return Object.fromEntries(groups.map(group => [group.timeSlot, group.timeSlotDisplay]));
}

function roomFields(input, slots, previous = {}) {
  const text = (key) => {
    const value = input[key] === undefined ? previous[key] : input[key];
    if (typeof value !== "string") throw httpError(400, 'Invalid ' + key + '.');
    return value.trim();
  };
  const location = text("location");
  const timeSlot = text("timeSlot");
  const capacity = input.capacity === undefined ? previous.capacity : input.capacity;
  const notes = input.notes === undefined && previous.notes === undefined ? "" : text("notes");
  if (!location || location.length > 200) throw httpError(400, "Enter a location of up to 200 characters.");
  if (!Object.hasOwn(slots, timeSlot)) throw httpError(400, "Choose a time slot in this round.");
  if (!Number.isSafeInteger(capacity) || capacity < 1) throw httpError(400, "Capacity must be a positive whole number of groups.");
  if (notes.length > 2000) throw httpError(400, "Notes must be 2,000 characters or fewer.");
  return { location, name: location, timeSlot, capacity, notes };
}

async function log(round, session, by, action, from, to) {
  await CaseGroupEditLog.create([{ ...scope(round), action, by, from, to }], { session });
}

async function board(round, user, caseNightConfig) {
  const [rooms, groups, admins] = await Promise.all([
    roomList(round, null), groupList(round, null),
    user.role === "super_admin" ? Admin.find({ isActive: true }).select("name email -_id").sort({ name: 1 }).lean() : []
  ]);
  return { round, slots: slotsFor(round, groups, caseNightConfig), rooms, groups,
    // Lowercase emails, and keep one entry if two admin records differ only in case.
    admins: [...new Map(admins.map(admin => [lower(admin.email), { ...admin, email: lower(admin.email) }])).values()],
    canEdit: user.role === "super_admin" && round.status !== "finalized" };
}

async function roomById(round, roomId, session) {
  const room = await Room.findOne({ ...scope(round), _id: roomId }).session(session);
  if (!room) throw httpError(404, "Room not found in this round.");
  return room;
}

async function groupById(round, groupId, session) {
  const group = await Group.findOne({ ...scope(round), _id: groupId }).session(session);
  if (!group) throw httpError(404, "Group not found in this round.");
  return group;
}

function checkWarnings(warnings, confirmed) {
  if (warnings.length && confirmed !== true) {
    throw Object.assign(httpError(409, "Review the scheduling warnings before saving."), { warnings });
  }
}

async function saveRoom(round, session, by, input, id, caseNightConfig) {
  const room = id ? await roomById(round, id, session) : new Room(scope(round));
  const fields = roomFields(input, slotsFor(round, await groupList(round, session), caseNightConfig), id ? room : {});
  if (id && room.timeSlot !== fields.timeSlot) await checkEmpty(round, session, room);
  const assigned = id ? await Group.countDocuments({ ...scope(round), roomId: id }).session(session) : 0;
  if (assigned > fields.capacity && fields.capacity !== room.capacity) {
    checkWarnings([{ code: "room-full", message: 'This room already holds ' + assigned + ' groups.' }], input.confirmWarnings);
  }
  room.set(fields);
  await room.save({ session });
  await log(round, session, by, id ? "room-edit" : "room-create", undefined, String(room._id));
  return room;
}

async function checkEmpty(round, session, room) {
  const groups = await Group.find({ ...scope(round), roomId: room._id }).select("groupId").session(session).lean();
  const contents = [...groups.map(group => group.groupId), ...room.casers];
  if (contents.length) throw httpError(409, "Move or remove the following first: " + contents.join(", "));
}

async function deleteRoom(round, session, by, id) {
  const room = await roomById(round, id, session);
  await checkEmpty(round, session, room);
  await room.deleteOne({ session });
  await log(round, session, by, "room-delete", String(id));
  return { removed: true };
}

async function assignCasers(round, session, by, id, input, caseNightConfig) {
  const room = await roomById(round, id, session);
  if (!Array.isArray(input.casers) || input.casers.some(email => typeof email !== "string")) {
    throw httpError(400, "Choose active admins from the caser list.");
  }
  const emails = [...new Set(input.casers.map(lower))];
  const admins = (await Admin.find({ email: { $in: emails } }).collation(caseInsensitive).select("name email isActive").session(session).lean())
    .map(admin => ({ ...admin, email: lower(admin.email) }));
  // Casers already on the room may stay even if their account was deactivated, so the room can still be edited or emptied.
  const current = new Set(room.casers.map(lower));
  const active = new Set(admins.filter(admin => admin.isActive).map(admin => admin.email));
  if (emails.some(email => !current.has(email) && !active.has(email))) throw httpError(400, "Every selected caser must be an active admin.");
  const names = new Map(admins.map(admin => [admin.email, admin.name]));
  const label = slotsFor(round, await groupList(round, session), caseNightConfig)[room.timeSlot] || room.timeSlot;
  const bookings = await Room.find({ ...scope(round), _id: { $ne: room._id }, timeSlot: room.timeSlot, casers: { $in: emails } }).session(session).lean();
  // Only warn about casers being added; existing double bookings were already confirmed.
  const added = emails.filter(email => !current.has(email));
  const warnings = bookings.flatMap(other => added.filter(email => other.casers.includes(email)).map(email => ({
    code: "double-booked", message: (names.get(email) || email) + " is already in " + other.location + " at " + label + "."
  })));
  checkWarnings(warnings, input.confirmWarnings);
  room.casers = emails;
  await room.save({ session });
  await log(round, session, by, "room-casers", undefined, String(room._id));
  return room;
}

async function placeGroup(round, session, by, id, input) {
  const group = await groupById(round, id, session);
  const previous = group.roomId;
  if (input.roomId !== null) {
    const room = await roomById(round, input.roomId, session);
    if (room.timeSlot !== group.timeSlot) throw httpError(400, "Choose a room in the group's time slot.");
    const count = await Group.countDocuments({ ...scope(round), roomId: room._id, _id: { $ne: group._id } }).session(session);
    if (count >= room.capacity && !sameId(previous, room._id)) {
      checkWarnings([{ code: "room-full", message: room.location + " already has " + count + " of " + room.capacity + " groups in this slot." }], input.confirmWarnings);
    }
  }
  group.roomId = input.roomId;
  await group.save({ session });
  await log(round, session, by, "group-room", String(group._id) + "/" + (previous || "unplaced"), String(input.roomId || "unplaced"));
  return { groupId: group._id, roomId: group.roomId };
}

function placementPlan(rooms, groups) {
  const free = new Map(rooms.map(room => [String(room._id), room.capacity]));
  for (const group of groups) {
    if (group.roomId) free.set(String(group.roomId), free.get(String(group.roomId)) - 1);
  }
  const placements = [];
  const remaining = [];
  for (const group of groups.filter(group => !group.roomId)) {
    const room = rooms.find(item => item.timeSlot === group.timeSlot && free.get(String(item._id)) > 0);
    if (!room) { remaining.push(group.groupId); continue; }
    free.set(String(room._id), free.get(String(room._id)) - 1);
    placements.push({ groupId: String(group._id), group: group.groupId, roomId: String(room._id), location: room.location, timeSlot: room.timeSlot });
  }
  const fingerprint = crypto.createHash("sha256").update(JSON.stringify([placements, remaining])).digest("hex");
  return { placements, remaining, fingerprint };
}

async function autoPlacement(round, session, by, fingerprint) {
  const rooms = await roomList(round, session);
  const groups = await groupList(round, session);
  const plan = placementPlan(rooms, groups);
  if (session) {
    if (plan.fingerprint !== fingerprint) throw httpError(409, "The schedule changed. Preview auto-placement again.");
    if (plan.placements.length) {
      await Group.bulkWrite(plan.placements.map(p => ({ updateOne: { filter: { _id: p.groupId, ...scope(round), roomId: null }, update: { $set: { roomId: p.roomId } } } })), { session });
      await log(round, session, by, "auto-place", undefined, plan.placements.map(p => p.groupId + "/" + p.roomId).join(","));
    }
  }
  return plan;
}

// Grades follow the progress board's rules: the board sees every room, graders only rooms they case,
// and a grader sees an applicant's result only after casting their own vote (summarizeGrades).
const canSeeGrades = (user, room, viewerEmail) => user.role === "super_admin" ||
  Boolean(user.permissions?.canGrade && room && viewerEmail && room.casers.includes(lower(viewerEmail)));

async function groupDetail(round, groupId, user, viewerEmail) {
  const group = await Group.findOne({ ...scope(round), _id: groupId })
    .populate({ path: "members.applicationId", select: "fullName studentYear candidateType", match: { cycle: round.cycle } }).lean();
  if (!group) throw httpError(404, "Group not found in this round.");
  const [room, grades] = await Promise.all([
    group.roomId && Room.findOne({ ...scope(round), _id: group.roomId }).select("location notes casers").lean(),
    Evaluation.find({ ...scope(round), groupId: group._id }).select("applicationId evaluator result").lean()
  ]);
  const showGrades = canSeeGrades(user, room, viewerEmail);
  const members = group.members.map(member => {
    const application = member.applicationId;
    const votes = grades.filter(grade => application && sameId(grade.applicationId, application._id));
    const summary = summarizeGrades(votes, { viewerEmail, canSeeAll: user.role === "super_admin" });
    const grade = !summary.counts ? null : summary.split ? "Split decision" : summary.counts.Pass ? "Pass" : "Fail";
    return { applicationId: application?._id, name: application?.fullName || member.applicantName, year: application?.studentYear,
      track: application?.candidateType || group.candidateType, cancelled: member.status === "Cancelled",
      ...(showGrades ? { graded: summary.gradeCount > 0, grade, myDecision: summary.myDecision } : {}) };
  });
  const active = members.filter(member => !member.cancelled);
  return { id: group._id, name: group.groupId, cycle: round.cycle, time: group.timeSlotDisplay, notes: group.notes || "", room: room || null,
    members, gradesVisible: showGrades, total: active.length, graded: showGrades ? active.filter(member => member.graded).length : null,
    canEdit: user.role === "super_admin" && round.status !== "finalized" };
}

async function updateNotes(round, session, by, groupId, notes) {
  if (typeof notes !== "string" || notes.length > 2000) throw httpError(400, "Enter group notes of up to 2,000 characters.");
  const group = await groupById(round, groupId, session);
  group.notes = notes.trim();
  await group.save({ session });
  await log(round, session, by, "group-notes", undefined, String(group._id));
  return { notes: group.notes };
}

module.exports = { board, roomList, roomFields, saveRoom, deleteRoom, assignCasers, placeGroup, placementPlan, autoPlacement, groupDetail, updateNotes };
