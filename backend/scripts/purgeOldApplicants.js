// Admin-run retention cleanup: removes applications older than a cutoff date, plus the
// files and related records that hold the same applicants' data.
//
//   node scripts/purgeOldApplicants.js --before 2025-01-01                       (dry run, counts only)
//   node scripts/purgeOldApplicants.js --before 2025-01-01 --apply --confirm 42  (really delete)
//
// Output never includes names, emails or file names, only counts.

const path = require("path");
const fs = require("fs");

const FILE_FIELDS = ["resume", "transcript", "image"];
const DEFAULT_BATCH_SIZE = 100;
const ID_CHUNK = 500;

const USAGE = `Usage: node scripts/purgeOldApplicants.js --before <YYYY-MM-DD> [--apply --confirm <N>] [--skip-files]

  --before <date>   Select applications created before this date (UTC, required)
  --apply           Actually delete. Without it the script only prints counts (dry run)
  --confirm <N>     Required with --apply. Must equal the application count shown by the dry run
  --skip-files      Do not delete uploaded files (database records only)
  --help            Show this message`;

const parseArgs = (argv) => {
  const out = { help: false, before: null, apply: false, confirm: null, skipFiles: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") out.help = true;
    else if (arg === "--apply") out.apply = true;
    else if (arg === "--skip-files") out.skipFiles = true;
    else if (arg === "--before" || arg === "--confirm") {
      const value = argv[++i];
      if (value === undefined || value.startsWith("--")) throw new Error(`${arg} needs a value`);
      if (arg === "--before") out.before = value;
      else out.confirm = value;
    } else throw new Error(`Unknown argument: ${arg}`);
  }
  if (out.help) return out;

  if (!out.before) throw new Error("--before <YYYY-MM-DD> is required");
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(out.before);
  const date = m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : null;
  if (!date || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== out.before) {
    throw new Error("--before must be a real date in YYYY-MM-DD format");
  }
  if (date.getTime() > Date.now()) throw new Error("--before cannot be in the future");
  out.beforeDate = date;

  if (out.confirm !== null) {
    if (!/^\d+$/.test(out.confirm)) throw new Error("--confirm must be a whole number");
    if (!out.apply) throw new Error("--confirm only makes sense with --apply");
    out.confirm = Number(out.confirm);
  }
  if (out.apply && out.confirm === null) {
    throw new Error("--apply requires --confirm <N> (the application count from the dry run)");
  }
  return out;
};

// Same reduction the file-url route uses (middleware/fileAccess.js), plus local-disk detection.
// Kept local so --help and the tests do not load Firebase or the S3 config.
const toFileRef = (value) => {
  if (!value || typeof value !== "string") return null;
  if (value.includes("amazonaws.com/")) {
    // Location URLs from the upload library are percent-encoded; the object is stored under the decoded key
    const raw = value.split("amazonaws.com/")[1].replace(/^\/+/, "");
    try {
      return { kind: "s3", key: raw.split("/").map(decodeURIComponent).join("/") };
    } catch (e) {
      return { kind: "s3", key: null, error: "InvalidKey" }; // never guess: the application is kept
    }
  }
  if (value.startsWith("/uploads/")) return { kind: "local", key: value.replace(/^\/+/, "") };
  return { kind: "s3", key: value.replace(/^\/+/, "") };
};

const chunk = (arr, size) => {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
};

const sumOver = async (ids, fn) => {
  let total = 0;
  for (const part of chunk(ids, ID_CHUNK)) total += await fn(part);
  return total;
};

// A login record belongs to the person, not one application. Keep it when that email
// still has an application outside the purge (someone who applied again in a later cycle).
const purgeableUserEmails = async (Application, emails, ids) => {
  if (!emails.length) return [];
  const kept = await Application.distinct("email", { email: { $in: emails }, _id: { $nin: ids } });
  const keep = new Set(kept.map((e) => String(e).toLowerCase()));
  return emails.filter((e) => !keep.has(String(e).toLowerCase()));
};

// Read-only: finds what a purge would touch.
const planPurge = async ({ models, before }) => {
  const { Application, CaseGroupAssignment, CaseGroupBackup, CaseGroupEditLog, User } = models;
  const liveDocs = await Application.find(
    { createdAt: { $lt: before } },
    ["_id", "email", "createdAt", ...FILE_FIELDS].join(" ")
  ).lean();

  // Deleted records and pre-migration originals also contain applicant data.
  // Include their old file versions so erasure does not leave recovery copies.
  const recoveries = models.loadRecoveryApplications ? await models.loadRecoveryApplications(before) : [];
  const grouped = new Map();
  for (const doc of [...liveDocs, ...recoveries]) {
    const key = String(doc._id);
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(doc);
  }
  const docs = [...grouped.values()].map(versions => ({ ...versions[0], versions }));

  const applications = docs.map((d) => ({
    id: d._id,
    email: d.email,
    createdAt: d.createdAt,
    files: [...new Map(d.versions.flatMap(version => FILE_FIELDS.map(field => [field + ":" + version[field], { field, ref: toFileRef(version[field]) }]))).values()]
      .filter((f) => f.ref)
      .map((f) => ({ field: f.field, ...f.ref }))
  }));
  const ids = applications.map((a) => a.id);
  const emails = applications.map((a) => a.email);
  const times = applications.map((a) => new Date(a.createdAt).getTime());
  const userEmails = await purgeableUserEmails(Application, emails, ids);

  const counts = {
    applications: applications.length,
    files: applications.reduce((n, a) => n + a.files.length, 0),
    assignments: await sumOver(ids, (p) => CaseGroupAssignment.countDocuments({ applicationId: { $in: p } })),
    editLogs: await sumOver(ids, (p) => CaseGroupEditLog.countDocuments({ applicationId: { $in: p } })),
    backups: await sumOver(ids, (p) => CaseGroupBackup.countDocuments({ "assignments.applicationId": { $in: p } })),
    users: await sumOver(userEmails, (p) => User.countDocuments({ email: { $in: p }, role: "applicant" }))
  };
  return {
    before,
    applications,
    counts,
    oldest: times.length ? new Date(Math.min(...times)) : null,
    newest: times.length ? new Date(Math.max(...times)) : null
  };
};

