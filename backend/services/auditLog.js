const crypto = require("crypto");
const mongoose = require("mongoose");
const AuditLog = require("../models/AuditLog");

async function recordAudit(event, session) {
  await AuditLog.create([event], { session });
}

function recordStatusChanges(changes, round, actor, session) {
  const events = changes.map((change) => ({
    action: "application.status", actor, target: change.applicationId, applicationId: change.applicationId,
    cycle: round.cycle, roundId: round._id, previous: change.from, current: change.to
  }));
  return AuditLog.insertMany(events, { session, ordered: true });
}

// A failed audit write rolls back the corresponding administrative change.
function withAuditTransaction(work) {
  return mongoose.connection.transaction(work);
}

function fileReference(key) {
  return crypto.createHash("sha256").update(key).digest("hex");
}

module.exports = { recordAudit, recordStatusChanges, withAuditTransaction, fileReference };
