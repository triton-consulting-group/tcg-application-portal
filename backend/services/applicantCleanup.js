const mongoose = require("mongoose");
const fs = require("fs/promises");
const path = require("path");
const Application = require("../models/Application");
const Group = require("../models/Group");
const Evaluation = require("../models/Evaluation");
const Round = require("../models/RecruitmentRound");
const Assignment = require("../models/CaseGroupAssignment");
const Backup = require("../models/CaseGroupBackup");
const EditLog = require("../models/CaseGroupEditLog");
const Deleted = require("../models/DeletedApplication");
const Cleanup = require("../models/ApplicantFileCleanup");
const { toFileKey } = require("../middleware/fileAccess");
const { withAuditTransaction, recordAudit } = require("./auditLog");
const { httpError } = require("./recruitmentRounds");

// Shared by single-app deletion and the owner-run retention operation. AuditLog
// is intentionally retained: it contains identifiers, never essays or comments.
async function purgeRecruitmentData(ids, { session, db = mongoose.connection.db, includeArchives = true } = {}) {
  const options = session ? { session } : {};
  await Group.updateMany({ "members.applicationId": { $in: ids } }, { $pull: { members: { applicationId: { $in: ids } } } }, options);
  await Evaluation.deleteMany({ applicationId: { $in: ids } }, options);
  await Backup.updateMany({ "groups.members.applicationId": { $in: ids } }, { $pull: { "groups.$[].members": { applicationId: { $in: ids } } } }, options);
  let recoveryCopiesDeleted = 0;
  if (includeArchives) {
    const archived = await Deleted.deleteMany({ "application._id": { $in: ids } }, options);
    const originals = await db.collection("application_cycle_backups").deleteMany({ _id: { $in: ids } }, options);
    recoveryCopiesDeleted = archived.deletedCount + originals.deletedCount;
    await Cleanup.deleteMany({ applicationId: { $in: ids } }, options);
  }
  return { recoveryCopiesDeleted };
}

async function deleteApplicant(id, cycle, actor) {
  const result = await withAuditTransaction(async session => {
    const app = await Application.findOne({ _id: id, cycle }).session(session).lean();
    if (!app) throw httpError(404, "Application not found in this cycle.");
    const groups = await Group.find({ cycle, "members.applicationId": app._id }).session(session).lean();
    const rounds = [...new Set(groups.map(g => String(g.roundId)))];
    if (rounds.length) {
      const locked = await Round.updateMany({ _id: { $in: rounds }, status: { $ne: "finalized" } }, { $inc: { revision: 1 } }, { session });
      if (locked.matchedCount !== rounds.length) throw httpError(409, "A finalized round references this applicant. Use the retention or recovery procedure.");
    }
    if (await Evaluation.exists({ applicationId: app._id }).session(session)) throw httpError(409, "This applicant has evaluations. Resolve the round before deleting their application.");
    const assignments = await Assignment.find({ applicationId: app._id }).session(session).lean();
    // Recovery archives are private and removed by the same retention operation.
    await Deleted.create([{ application: app, caseGroupAssignments: assignments, deletedBy: actor }], { session });
    await purgeRecruitmentData([app._id], { session, includeArchives: false });
    await Assignment.deleteMany({ applicationId: app._id }, { session });
    await Backup.updateMany({ "assignments.applicationId": app._id }, { $pull: { assignments: { applicationId: app._id } } }, { session });
    await EditLog.create([{ action: "remove", cycle, applicationId: app._id, by: actor }], { session });
    await Application.deleteOne({ _id: app._id, cycle }, { session });
    const files = [app.resume, app.transcript, app.image].filter(value => typeof value === "string" && value);
    const [job] = await Cleanup.create([{ applicationId: app._id, cycle, files }], { session });
    await recordAudit({ action: "application.deleted", actor, target: String(app._id), applicationId: app._id, cycle }, session);
    return { jobId: job._id };
  });
  // The outbox survives a restart or a failed S3 request; database deletion does
  // not lose the file keys that are still waiting to be removed.
  processFileCleanup(result.jobId).catch(error => console.error("File cleanup pending:", error.code || error.name));
  return { deleted: true, fileCleanupPending: true };
}

async function processFileCleanup(jobId) {
  const now = new Date();
  const job = await Cleanup.findOneAndUpdate({ _id: jobId, $or: [{ processingUntil: { $exists: false } }, { processingUntil: { $lt: now } }] },
    { $set: { processingUntil: new Date(+now + 60000) }, $inc: { attempts: 1 } }, { new: true });
  if (!job) return;
  try {
    for (const value of job.files) {
      // A file still referenced by another application belongs to that record.
      if (await Application.exists({ $or: ["resume", "transcript", "image"].map(field => ({ [field]: value })) })) continue;
      const key = toFileKey(value);
      if (!key) throw Object.assign(new Error("Invalid file reference"), { code: "InvalidFileKey" });
      if (key.startsWith("uploads/")) {
        const uploadRoot = path.resolve("uploads");
        const target = path.resolve(uploadRoot, path.basename(key));
        if (!target.startsWith(uploadRoot + path.sep)) throw new Error("Invalid local file path");
        try { await fs.unlink(target); } catch (error) { if (error.code !== "ENOENT") throw error; }
      } else if (!await require("../config/s3Config").deleteFile(key)) {
        throw Object.assign(new Error("Storage deletion failed"), { code: "StorageDeleteFailed" });
      }
    }
    await Cleanup.deleteOne({ _id: job._id });
  } catch (error) {
    await Cleanup.updateOne({ _id: job._id }, { $set: { lastError: error.code || error.name }, $unset: { processingUntil: "" } });
  }
}

function startFileCleanupOnConnect() {
  const start = () => {
    const tick = async () => {
      try { for (const job of await Cleanup.find({}).select("_id").limit(10).lean()) await processFileCleanup(job._id); }
      catch (error) { console.error("File cleanup retry failed:", error.code || error.name); }
    };
    tick();
    setInterval(tick, 60000).unref();
  };
  if (mongoose.connection.readyState === 1) start();
  else mongoose.connection.once("connected", start);
}

module.exports = { deleteApplicant, purgeRecruitmentData, processFileCleanup, startFileCleanupOnConnect };
