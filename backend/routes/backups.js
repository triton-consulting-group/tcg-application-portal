// Super-admin API for database backups: schedule, manual/one-off runs, listing and download.
// Backups are encrypted to a public key; the server can never decrypt them (see docs/DATABASE_BACKUPS.md).
const express = require("express");
const mongoose = require("mongoose");
const { requireAdminAuth, superAdminOnly } = require("../middleware/adminPermissions");
const { generalApiLimiter } = require("../middleware/rateLimiter");
const store = require("../services/dbBackups/store");
const { nextNightlyRun } = require("../services/dbBackups/scheduler");
const dbBackups = require("../services/dbBackups");
const {
  recipientError,
  RETENTION_DAYS,
  isCollectionName,
  serializeRecord,
  parseRecord,
  sha256,
  parseIdKey,
} = require("../services/dbBackups/format");
const restore = require("../services/dbBackups/restore");
const { encryptForRecipient } = require("../services/dbBackups/crypto");

const DAY_MS = 24 * 60 * 60 * 1000;
// A nightly backup older than this means at least one night was missed
const STALE_AFTER_MS = 26 * 60 * 60 * 1000;
const MAX_SCHEDULE_AHEAD_DAYS = 30;
const MAX_NOTE_LENGTH = 200;

const httpError = (status, message) => Object.assign(new Error(message), { status });

