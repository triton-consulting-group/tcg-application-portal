const Room = require("../models/Room");
const Group = require("../models/Group");
const Evaluation = require("../models/Evaluation");
const Application = require("../models/Application");
const config = require("../config/caseNightConfig");

// Rows for one round's CSV exports (G-16). Read-only: nothing here writes.
const scope = (round) => ({ cycle: round.cycle, roundId: round._id });
const sameId = (a, b) => String(a) === String(b);
const when = (value) => (value ? new Date(value).toISOString() : "");

const loadRooms = (round) => Room.find(scope(round)).sort({ timeSlot: 1, location: 1, _id: 1 }).lean();
const loadGroups = (round) => Group.find(scope(round)).sort({ timeSlot: 1, candidateType: 1, groupNumber: 1, _id: 1 }).lean();

// Same order as slotsFor in services/roomBoard.js: the round's own slots, the Case Night config, then group labels
function slotLabels(round, groups) {
  const fromRound = new Map((round.timeSlots || []).map((slot) => [slot.id, slot.label]));
  const fromConfig = round.kind === "case-night" ? config.slots : {};
  const fromGroups = new Map(groups.map((group) => [group.timeSlot, group.timeSlotDisplay]));
  return (slot) => fromRound.get(slot) || fromConfig[slot] || fromGroups.get(slot) || slot || "";
}

const roomNames = (rooms) => {
  const names = new Map(rooms.map((room) => [String(room._id), room.location || room.name]));
  return (roomId) => (roomId && names.get(String(roomId))) || "Unplaced";
};

async function roomRows(round) {
  const [rooms, groups] = await Promise.all([loadRooms(round), loadGroups(round)]);
  const label = slotLabels(round, groups);
  return {
    columns: ["Time Slot", "Location", "Capacity (groups)", "Groups Placed", "Casers", "Notes"],
    rows: rooms.map((room) => [
      label(room.timeSlot), room.location || room.name, room.capacity,
      groups.filter((group) => sameId(group.roomId, room._id)).length, room.casers.join("; "), room.notes
    ])
  };
}

async function groupRows(round) {
  const [rooms, groups] = await Promise.all([loadRooms(round), loadGroups(round)]);
  const label = slotLabels(round, groups);
  const roomName = roomNames(rooms);
  return {
    columns: ["Group", "Track", "Time Slot", "Room", "Applicant Name", "Email", "Member Status", "Assigned By", "Assigned At", "Group Notes"],
    rows: groups.flatMap((group) => {
      const base = [group.groupId, group.candidateType, label(group.timeSlot), roomName(group.roomId)];
      if (!group.members.length) return [[...base, "", "", "", "", "", group.notes]];
      return group.members.map((member) => [...base, member.applicantName, member.applicantEmail, member.status,
        member.assignedBy, when(member.assignedAt), group.notes]);
    })
  };
}

async function scheduleRows(round) {
  const [rooms, groups] = await Promise.all([loadRooms(round), loadGroups(round)]);
  const label = slotLabels(round, groups);
  const roomName = roomNames(rooms);
  const casers = new Map(rooms.map((room) => [String(room._id), room.casers.join("; ")]));
  const ordered = [...groups].sort((a, b) => String(a.timeSlot).localeCompare(String(b.timeSlot))
    || roomName(a.roomId).localeCompare(roomName(b.roomId)) || a.groupNumber - b.groupNumber);
  return {
    columns: ["Time Slot", "Location", "Group", "Track", "Members", "Casers"],
    rows: ordered.map((group) => [
      label(group.timeSlot), roomName(group.roomId), group.groupId, group.candidateType,
      group.members.filter((member) => member.status !== "Cancelled").map((member) => member.applicantName).join("; "),
      (group.roomId && casers.get(String(group.roomId))) || ""
    ])
  };
}

async function resultRows(round) {
  const [rooms, groups, evaluations] = await Promise.all([
    loadRooms(round), loadGroups(round), Evaluation.find(scope(round)).sort({ evaluator: 1 }).lean()
  ]);
  const roomName = roomNames(rooms);
  // Everyone in a group, plus anyone graded who has since left one, so no recorded grade is hidden
  const people = new Map();
  for (const group of groups) {
    for (const member of group.members.filter((m) => m.status !== "Cancelled")) {
      people.set(String(member.applicationId), { group, member });
    }
  }
  for (const evaluation of evaluations) {
    if (!people.has(String(evaluation.applicationId))) people.set(String(evaluation.applicationId), {});
  }
  const applications = await Application.find({ cycle: round.cycle, _id: { $in: [...people.keys()] } })
    .select("fullName email status statusHistory").lean();
  const byId = new Map(applications.map((app) => [String(app._id), app]));

  const rows = [];
  for (const [id, { group, member }] of people) {
    const app = byId.get(id);
    // The board's decision is the status-history entry written by finalization for this round
    const decision = (app?.statusHistory || []).filter((entry) => sameId(entry.roundId, round._id) && entry.decision).pop();
    const base = [app?.fullName || member?.applicantName || "", app?.email || member?.applicantEmail || "",
      group?.candidateType || "", group?.groupId || "", group ? roomName(group.roomId) : ""];
    const tail = [decision?.decision || "", app?.status || ""];
    const graded = evaluations.filter((evaluation) => sameId(evaluation.applicationId, id));
    if (!graded.length) rows.push([...base, "", "", "", "", "", ...tail]);
    for (const evaluation of graded) {
      rows.push([...base, evaluation.evaluator, evaluation.result, evaluation.notes,
        when(evaluation.updatedAt || evaluation.createdAt), evaluation.locked ? "Yes" : "No", ...tail]);
    }
  }
  return {
    columns: ["Applicant Name", "Email", "Track", "Group", "Room", "Grader", "Result", "Grader Notes", "Graded At",
      "Locked", "Board Decision", "Current Status"],
    rows
  };
}

module.exports = { roomRows, groupRows, scheduleRows, resultRows };
