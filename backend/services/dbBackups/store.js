// Storage for backups and their bookkeeping, all in the backups database (tcg_backups):
//   db_backups       encrypted backups (expire after RETENTION_DAYS)
//   db_backup_manifests  one sha256 fingerprint per backed-up record (same lifetime as backups)
//   backup_settings  the nightly schedule (single document)
//   backup_jobs      requested/running/finished backup runs
//   backup_activity  audit log of who did what (schedule changes, downloads, restores, undos)
const { ObjectId } = require("mongoose").mongo;
const { DEFAULT_BACKUP_DB, BACKUP_COLLECTION, RETENTION_DAYS } = require("./format");

const MANIFEST_COLLECTION = "db_backup_manifests";
const SETTINGS_COLLECTION = "backup_settings";
const JOBS_COLLECTION = "backup_jobs";
const ACTIVITY_COLLECTION = "backup_activity";
const SETTINGS_ID = "schedule";
const JOB_TTL_DAYS = 90;
const ACTIVITY_TTL_DAYS = 90;
const DAY_SECONDS = 24 * 60 * 60;
// Offsite disaster recovery is scheduled by portal-backups.yml. Portal snapshots
// remain available manually; a super admin can explicitly enable this schedule.
const DEFAULT_SETTINGS = { enabled: false, timeOfDay: "02:00", timeZone: "America/Los_Angeles" };
const TIME_OF_DAY = /^([01]\d|2[0-3]):[0-5]\d$/;
const JOB_KINDS = ["nightly", "manual", "scheduled"];

const backupDbName = (env = process.env) => env.BACKUP_DB_NAME || DEFAULT_BACKUP_DB;

// The backups database on the same cluster, through the app's existing connection
const getBackupDb = (connection, env = process.env) => connection.getClient().db(backupDbName(env));

const collections = (db) => ({
  backups: db.collection(BACKUP_COLLECTION),
  manifests: db.collection(MANIFEST_COLLECTION),
  settings: db.collection(SETTINGS_COLLECTION),
  jobs: db.collection(JOBS_COLLECTION),
  activity: db.collection(ACTIVITY_COLLECTION),
});

// findOneAndUpdate returns { value } on driver 5 and the document itself on driver 6
const unwrap = (result) =>
  result && typeof result === "object" && "ok" in result && "value" in result ? result.value : result;

const toObjectId = (id) => {
  if (id instanceof ObjectId) return id;
  if (typeof id !== "string" || !ObjectId.isValid(id) || id.length !== 24) return null;
  return new ObjectId(id);
};

const ensureIndexes = async (db) => {
  const { backups, manifests, jobs, activity } = collections(db);
  await Promise.all([
    backups.createIndex({ createdAt: 1 }, { name: "createdAt_ttl", expireAfterSeconds: RETENTION_DAYS * DAY_SECONDS }),
    manifests.createIndex({ backupId: 1, c: 1, id: 1 }, { name: "backup_record", unique: true }),
    manifests.createIndex({ createdAt: 1 }, { name: "createdAt_ttl", expireAfterSeconds: RETENTION_DAYS * DAY_SECONDS }),
    jobs.createIndex({ status: 1, runAt: 1 }, { name: "status_runAt" }),
    jobs.createIndex(
      { dedupeKey: 1 },
      { name: "dedupeKey_unique", unique: true, partialFilterExpression: { dedupeKey: { $type: "string" } } }
    ),
    jobs.createIndex({ createdAt: 1 }, { name: "createdAt_ttl", expireAfterSeconds: JOB_TTL_DAYS * DAY_SECONDS }),
    activity.createIndex({ at: 1 }, { name: "at_ttl", expireAfterSeconds: ACTIVITY_TTL_DAYS * DAY_SECONDS }),
  ]);
};

// ---- settings ----

const getSettings = async (db) => {
  const stored = await collections(db).settings.findOne({ _id: SETTINGS_ID });
  const { _id, ...rest } = stored || {};
  return { ...DEFAULT_SETTINGS, ...rest };
};