const printPlan = (plan, log) => {
  const c = plan.counts;
  log(`Applications created before ${plan.before.toISOString().slice(0, 10)}: ${c.applications}`);
  if (plan.oldest) log(`  oldest createdAt: ${plan.oldest.toISOString()}  newest: ${plan.newest.toISOString()}`);
  log(`  referenced files (resume/transcript/image): ${c.files}`);
  log(`  case group assignments: ${c.assignments}`);
  log(`  case group edit log entries: ${c.editLogs}`);
  log(`  case group backups containing these applicants (entries removed, backup kept): ${c.backups}`);
  log(`  applicant login records (User, role applicant): ${c.users}`);
};

// Error code or name only, never message text (which can contain keys)
const safeReason = (e) => {
  const r = e && (e.code || e.name);
  return typeof r === "string" && /^[A-Za-z0-9_.-]{1,64}$/.test(r) ? r : "Unknown";
};

// Deletes batch by batch. An application whose file deletion failed is kept so it can be retried.
const executePurge = async ({
  models, plan, deleteFile, log = () => {}, batchSize = DEFAULT_BATCH_SIZE, skipFiles = false
}) => {
  const { Application, CaseGroupAssignment, CaseGroupBackup, CaseGroupEditLog, User } = models;
  const result = {
    applicationsDeleted: 0, recoveryCopiesDeleted: 0, applicationsKept: 0, filesDeleted: 0, filesFailed: 0, filesSkipped: 0,
    assignmentsDeleted: 0, editLogsDeleted: 0, backupsUpdated: 0, usersDeleted: 0, batchErrors: 0,
    failureReasons: {}
  };
  const batches = chunk(plan.applications, batchSize);

  for (let b = 0; b < batches.length; b++) {
    const batch = batches[b];
    const deletable = [];

    for (const app of batch) {
      let ok = true;
      for (const file of app.files) {
        if (skipFiles) { result.filesSkipped++; continue; }
        let deleted = false;
        let reason = "Unknown";
        if (file.error) reason = file.error;
        else {
          try { deleted = (await deleteFile(file)) === true; } catch (e) { reason = safeReason(e); }
        }
        if (deleted) result.filesDeleted++;
        else {
          result.filesFailed++;
          result.failureReasons[reason] = (result.failureReasons[reason] || 0) + 1;
          ok = false;
        }
      }
      if (ok) deletable.push(app);
      else result.applicationsKept++;
    }

    if (deletable.length) {
      const ids = deletable.map((a) => a.id);
      try {
        const emails = await purgeableUserEmails(Application, deletable.map((a) => a.email), ids);
        const a = await CaseGroupAssignment.deleteMany({ applicationId: { $in: ids } });
        result.assignmentsDeleted += a.deletedCount || 0;
        const e = await CaseGroupEditLog.deleteMany({ applicationId: { $in: ids } });
        result.editLogsDeleted += e.deletedCount || 0;
        const k = await CaseGroupBackup.updateMany(
          { "assignments.applicationId": { $in: ids } },
          { $pull: { assignments: { applicationId: { $in: ids } } } }
        );
        result.backupsUpdated += k.modifiedCount || 0;
        if (models.purgeRecruitmentData) {
          const cleaned = await models.purgeRecruitmentData(ids);
          result.recoveryCopiesDeleted += cleaned?.recoveryCopiesDeleted || 0;
        }
        const u = await User.deleteMany({ email: { $in: emails }, role: "applicant" });
        result.usersDeleted += u.deletedCount || 0;
        const d = await Application.deleteMany({ _id: { $in: ids } });
        result.applicationsDeleted += d.deletedCount || 0;
      } catch (err) {
        // Related records may be partly gone; the applications stay so a rerun finishes the job
        result.batchErrors++;
        result.applicationsKept += deletable.length;
      }
    }
    log(`Batch ${b + 1}/${batches.length} done (${result.applicationsDeleted} applications deleted so far)`);
  }
  result.failed = result.filesFailed > 0 || result.batchErrors > 0 || result.applicationsKept > 0;
  return result;
};

