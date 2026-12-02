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
const { assertRestorableCollection, guardApplicationRestore } = require("../services/dbBackups/restorePolicy");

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

const restorableCollection = (name, forWrite = false) => {
  if (!isCollectionName(name)) throw httpError(400, "That isn't a valid kind of record.");
  if (forWrite) assertRestorableCollection(name);
  return name;
};

const MAX_RECORDS_PER_RESTORE = 200;

// Restoring into a collection the app no longer has (e.g. replaced by new models) re-creates it,
// so the admin has to confirm that explicitly (allowNewCollections)
const liveCollection = async (appDb, name, allowNew = false) => {
  const [exists] = await appDb.listCollections({ name }, { nameOnly: true }).toArray();
  if (!exists && !allowNew) {
    throw Object.assign(
      httpError(409, `The app no longer stores "${name}" records. Confirm to restore them anyway (this re-creates the collection).`),
      { code: "collection-missing", collection: name }
    );
  }
  return appDb.collection(name);
};

// Whether the database can run multi-record transactions (replica sets and sharded clusters, e.g. Atlas)
const supportsTransactions = async (appDb) => {
  const hello = await appDb.admin().command({ hello: 1 });
  return Boolean(hello.setName || hello.msg === "isdbgrid");
};

// The records a restore request is about: { records: [...] }, or one record given at the top level
const requestedRecords = (body = {}) => {
  const list = Array.isArray(body.records) ? body.records : [body];
  if (!list.length) throw httpError(400, "Choose at least one record to restore.");
  if (list.length > MAX_RECORDS_PER_RESTORE) {
    throw httpError(400, `At most ${MAX_RECORDS_PER_RESTORE} records can be restored at once.`);
  }
  const seen = new Set();
  return list.map((r) => {
    if (!r || typeof r !== "object") throw httpError(400, "Invalid record in the restore request.");
    const collection = restorableCollection(r.collection, true);
    recordId(r.id);
    const key = `${collection}\u0000${r.id}`;
    if (seen.has(key)) throw httpError(400, "The same record is listed twice.");
    seen.add(key);
    return { ...r, collection };
  });
};

// Restore entries list their records; entries written before multi-record restores had one
const entryRecords = (entry) =>
  entry.records || [
    {
      collection: entry.details.collection,
      recordId: entry.details.recordId,
      previous: entry.previous,
      previousHash: entry.previousHash,
      afterHash: entry.afterHash,
    },
  ];

// A record's _id from its key (ObjectId hex, or the canonical JSON of any other id type)
const recordId = (key) => {
  const _id = parseIdKey(key);
  if (_id === undefined) throw httpError(400, "Invalid record id.");
  return _id;
};

// The app's Mongoose model for a collection, if it has one (used to spot restores that would leave
// records the current app considers invalid, e.g. after a schema change)
const modelFor = (models, collection) => models.find((m) => m.collection && m.collection.collectionName === collection);