// Returns a list of problems with a settings change (empty when valid)
const validateSettings = (changes) => {
  const errors = [];
  if (changes.enabled !== undefined && typeof changes.enabled !== "boolean") {
    errors.push("enabled must be true or false");
  }
  if (changes.timeOfDay !== undefined && !TIME_OF_DAY.test(changes.timeOfDay)) {
    errors.push("timeOfDay must be HH:MM in 24-hour time");
  }
  if (changes.enabled === undefined && changes.timeOfDay === undefined) {
    errors.push("Nothing to change");
  }
  return errors;
};

const updateSettings = async (db, changes, by, now = new Date()) => {
  const errors = validateSettings(changes);
  if (errors.length) throw Object.assign(new Error(errors.join("; ")), { status: 400 });
  const set = { updatedBy: by, updatedAt: now };
  if (changes.enabled !== undefined) set.enabled = changes.enabled;
  if (changes.timeOfDay !== undefined) set.timeOfDay = changes.timeOfDay;
  await collections(db).settings.updateOne({ _id: SETTINGS_ID }, { $set: set }, { upsert: true });
  return getSettings(db);
};

// ---- activity log ----

const logActivity = (db, { action, by, details = {}, at = new Date(), ...extra }) =>
  collections(db).activity.insertOne({ action, by, at, details, ...extra });

const listActivity = (db, limit = 100) =>
  collections(db).activity.find({}, { projection: { previous: 0, "records.previous": 0 } }).sort({ at: -1 }).limit(limit).toArray();

const getActivity = (db, id) => {
  const _id = toObjectId(id);
  return _id ? collections(db).activity.findOne({ _id }) : null;
};

// Claims a restore for undoing; false if it was already undone (or is being undone right now)
const markUndone = async (db, activityId, by, now = new Date()) => {
  const { modifiedCount } = await collections(db).activity.updateOne(
    { _id: activityId, action: "restore", undoneAt: { $exists: false } },
    { $set: { undoneAt: now, undoneBy: by } }
  );
  return modifiedCount === 1;
};

// Releases a claim when the undo itself failed
const unmarkUndone = (db, activityId) =>
  collections(db).activity.updateOne({ _id: activityId }, { $unset: { undoneAt: "", undoneBy: "" } });

// ---- backups ----

const BACKUP_SUMMARY = { data: 0, manifest: 0 };

// Stores a backup and its fingerprints. Fingerprints live in their own collection (one document per
// record) so no backup document can outgrow MongoDB's 16 MB limit however many records there are.
const insertBackup = async (db, doc, manifest = []) => {
  const { backups, manifests } = collections(db);
  const { insertedId } = await backups.insertOne(doc);
  try {
    for (let i = 0; i < manifest.length; i += 1000) {
      await manifests.insertMany(
        manifest.slice(i, i + 1000).map((m) => ({ backupId: insertedId, ...m, createdAt: doc.createdAt })),
        { ordered: false }
      );
    }
  } catch (err) {
    // A backup without its fingerprints can't be restored from, so don't keep half of it
    await backups.deleteOne({ _id: insertedId });
    await manifests.deleteMany({ backupId: insertedId });
    throw err;
  }
  return insertedId;
};

const listBackups = (db) =>
  collections(db).backups.find({}, { projection: BACKUP_SUMMARY }).sort({ createdAt: -1 }).toArray();

const getBackupSummary = (db, id) => {
  const _id = toObjectId(id);
  return _id ? collections(db).backups.findOne({ _id }, { projection: BACKUP_SUMMARY }) : null;
};

const getBackupData = (db, id) => {
  const _id = toObjectId(id);
  return _id ? collections(db).backups.findOne({ _id }, { projection: { manifest: 0 } }) : null;
};