const printSummary = (r, log) => {
  log("Summary (counts only):");
  log(`  applications deleted: ${r.applicationsDeleted}`);
  log(`  recovery copies deleted: ${r.recoveryCopiesDeleted || 0}`);
  log(`  applications kept because of a failure (rerun to retry): ${r.applicationsKept}`);
  log(`  files deleted: ${r.filesDeleted}, failed: ${r.filesFailed}, skipped: ${r.filesSkipped}`);
  const reasons = Object.entries(r.failureReasons || {}).map(([k, v]) => `${k}=${v}`).join(", ");
  if (reasons) log(`  file delete failures by reason: ${reasons}`);
  log(`  case group assignments deleted: ${r.assignmentsDeleted}`);
  log(`  case group edit log entries deleted: ${r.editLogsDeleted}`);
  log(`  case group backups edited: ${r.backupsUpdated}`);
  log(`  applicant login records deleted: ${r.usersDeleted}`);
  log(`  batches with database errors: ${r.batchErrors}`);
};

// Real deleter used by main: S3 through the shared helper, or the local uploads/ folder.
const makeDeleteFile = () => {
  const { s3Client, S3_CONFIG } = require("../config/s3Config");
  const { DeleteObjectCommand } = require("@aws-sdk/client-s3");
  return async (file) => {
    if (file.kind === "local") {
      try {
        await fs.promises.unlink(path.join(__dirname, "..", "uploads", path.basename(file.key)));
        return true;
      } catch (e) {
        return e.code === "ENOENT";
      }
    }
    if (!s3Client) throw Object.assign(new Error("S3 is not configured"), { code: "S3NotConfigured" });
    // Call S3 directly so only the error code reaches the summary; the error message can contain the key
    try {
      await s3Client.send(new DeleteObjectCommand({ Bucket: S3_CONFIG.bucketName, Key: file.key }));
      return true;
    } catch (err) {
      throw Object.assign(new Error("s3 delete failed"), { code: safeReason(err) });
    }
  };
};

const main = async (argv = process.argv.slice(2)) => {
  let args;
  try {
    args = parseArgs(argv);
  } catch (err) {
    console.error(`Error: ${err.message}\n\n${USAGE}`);
    return 1;
  }
  if (args.help) { console.log(USAGE); return 0; }

  require("dotenv").config();
  const mongoose = require("mongoose");
  const models = {
    Application: require("../models/Application"),
    CaseGroupAssignment: require("../models/CaseGroupAssignment"),
    CaseGroupBackup: require("../models/CaseGroupBackup"),
    CaseGroupEditLog: require("../models/CaseGroupEditLog"),
    User: require("../models/User")
  };
  models.purgeRecruitmentData = ids => require("../services/applicantCleanup").purgeRecruitmentData(ids);
  models.loadRecoveryApplications = async before => {
    const [archives, originals] = await Promise.all([
      require("../models/DeletedApplication").find({ "application.createdAt": { $lt: before } }).select("application").lean(),
      mongoose.connection.db.collection("application_cycle_backups").find({ "original.createdAt": { $lt: before } }).toArray()
    ]);
    const versions = [...archives.map(row => row.application), ...originals.map(row => row.original)].filter(row => row?._id);
    // A stale recovery snapshot must never select a newer live application.
    const newer = await models.Application.distinct("_id", { _id: { $in: versions.map(row => row._id) }, createdAt: { $gte: before } });
    const keep = new Set(newer.map(String));
    return versions.filter(row => !keep.has(String(row._id)));
  };
  if (!process.env.MONGO_URI) { console.error("Error: MONGO_URI is not set"); return 1; }

  try {
    await mongoose.connect(process.env.MONGO_URI);
    const plan = await planPurge({ models, before: args.beforeDate });
    printPlan(plan, console.log);

    if (!args.apply) {
      console.log("\nDRY RUN: nothing was deleted. To delete, rerun with:");
      console.log(`  --apply --confirm ${plan.counts.applications}`);
      return 0;
    }
    if (args.confirm !== plan.counts.applications) {
      console.error(`\nError: --confirm ${args.confirm} does not match the ${plan.counts.applications} applications found. Nothing was deleted.`);
      return 1;
    }
    if (plan.counts.applications === 0) { console.log("Nothing to delete."); return 0; }

    const deleteFile = args.skipFiles ? async () => true : makeDeleteFile();
    const result = await executePurge({
      models, plan, deleteFile, log: console.log, skipFiles: args.skipFiles
    });
    printSummary(result, console.log);
    if (plan.counts.backups) {
      console.log("Note: backups only had these applicants' entries removed; review them if the board needs more.");
    }
    return result.failed ? 1 : 0;
  } catch (err) {
    console.error(`Error: ${err.message}`);
    return 1;
  } finally {
    try { await mongoose.disconnect(); } catch (e) { /* ignore */ }
  }
};

module.exports = { parseArgs, planPurge, executePurge, printPlan, printSummary, toFileRef, makeDeleteFile, main, USAGE };

if (require.main === module) {
  main().then((code) => process.exit(code));
}