const createBackupsRouter = ({
  getDb = () => store.getBackupDb(mongoose.connection),
  getAppDb = () => mongoose.connection.db,
  getModels = () => Object.values(mongoose.models),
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

  // Even one restored record and its append-only audit entry commit together.
  const inTransaction = async (count, work) => {
    const appDb = getAppDb();
    if (!(await supportsTransactions(appDb))) {
      throw httpError(409, "Restoring records needs a database that supports transactions (Atlas does), including the audit entry.");
    }
    const session = appDb.client.startSession();
    try {
      let result;
      await session.withTransaction(async () => {
        result = await work(session);
      });
      return result;
    } finally {
      await session.endSession();
    }
  };

  // Restores one or more records (e.g. an application plus the group and room it points to).
  // Every record is checked against the backup's fingerprints and the admin's preview first;
  // then all of them are written together, or none are.
  router.post(
    "/restore",
    route(async (req, res) => {
      const recipient = env.BACKUP_ENCRYPTION_PUBLIC_KEY;
      if (recipientError(recipient)) throw httpError(503, "Backups aren't set up on this server (no public key configured).");
      const backupId = req.body?.backupId;
      const reason = restore.validateReason(req.body?.reason);
      const allowNew = req.body?.allowNewCollections === true;
      const allowSchemaMismatch = req.body?.allowSchemaMismatch === true;
      const requested = requestedRecords(req.body);
      const db = getDb();
      const appDb = getAppDb();

      const prepared = [];
      for (const r of requested) {
        const manifestHash = await store.getManifestHash(db, backupId, r.collection, r.id);
        const backupDoc = restore.verifyBackupRecord({ manifestHash, recordText: r.record, id: r.id });
        const target = await liveCollection(appDb, r.collection, allowNew);
        const liveDoc = await target.findOne({ _id: backupDoc._id });
        if (restore.recordHash(liveDoc) !== (r.expectedLiveHash || null)) {
          throw httpError(409, `${r.collection} ${r.id} changed since you previewed it. Reload and try again.`);
        }
        const plan = restore.planRestore({ mode: r.mode, backupDoc, liveDoc, fields: r.fields, items: r.items });
        // Keep the version being replaced, encrypted like a backup, so the restore can be undone
        const previousText = liveDoc ? serializeRecord(liveDoc) : null;
        const previous = previousText ? await encryptForRecipient(Buffer.from(previousText), recipient) : null;
        prepared.push({ r, target, liveDoc, plan, previous, previousHash: previousText ? sha256(previousText) : null });
      }

      // Records the current app would reject (e.g. a field made required since the backup) can stop
      // the app working, so the admin has to confirm those explicitly
      const models = getModels();
      const mismatches = prepared
        .map((p) => ({
          collection: p.r.collection,
          id: p.r.id,
          problems: restore.newSchemaProblems(modelFor(models, p.r.collection), restore.resultOf(p.plan, p.liveDoc), p.liveDoc),
        }))
        .filter((m) => m.problems.length);
      if (mismatches.length && !allowSchemaMismatch) {
        throw Object.assign(
          httpError(409, "Restoring would leave records that don't fit the app's current data rules. Confirm to restore anyway."),
          { code: "schema-mismatch", details: mismatches }
        );
      }

      const afters = await inTransaction(prepared.length, async (session) => {
        const results = [];
        for (const p of prepared) {
          if (p.r.collection === "applications") await guardApplicationRestore(getAppDb(), recordId(p.r.id), p.liveDoc, restore.resultOf(p.plan, p.liveDoc), session);
          results.push(await restore.applyPlan(p.target, p.plan, p.liveDoc, session));
        }
        await getAppDb().collection("auditlogs").insertOne({ action: "backup.restored", actor: by(req),
          ...(req.verifiedUid ? { actorUid: req.verifiedUid } : {}), target: String(backupId), count: prepared.length, at: new Date() }, { session });
        return results;
      });

      const { insertedId } = await store.logActivity(db, {
        action: "restore",
        by: by(req),
        details: {
          backupId,
          reason,
          records: prepared.map((p) => ({ collection: p.r.collection, recordId: p.r.id, ...p.plan.summary })),
        },
        records: prepared.map((p, i) => ({
          collection: p.r.collection,
          recordId: p.r.id,
          previous: p.previous,
          previousHash: p.previousHash,
          afterHash: restore.recordHash(afters[i]),
        })),
      });
      res.json({
        activityId: insertedId,
        records: prepared.map((p, i) => ({
          collection: p.r.collection,
          id: p.r.id,
          record: serializeRecord(afters[i]),
          hash: restore.recordHash(afters[i]),
        })),
      });
    })
  );

  // The encrypted versions a restore replaced (decrypted in the browser to undo it); null for
  // records the restore re-created
  router.get(
    "/activity/:id/previous",
    route(async (req, res) => {
      const entry = await store.getActivity(getDb(), req.params.id);
      if (!entry || entry.action !== "restore") throw httpError(404, "Restore not found.");
      res.json({
        records: entryRecords(entry).map((r) => ({
          collection: r.collection,
          recordId: r.recordId,
          previous: r.previous ? Buffer.from(r.previous.buffer).toString("base64") : null,
        })),
      });
    })
  );

  // Undoes a whole restore: every record goes back to its pre-restore version (re-created ones are
  // deleted again), together or not at all
  router.post(
    "/activity/:id/undo",
    route(async (req, res) => {
      const db = getDb();
      const entry = await store.getActivity(db, req.params.id);
      if (!entry || entry.action !== "restore") throw httpError(404, "Restore not found.");
      const records = entryRecords(entry);
      // The browser sends back the decrypted earlier versions, in the same order as the records
      const sent = Array.isArray(req.body?.previous) ? req.body.previous : [req.body?.previous ?? null];
      if (sent.length !== records.length) throw httpError(400, "Send one earlier version per restored record.");

      const appDb = getAppDb();
      const steps = [];
      for (let i = 0; i < records.length; i++) {
        const r = records[i];
        restorableCollection(r.collection, true);
        let previousDoc = null;
        if (r.previousHash) {
          if (typeof sent[i] !== "string" || sha256(sent[i]) !== r.previousHash) {
            throw httpError(400, "That isn't the version this restore replaced.");
          }
          previousDoc = parseRecord(sent[i]);
        } else if (sent[i] !== null) {
          throw httpError(400, "This restore re-created a deleted record; undoing it deletes the record again.");
        }
        const target = appDb.collection(r.collection);
        const live = await target.findOne({ _id: recordId(r.recordId) });
        if (restore.recordHash(live) !== r.afterHash) {
          throw httpError(409, `${r.collection} ${r.recordId} changed after the restore, so it can't be undone safely.`);
        }
        steps.push({ target, live, previousDoc, collection: r.collection, id: recordId(r.recordId) });
      }
      if (!(await store.markUndone(db, entry._id, by(req)))) throw httpError(409, "This restore was already undone.");

      try {
        await inTransaction(steps.length, async (session) => {
          for (const { target, live, previousDoc, collection, id } of steps) {
            if (collection === "applications") await guardApplicationRestore(appDb, id, live, previousDoc, session);
            const result = previousDoc
              ? await target.replaceOne(live, previousDoc, { session })
              : await target.deleteOne(live, { session });
            if ((previousDoc ? result.matchedCount : result.deletedCount) !== 1) {
              throw httpError(409, "A record changed after the restore, so it can't be undone safely.");
            }
          }
          await appDb.collection("auditlogs").insertOne({ action: "backup.restore-undone", actor: by(req),
            ...(req.verifiedUid ? { actorUid: req.verifiedUid } : {}), target: String(entry._id), count: steps.length, at: new Date() }, { session });
        });
      } catch (err) {
        await store.unmarkUndone(db, entry._id);
        throw err;
      }
      await store.logActivity(db, {
        action: "restore-undone",
        by: by(req),
        details: { activityId: entry._id, records: records.map((r) => ({ collection: r.collection, recordId: r.recordId })) },
      });
      res.json({ undone: true, deleted: steps.filter((s) => !s.previousDoc).length });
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
    if (err.status) {
      return res
        .status(err.status)
        .json({ error: `❌ ${err.message}`, ...(err.code ? { code: err.code, collection: err.collection, details: err.details } : {}) });
    }
    console.error("Backup API error:", err.message);
    return res.status(500).json({ error: "❌ The backup request failed. Please try again." });
  });

  return router;
};

module.exports = createBackupsRouter();
module.exports.createBackupsRouter = createBackupsRouter;
module.exports.parseJobRequest = parseJobRequest;
