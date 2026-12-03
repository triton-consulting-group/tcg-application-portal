const mongoose = require("mongoose");

const actions = [
  "evaluation.saved", "application.status", "comment.added", "comment.removed",
  "admin.created", "admin.updated", "admin.deactivated", "applications.exported",
  "groups.exported", "file.link", "application.deleted", "backup.restored", "backup.restore-undone"
];

const AuditLogSchema = new mongoose.Schema({
  action: { type: String, required: true, enum: actions },
  actor: { type: String, required: true, lowercase: true, trim: true },
  actorUid: String,
  target: { type: String, required: true },
  cycle: String,
  roundId: mongoose.Schema.Types.ObjectId,
  applicationId: mongoose.Schema.Types.ObjectId,
  previous: String,
  current: String,
  notesChanged: Boolean,
  changedFields: { type: [String], default: undefined },
  permissions: { type: Map, of: Boolean },
  active: Boolean,
  count: Number,
  resourceIds: { type: [mongoose.Schema.Types.ObjectId], default: undefined },
  at: { type: Date, default: Date.now, required: true }
}, { strict: "throw", versionKey: false });

AuditLogSchema.index({ action: 1, target: 1, at: -1 });

function rejectMutation() {
  throw new Error("Audit entries are append-only.");
}
AuditLogSchema.pre("save", function () {
  if (!this.isNew) rejectMutation();
});
AuditLogSchema.pre(["updateOne", "updateMany", "findOneAndUpdate", "replaceOne", "findOneAndReplace",
  "deleteMany", "findOneAndDelete", "findOneAndRemove"], rejectMutation);
AuditLogSchema.pre("deleteOne", { document: true, query: true }, rejectMutation);
// Mongoose 7's bulkWrite does not invoke individual operation middleware.
AuditLogSchema.statics.bulkWrite = rejectMutation;

module.exports = mongoose.model("AuditLog", AuditLogSchema);