const noStore = (req, res, next) => {
  res.set("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
  res.set("Pragma", "no-cache");
  res.set("Expires", "0");
  next();
};

const withExpiry = (backup) =>
  backup && { ...backup, expiresAt: new Date(new Date(backup.createdAt).getTime() + RETENTION_DAYS * DAY_MS) };

// Returns { runAt, note } for a new job request, or throws a 400
const parseJobRequest = (body = {}, now = new Date()) => {
  const note = body.note === undefined || body.note === null ? "" : body.note;
  if (typeof note !== "string" || note.length > MAX_NOTE_LENGTH) {
    throw httpError(400, `Note must be text of at most ${MAX_NOTE_LENGTH} characters.`);
  }
  if (body.runAt === undefined || body.runAt === null || body.runAt === "") return { runAt: null, note: note.trim() };
  const runAt = new Date(body.runAt);
  if (typeof body.runAt !== "string" || Number.isNaN(runAt.getTime())) {
    throw httpError(400, "runAt must be a date and time.");
  }
  if (runAt.getTime() < now.getTime() - 60 * 1000) throw httpError(400, "That time has already passed.");
  if (runAt.getTime() > now.getTime() + MAX_SCHEDULE_AHEAD_DAYS * DAY_MS) {
    throw httpError(400, `Backups can be scheduled at most ${MAX_SCHEDULE_AHEAD_DAYS} days ahead.`);
  }
  return { runAt, note: note.trim() };
};

// Any app collection can be restored (super admins only); system collections never
const restorableCollection = (name) => {
  if (!isCollectionName(name)) throw httpError(400, "That isn't a valid kind of record.");
  return name;
};

// A collection the app no longer uses (e.g. replaced by new models) must not be revived by a restore
const liveCollection = async (appDb, name) => {
  const [exists] = await appDb.listCollections({ name }, { nameOnly: true }).toArray();
  if (!exists) throw httpError(409, "The app no longer stores this kind of record, so it can't be restored.");
  return appDb.collection(name);
};

// A record's _id from its key (ObjectId hex, or the canonical JSON of any other id type)
const recordId = (key) => {
  const _id = parseIdKey(key);
  if (_id === undefined) throw httpError(400, "Invalid record id.");
  return _id;
};

const createBackupsRouter = ({
  getDb = () => store.getBackupDb(mongoose.connection),
  getAppDb = () => mongoose.connection.db,
  getScheduler = dbBackups.getScheduler,
  env = process.env,
} = {}) => {
  const router = express.Router();
  router.use(requireAdminAuth, superAdminOnly("Only super admins can manage backups."), generalApiLimiter, noStore);

  const route = (handler) => (req, res, next) => Promise.resolve(handler(req, res)).catch(next);
  const by = (req) => req.admin.email;

  router.get(
    "/status",
    route(async (req, res) => {
      const db = getDb();
      const now = new Date();
      const [settings, last, running] = await Promise.all([
        store.getSettings(db),
        store.latestBackup(db),
        store.runningJob(db),
      ]);
      res.json({
        configured: !recipientError(env.BACKUP_ENCRYPTION_PUBLIC_KEY),
        schedulerRunning: Boolean(getScheduler()),
        settings,
        nextRun: nextNightlyRun(settings, now),
        lastBackup: withExpiry(last),
        runningJob: running,
        stale: settings.enabled && (!last || now - new Date(last.createdAt) > STALE_AFTER_MS),
        retentionDays: RETENTION_DAYS,
      });
    })
  );

  router.get("/settings", route(async (req, res) => res.json(await store.getSettings(getDb()))));

  router.put(
    "/settings",
    route(async (req, res) => {
      const db = getDb();
      const changes = { enabled: req.body?.enabled, timeOfDay: req.body?.timeOfDay };
      const settings = await store.updateSettings(db, changes, by(req));
      await store.logActivity(db, { action: "settings-changed", by: by(req), details: changes });
      res.json(settings);
    })
  );

  router.get("/jobs", route(async (req, res) => res.json(await store.listJobs(getDb()))));

  router.post(
    "/jobs",
    route(async (req, res) => {
      const scheduler = getScheduler();
      if (!scheduler) throw httpError(503, "Backups aren't set up on this server (no public key configured).");
      const db = getDb();
      const { runAt, note } = parseJobRequest(req.body);
      const kind = runAt ? "scheduled" : "manual";
      const job = await store.createJob(db, { kind, runAt: runAt || new Date(), requestedBy: by(req), note });
      await store.logActivity(db, {
        action: "backup-requested",
        by: by(req),
        details: { jobId: job._id, kind, runAt: job.runAt, note },
      });
      // Run "back up now" straight away instead of waiting for the next minute's tick
      if (kind === "manual") scheduler.tick();
      res.status(201).json(job);
    })
  );

  router.delete(
    "/jobs/:id",
    route(async (req, res) => {
      const db = getDb();
      if (!(await store.cancelJob(db, req.params.id, by(req)))) {
        throw httpError(409, "Only pending backups can be canceled.");
      }
      await store.logActivity(db, { action: "backup-canceled", by: by(req), details: { jobId: req.params.id } });
      res.json({ canceled: true });
    })
  );

  router.get("/activity", route(async (req, res) => res.json(await store.listActivity(getDb()))));

  // The live version of a record, exactly as the restore check will hash it. The id goes in the
  // query string (?id=<key>) so ids of any type work; /live/:collection/:id still works for ObjectIds.
  const sendLive = route(async (req, res) => {
    const collection = restorableCollection(req.params.collection);
    const doc = await getAppDb().collection(collection).findOne({ _id: recordId(req.params.id ?? req.query.id) });
    res.json({ record: doc ? serializeRecord(doc) : null, hash: restore.recordHash(doc) });
  });
  router.get("/live/:collection", sendLive);
  router.get("/live/:collection/:id", sendLive);

  router.post(
    "/restore",
    route(async (req, res) => {
      const recipient = env.BACKUP_ENCRYPTION_PUBLIC_KEY;
      if (recipientError(recipient)) throw httpError(503, "Backups aren't set up on this server (no public key configured).");
      const { backupId, id, record, mode, fields, items, expectedLiveHash } = req.body || {};
      const collection = restorableCollection(req.body?.collection);
      const reason = restore.validateReason(req.body?.reason);
      recordId(id);

      const db = getDb();
      const manifestHash = await store.getManifestHash(db, backupId, collection, id);
      const backupDoc = restore.verifyBackupRecord({ manifestHash, recordText: record, id });

      const target = await liveCollection(getAppDb(), collection);
      const liveDoc = await target.findOne({ _id: backupDoc._id });
      if (restore.recordHash(liveDoc) !== (expectedLiveHash || null)) {
        throw httpError(409, "This record changed since you previewed it. Reload and try again.");
      }
      const plan = restore.planRestore({ collection, mode, backupDoc, liveDoc, fields, items });

      // Keep the version being replaced, encrypted like a backup, so the restore can be undone
      const previousText = liveDoc ? serializeRecord(liveDoc) : null;
      const previous = previousText ? await encryptForRecipient(Buffer.from(previousText), recipient) : null;
      const after = await restore.applyPlan(target, plan, liveDoc);

      const { insertedId } = await store.logActivity(db, {
        action: "restore",
        by: by(req),
        details: { backupId, collection, recordId: id, reason, ...plan.summary },
        previous,
        previousHash: previousText ? sha256(previousText) : null,
        afterHash: restore.recordHash(after),
      });
      res.json({ activityId: insertedId, record: serializeRecord(after), hash: restore.recordHash(after) });
    })
  );

  // The encrypted version a restore replaced (decrypted in the browser to undo it)
  router.get(
    "/activity/:id/previous",
    route(async (req, res) => {
      const entry = await store.getActivity(getDb(), req.params.id);
      if (!entry || entry.action !== "restore") throw httpError(404, "Restore not found.");
      if (!entry.previous) throw httpError(404, "This restore re-created a deleted record; there is no earlier version.");
      res.set("Content-Type", "application/octet-stream");
      res.send(Buffer.from(entry.previous.buffer));
    })
  );

  router.post(
    "/activity/:id/undo",
    route(async (req, res) => {
      const db = getDb();
      const entry = await store.getActivity(db, req.params.id);
      if (!entry || entry.action !== "restore") throw httpError(404, "Restore not found.");
      const { collection } = entry.details;

      // The browser sends back the decrypted earlier version; it must match what was stored
      const previousText = req.body?.previous ?? null;
      let previousDoc = null;
      if (entry.previousHash) {
        if (typeof previousText !== "string" || sha256(previousText) !== entry.previousHash) {
          throw httpError(400, "That isn't the version this restore replaced.");
        }
        previousDoc = parseRecord(previousText);
      } else if (previousText !== null) {
        throw httpError(400, "This restore re-created a deleted record; undoing it deletes the record again.");
      }

      const target = await liveCollection(getAppDb(), collection);
      const live = await target.findOne({ _id: recordId(entry.details.recordId) });
      if (restore.recordHash(live) !== entry.afterHash) {
        throw httpError(409, "This record changed after the restore, so it can't be undone safely.");
      }
      if (!(await store.markUndone(db, entry._id, by(req)))) throw httpError(409, "This restore was already undone.");

      try {
        const result = previousDoc ? await target.replaceOne(live, previousDoc) : await target.deleteOne(live);
        if ((previousDoc ? result.matchedCount : result.deletedCount) !== 1) {
          throw httpError(409, "This record changed after the restore, so it can't be undone safely.");
        }
      } catch (err) {
        await store.unmarkUndone(db, entry._id);
        throw err;
      }
      await store.logActivity(db, {
        action: "restore-undone",
        by: by(req),
        details: { activityId: entry._id, collection, recordId: entry.details.recordId },
      });
      res.json({ undone: true, deleted: !previousDoc });
    })
  );

  router.get(
    "/",
    route(async (req, res) => res.json((await store.listBackups(getDb())).map(withExpiry)))
  );

  router.get(
    "/:id/download",
    route(async (req, res) => {
      const db = getDb();
      const backup = await store.getBackupData(db, req.params.id);
      if (!backup) throw httpError(404, "Backup not found.");
      await store.logActivity(db, { action: "backup-downloaded", by: by(req), details: { backupId: backup._id } });
      const stamp = new Date(backup.createdAt).toISOString().replace(/[:.]/g, "-");
      res.set("Content-Type", "application/octet-stream");
      res.set("Content-Disposition", `attachment; filename="tcg-backup-${stamp}.json.gz.age"`);
      res.set("X-Backup-Sha256", backup.sha256);
      res.send(Buffer.from(backup.data.buffer));
    })
  );

  // Known errors carry a status; anything else is logged and reported generically
  router.use((err, req, res, next) => {
    if (err.status) return res.status(err.status).json({ error: `❌ ${err.message}` });
    console.error("Backup API error:", err.message);
    return res.status(500).json({ error: "❌ The backup request failed. Please try again." });
  });

  return router;
};

module.exports = createBackupsRouter();
module.exports.createBackupsRouter = createBackupsRouter;
module.exports.parseJobRequest = parseJobRequest;
