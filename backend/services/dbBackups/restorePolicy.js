const { serializeRecord } = require("./format");

// These records carry authority, audit history or recruitment locks. They must
// go through their dedicated services, or the offline disaster-recovery process.
const PROTECTED = new Set([
  "auditlogs", "admins", "adminmanagementguards", "portalsettings", "users",
  "recruitmentrounds", "groups", "rooms", "evaluations", "grades",
  "casegroupassignments", "casegroupbackups", "casegroupeditlogs",
  "deletedapplications", "applicantfilecleanups", "application_cycle_backups"
]);
const conflict = message => Object.assign(new Error(message), { status: 409 });

function assertRestorableCollection(name) {
  if (PROTECTED.has(name.toLowerCase())) {
    throw conflict("This record is protected. Use its management workflow or the offline recovery procedure.");
  }
}

async function guardApplicationRestore(db, id, live, next, session) {
  if (live && next && ["email", "cycle"].some(field =>
    serializeRecord({ value: live[field] }) !== serializeRecord({ value: next[field] }))) {
    throw conflict("Restoring an application cannot change its owner or recruitment cycle.");
  }
  const options = { session };
  const groups = await db.collection("groups").find({ "members.applicationId": id }, options).toArray();
  const roundIds = [...new Map(groups.map(group => [String(group.roundId), group.roundId])).values()];
  if (roundIds.length) {
    const result = await db.collection("recruitmentrounds").updateMany(
      { _id: { $in: roundIds }, status: { $ne: "finalized" } }, { $inc: { revision: 1 } }, options
    );
    if (result.matchedCount !== roundIds.length) throw conflict("A finalized round protects this application.");
  }
  if (await db.collection("evaluations").findOne({ applicationId: id }, options)) {
    throw conflict("Evaluations protect this application. Use the round recovery procedure.");
  }
}

module.exports = { assertRestorableCollection, guardApplicationRestore };