// The fingerprint of one record of a backup, or null when the backup doesn't contain it.
// Backups made before fingerprints moved to their own collection kept them inside the backup.
const getManifestHash = async (db, backupId, collection, id) => {
  const _id = toObjectId(backupId);
  if (!_id || typeof collection !== "string" || typeof id !== "string") return null;
  const entry = await collections(db).manifests.findOne({ backupId: _id, c: collection, id });
  if (entry) return entry.h;
  const doc = await collections(db).backups.findOne(
    { _id },
    { projection: { manifest: { $elemMatch: { c: collection, id } } } }
  );
  return doc && doc.manifest && doc.manifest[0] ? doc.manifest[0].h : null;
};

const latestBackup = (db) =>
  collections(db).backups.findOne({}, { projection: BACKUP_SUMMARY, sort: { createdAt: -1 } });

// ---- jobs ----

// Creates a job; returns null when a job with the same dedupeKey already exists
const createJob = async (db, { kind, runAt, requestedBy = null, note = "", dedupeKey }, now = new Date()) => {
  if (!JOB_KINDS.includes(kind)) throw new Error(`Unknown job kind: ${kind}`);
  const job = { kind, runAt, status: "pending", requestedBy, note, createdAt: now };
  if (dedupeKey) job.dedupeKey = dedupeKey;
  try {
    const { insertedId } = await collections(db).jobs.insertOne(job);
    return { _id: insertedId, ...job };
  } catch (err) {
    if (err.code === 11000) return null;
    throw err;
  }
};

// Atomically takes the oldest due pending job, so only one server instance runs it
const claimDueJob = async (db, workerId, now = new Date()) =>
  unwrap(
    await collections(db).jobs.findOneAndUpdate(
      { status: "pending", runAt: { $lte: now } },
      { $set: { status: "running", startedAt: now, workerId } },
      { sort: { runAt: 1 }, returnDocument: "after" }
    )
  );

const finishJob = (db, jobId, { status, error = null, backupId = null }, now = new Date()) =>
  collections(db).jobs.updateOne(
    { _id: jobId, status: "running" },
    { $set: { status, error, backupId, finishedAt: now } }
  );

// Jobs left "running" by a crashed or restarted server
const failStaleJobs = async (db, staleMs, now = new Date()) => {
  const { modifiedCount } = await collections(db).jobs.updateMany(
    { status: "running", startedAt: { $lt: new Date(now.getTime() - staleMs) } },
    { $set: { status: "failed", error: "Interrupted (server restarted or timed out)", finishedAt: now } }
  );
  return modifiedCount;
};

// Cancels a pending job; returns true if it was still pending
const cancelJob = async (db, id, by, now = new Date()) => {
  const _id = toObjectId(id);
  if (!_id) return false;
  const { modifiedCount } = await collections(db).jobs.updateOne(
    { _id, status: "pending" },
    { $set: { status: "canceled", canceledBy: by, finishedAt: now } }
  );
  return modifiedCount === 1;
};

const getJob = (db, id) => {
  const _id = toObjectId(id);
  return _id ? collections(db).jobs.findOne({ _id }) : null;
};

const listJobs = (db, limit = 50) =>
  collections(db).jobs.find({}).sort({ createdAt: -1 }).limit(limit).toArray();

const runningJob = (db) => collections(db).jobs.findOne({ status: "running" });

module.exports = {
  MANIFEST_COLLECTION,
  SETTINGS_COLLECTION,
  JOBS_COLLECTION,
  ACTIVITY_COLLECTION,
  DEFAULT_SETTINGS,
  JOB_KINDS,
  backupDbName,
  getBackupDb,
  collections,
  unwrap,
  toObjectId,
  ensureIndexes,
  getSettings,
  validateSettings,
  updateSettings,
  logActivity,
  listActivity,
  getActivity,
  markUndone,
  unmarkUndone,
  insertBackup,
  listBackups,
  getBackupSummary,
  getBackupData,
  getManifestHash,
  latestBackup,
  createJob,
  claimDueJob,
  finishJob,
  failStaleJobs,
  cancelJob,
  getJob,
  listJobs,
  runningJob,
};
