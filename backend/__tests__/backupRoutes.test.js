const mockVerifyIdToken = jest.fn();
jest.mock("../config/firebaseAdmin", () => ({
  getFirebaseAuth: () => ({ verifyIdToken: mockVerifyIdToken }),
}));
jest.mock("../models/Admin", () => ({ findOne: jest.fn() }));
// Real encryption is tested in backupFormat.test.js; a reversible stand-in keeps these tests fast
jest.mock("../services/dbBackups/crypto", () => ({
  encryptForRecipient: async (bytes) => Buffer.concat([Buffer.from("ENC:"), Buffer.from(bytes)]),
}));

const express = require("express");
const { MongoClient, ObjectId } = require("mongoose").mongo;
const Admin = require("../models/Admin");
const store = require("../services/dbBackups/store");
const { createBackupsRouter, parseJobRequest } = require("../routes/backups");
const { buildPayload, serializeRecord } = require("../services/dbBackups/format");

const SUPER = { email: "boss@ucsd.edu", role: "super_admin", isActive: true, permissions: {} };
const REGULAR = { email: "reg@ucsd.edu", role: "admin", isActive: true, permissions: { canManageAdmins: true } };
const RECIPIENT = "age1ql3z7hjy54pw3hyww5ayyfg7zqgvc7w3j2elw8zmrj2kg5sfn9aqmcac8p";

const signInAs = (admin) => {
  mockVerifyIdToken.mockResolvedValue({ email: admin.email, email_verified: true });
  Admin.findOne.mockResolvedValue(admin);
};

// Starts an app with the backups router and returns { base, close }
const startApp = (options) =>
  new Promise((resolve) => {
    const app = express();
    app.use(express.json());
    app.use("/api/admin/backups", createBackupsRouter(options));
    const server = app.listen(0, () =>
      resolve({
        base: `http://127.0.0.1:${server.address().port}/api/admin/backups`,
        close: () => new Promise((r) => server.close(r)),
      })
    );
  });

const call = (base, path, { method = "GET", body } = {}) =>
  fetch(base + path, {
    method,
    headers: { Authorization: "Bearer t", "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

describe("parseJobRequest", () => {
  const now = new Date("2026-11-22T00:00:00Z");

  test("no runAt means back up now", () => {
    expect(parseJobRequest({ note: " before rebuild " }, now)).toEqual({ runAt: null, note: "before rebuild" });
    expect(parseJobRequest(undefined, now)).toEqual({ runAt: null, note: "" });
  });

  test("accepts a time within the next 30 days", () => {
    expect(parseJobRequest({ runAt: "2026-11-23T10:00:00Z" }, now).runAt.toISOString()).toBe("2026-11-23T10:00:00.000Z");
  });

  test.each([
    [{ runAt: "tomorrow-ish" }, /date and time/],
    [{ runAt: 12345 }, /date and time/],
    [{ runAt: "2026-11-21T00:00:00Z" }, /already passed/],
    [{ runAt: "2027-01-01T00:00:00Z" }, /30 days/],
    [{ note: "x".repeat(201) }, /200 characters/],
    [{ note: { $gt: "" } }, /200 characters/],
  ])("rejects %p", (body, message) => {
    expect(() => parseJobRequest(body, now)).toThrow(message);
  });
});

describe("access control", () => {
  let app;
  const getDb = jest.fn(() => {
    throw new Error("database must not be touched");
  });

  beforeAll(async () => {
    app = await startApp({ getDb, getAppDb: getDb, getScheduler: () => null, env: {} });
  });
  afterAll(() => app.close());
  beforeEach(() => {
    jest.clearAllMocks();
    mockVerifyIdToken.mockRejectedValue(new Error("invalid token"));
  });

  const endpoints = [
    ["GET", "/status"],
    ["GET", "/settings"],
    ["PUT", "/settings"],
    ["GET", "/jobs"],
    ["POST", "/jobs"],
    ["DELETE", "/jobs/6b022a9346483201b54ab86d"],
    ["GET", "/activity"],
    ["GET", "/"],
    ["GET", "/6b022a9346483201b54ab86d/download"],
    ["GET", "/live/applications/6b022a9346483201b54ab86d"],
    ["POST", "/restore"],
    ["GET", "/activity/6b022a9346483201b54ab86d/previous"],
    ["POST", "/activity/6b022a9346483201b54ab86d/undo"],
  ];

  test.each(endpoints)("%s %s without credentials is 401", async (method, path) => {
    const res = await fetch(app.base + path, { method });
    expect(res.status).toBe(401);
    expect(getDb).not.toHaveBeenCalled();
  });

  test.each(endpoints)("%s %s as a regular admin is 403", async (method, path) => {
    signInAs(REGULAR);
    const res = await call(app.base, path, { method, body: method === "GET" ? undefined : {} });
    expect(res.status).toBe(403);
    expect((await res.json()).error).toMatch(/Only super admins can manage backups/);
    expect(getDb).not.toHaveBeenCalled();
  });

  test("responses are never cached", async () => {
    signInAs(SUPER);
    const res = await call(app.base, "/status");
    expect(res.headers.get("cache-control")).toMatch(/no-store/);
  });

  test("back up now is refused when no public key is configured", async () => {
    signInAs(SUPER);
    const res = await call(app.base, "/jobs", { method: "POST", body: {} });
    expect(res.status).toBe(503);
    expect(getDb).not.toHaveBeenCalled();
  });
});

const uri = process.env.BACKUP_TEST_MONGO_URI;
(uri ? describe : describe.skip)("as a super admin, against MongoDB", () => {
  let client;
  let db;
  let app;
  const scheduler = { tick: jest.fn() };

  beforeAll(async () => {
    client = await MongoClient.connect(uri);
    db = client.db(`backup_routes_test_${Date.now()}`);
    await store.ensureIndexes(db);
    app = await startApp({ getDb: () => db, getScheduler: () => scheduler, env: { BACKUP_ENCRYPTION_PUBLIC_KEY: RECIPIENT } });
  });

  afterAll(async () => {
    await app.close();
    if (db) await db.dropDatabase();
    if (client) await client.close();
  });

  beforeEach(() => signInAs(SUPER));

  test("status reports configuration, schedule and a stale warning when nothing ran yet", async () => {
    const body = await (await call(app.base, "/status")).json();
    expect(body).toMatchObject({
      configured: true,
      schedulerRunning: true,
      settings: { enabled: false, timeOfDay: "02:00" },
      lastBackup: null,
      stale: false,
      retentionDays: 30,
    });
    expect(body.nextRun).toBeNull();
  });

  test("turning the schedule off is saved and logged", async () => {
    const res = await call(app.base, "/settings", { method: "PUT", body: { enabled: false, timeOfDay: "03:15" } });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ enabled: false, timeOfDay: "03:15", updatedBy: SUPER.email });
    const status = await (await call(app.base, "/status")).json();
    expect(status).toMatchObject({ nextRun: null, stale: false });
    const [entry] = await (await call(app.base, "/activity")).json();
    expect(entry).toMatchObject({ action: "settings-changed", by: SUPER.email, details: { enabled: false, timeOfDay: "03:15" } });
  });

  test("invalid settings are rejected", async () => {
    const res = await call(app.base, "/settings", { method: "PUT", body: { timeOfDay: "25:00" } });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/HH:MM/);
  });

  test("back up now creates a manual job and runs the scheduler immediately", async () => {
    const res = await call(app.base, "/jobs", { method: "POST", body: { note: "before rebuild" } });
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ kind: "manual", status: "pending", requestedBy: SUPER.email, note: "before rebuild" });
    expect(scheduler.tick).toHaveBeenCalledTimes(1);
  });

  test("a one-off can be scheduled and canceled, but only while pending", async () => {
    scheduler.tick.mockClear();
    const runAt = new Date(Date.now() + 3600e3).toISOString();
    const job = await (await call(app.base, "/jobs", { method: "POST", body: { runAt } })).json();
    expect(job).toMatchObject({ kind: "scheduled", runAt });
    expect(scheduler.tick).not.toHaveBeenCalled();

    expect((await call(app.base, `/jobs/${job._id}`, { method: "DELETE" })).status).toBe(200);
    expect((await call(app.base, `/jobs/${job._id}`, { method: "DELETE" })).status).toBe(409);
    const jobs = await (await call(app.base, "/jobs")).json();
    expect(jobs.find((j) => j._id === job._id)).toMatchObject({ status: "canceled", canceledBy: SUPER.email });
  });

  test("lists backups without their data and downloads the encrypted bytes", async () => {
    const id = await store.insertBackup(db, {
      createdAt: new Date("2026-11-21T10:00:00Z"),
      sizeBytes: 5,
      sha256: "abc123",
      data: Buffer.from("bytes"),
      manifest: [{ c: "users", id: "x", h: "y" }],
    });
    const [listed] = await (await call(app.base, "/")).json();
    expect(listed).toMatchObject({ _id: id.toHexString(), sizeBytes: 5, expiresAt: "2026-12-21T10:00:00.000Z" });
    expect(listed.data).toBeUndefined();
    expect(listed.manifest).toBeUndefined();

    const res = await call(app.base, `/${id.toHexString()}/download`);
    expect(res.status).toBe(200);
    expect(res.headers.get("x-backup-sha256")).toBe("abc123");
    expect(res.headers.get("content-disposition")).toMatch(/tcg-backup-2026-11-21T10-00-00-000Z\.json\.gz\.age/);
    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe("bytes");

    const [entry] = await (await call(app.base, "/activity")).json();
    expect(entry).toMatchObject({ action: "backup-downloaded", details: { backupId: id.toHexString() } });
    expect((await call(app.base, `/${new ObjectId().toHexString()}/download`)).status).toBe(404);
    expect((await call(app.base, "/not-an-id/download")).status).toBe(404);
  });
});

(uri ? describe : describe.skip)("restore and undo, against MongoDB", () => {
  let client;
  let db;
  let appDb;
  let app;
  let backupId;
  const appId = new ObjectId();
  const deletedComment = { _id: new ObjectId(), comment: "deleted later", commentedAt: new Date("2026-10-01T00:00:00Z") };
  const backedUp = { _id: appId, email: "a@ucsd.edu", status: "Case Night - Yes", comments: [deletedComment] };
  const recordText = serializeRecord(backedUp);
  const reason = "Accidentally changed during review";

  beforeAll(async () => {
    const suffix = Date.now();
    client = await MongoClient.connect(uri);
    db = client.db(`backup_restore_routes_${suffix}`);
    appDb = client.db(`backup_restore_app_${suffix}`);
    await store.ensureIndexes(db);
    const { manifest } = buildPayload({ sourceDb: "app", collections: [{ name: "applications", docs: [backedUp] }] });
    backupId = (await store.insertBackup(db, { createdAt: new Date(), sizeBytes: 1, data: Buffer.from("x"), manifest })).toHexString();
    app = await startApp({
      getDb: () => db,
      getAppDb: () => appDb,
      getScheduler: () => ({ tick: jest.fn() }),
      env: { BACKUP_ENCRYPTION_PUBLIC_KEY: RECIPIENT },
    });
  });

  afterAll(async () => {
    await app.close();
    if (db) await db.dropDatabase();
    if (appDb) await appDb.dropDatabase();
    if (client) await client.close();
  });

  beforeEach(async () => {
    signInAs(SUPER);
    await appDb.collection("applications").deleteMany({});
    await appDb.collection("applications").insertOne({ _id: appId, email: "a@ucsd.edu", status: "Rejected", comments: [] });
  });

  // The replaced versions of a restore, "decrypted" (the test stand-in just prefixes ENC:)
  const previousTexts = async (activityId) => {
    const { records } = await (await call(app.base, `/activity/${activityId}/previous`)).json();
    return records.map((r) => {
      if (r.previous === null) return null;
      const bytes = Buffer.from(r.previous, "base64");
      expect(bytes.subarray(0, 4).toString()).toBe("ENC:");
      return bytes.subarray(4).toString();
    });
  };

  const liveHash = async () => (await (await call(app.base, `/live/applications/${appId}`)).json()).hash;
  const restoreBody = async (extra) => ({
    backupId,
    collection: "applications",
    id: appId.toHexString(),
    record: recordText,
    expectedLiveHash: await liveHash(),
    reason,
    ...extra,
  });

  test("live endpoint returns the record text and its hash", async () => {
    const body = await (await call(app.base, `/live/applications/${appId}`)).json();
    expect(JSON.parse(body.record).status).toBe("Rejected");
    expect(body.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(await (await call(app.base, `/live/admins/${appId}`)).json()).toEqual({ record: null, hash: null });
    expect((await call(app.base, `/live/system.users/${appId}`)).status).toBe(400);
    expect((await call(app.base, "/live/applications/nope")).status).toBe(400);
  });

  test("partial restore of a field and a comment, then undo", async () => {
    const res = await call(app.base, "/restore", {
      method: "POST",
      body: await restoreBody({ mode: "partial", fields: ["status"], items: { comments: [deletedComment._id.toHexString()] } }),
    });
    expect(res.status).toBe(200);
    const { activityId } = await res.json();
    const restored = await appDb.collection("applications").findOne({ _id: appId });
    expect(restored.status).toBe("Case Night - Yes");
    expect(restored.comments).toHaveLength(1);
    expect(await appDb.collection("auditlogs").findOne({ action: "backup.restored", target: backupId })).toMatchObject({ actor: SUPER.email, count: 1 });

    const [entry] = await (await call(app.base, "/activity")).json();
    expect(entry).toMatchObject({
      action: "restore",
      by: SUPER.email,
      details: { reason, records: [{ collection: "applications", recordId: appId.toHexString(), mode: "partial", fields: ["status"], items: { comments: 1 } }] },
    });
    expect(entry.records[0].previous).toBeUndefined();

    // the replaced version is stored encrypted; the browser decrypts it and sends it back to undo
    const [previousText] = await previousTexts(activityId);

    expect((await call(app.base, `/activity/${activityId}/undo`, { method: "POST", body: { previous: previousText.replace("Rejected", "Accepted") } })).status).toBe(400);
    expect((await call(app.base, `/activity/${activityId}/undo`, { method: "POST", body: { previous: previousText } })).status).toBe(200);
    expect(await appDb.collection("applications").findOne({ _id: appId })).toMatchObject({ status: "Rejected", comments: [] });
    expect((await call(app.base, `/activity/${activityId}/undo`, { method: "POST", body: { previous: previousText } })).status).toBe(409);
  });

  test.each(["auditlogs", "admins", "portalsettings", "evaluations", "recruitmentrounds", "groups", "rooms", "applicantfilecleanups"])("raw restores cannot mutate protected %s records", async collection => {
    const res = await call(app.base, "/restore", { method: "POST", body: await restoreBody({ collection, mode: "record" }) });
    expect(res.status).toBe(409);
  });

  test("restores cannot bypass finalized recruitment rounds", async () => {
    const roundId = new ObjectId();
    const groupId = new ObjectId();
    await appDb.collection("recruitmentrounds").insertOne({ _id: roundId, status: "finalized", revision: 3 });
    await appDb.collection("groups").insertOne({ _id: groupId, roundId, members: [{ applicationId: appId }] });
    try {
      const res = await call(app.base, "/restore", { method: "POST", body: await restoreBody({ mode: "partial", fields: ["status"] }) });
      expect(res.status).toBe(409);
      expect((await appDb.collection("applications").findOne({ _id: appId })).status).toBe("Rejected");
    } finally {
      await appDb.collection("groups").deleteOne({ _id: groupId });
      await appDb.collection("recruitmentrounds").deleteOne({ _id: roundId });
    }
  });

  test("an undo cannot bypass evaluations created after the restore", async () => {
    const res = await call(app.base, "/restore", { method: "POST", body: await restoreBody({ mode: "partial", fields: ["status"] }) });
    const { activityId } = await res.json();
    const evaluationId = new ObjectId();
    await appDb.collection("evaluations").insertOne({ _id: evaluationId, applicationId: appId, result: "Pass" });
    try {
      const undo = await call(app.base, `/activity/${activityId}/undo`, { method: "POST", body: { previous: await previousTexts(activityId) } });
      expect(undo.status).toBe(409);
      expect((await appDb.collection("applications").findOne({ _id: appId })).status).toBe("Case Night - Yes");
    } finally { await appDb.collection("evaluations").deleteOne({ _id: evaluationId }); }
  });

  test("re-creating a deleted record, and undoing deletes it again", async () => {
    await appDb.collection("applications").deleteMany({});
    const res = await call(app.base, "/restore", { method: "POST", body: await restoreBody({ mode: "record", expectedLiveHash: null }) });
    expect(res.status).toBe(200);
    const { activityId } = await res.json();
    expect(serializeRecord(await appDb.collection("applications").findOne({ _id: appId }))).toBe(recordText);

    expect(await previousTexts(activityId)).toEqual([null]);
    const undo = await call(app.base, `/activity/${activityId}/undo`, { method: "POST", body: { previous: [null] } });
    expect(await undo.json()).toEqual({ undone: true, deleted: 1 });
    expect(await appDb.collection("applications").countDocuments()).toBe(0);
  });

  test("an altered record is rejected and nothing is written", async () => {
    const res = await call(app.base, "/restore", {
      method: "POST",
      body: await restoreBody({ mode: "record", record: recordText.replace("Case Night - Yes", "Accepted") }),
    });
    expect(res.status).toBe(400);
    expect((await appDb.collection("applications").findOne({ _id: appId })).status).toBe("Rejected");
  });

  test.each([
    ["a system collection", { collection: "system.users" }, 400],
    ["a record under the wrong collection", { collection: "unrelatedrecords" }, 400],
    ["a missing reason", { reason: "" }, 400],
    ["a stale preview", { expectedLiveHash: "0".repeat(64) }, 409],
    ["an unknown backup", { backupId: new ObjectId().toHexString() }, 400],
  ])("refuses %s", async (_label, extra, status) => {
    const res = await call(app.base, "/restore", { method: "POST", body: await restoreBody({ mode: "record", ...extra }) });
    expect(res.status).toBe(status);
    expect((await appDb.collection("applications").findOne({ _id: appId })).status).toBe("Rejected");
  });

  test("restoring into a collection the app no longer has needs explicit confirmation", async () => {
    await appDb.collection("applications").drop();
    const res = await call(app.base, "/restore", { method: "POST", body: await restoreBody({ mode: "record", expectedLiveHash: null }) });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "collection-missing", collection: "applications" });
    expect(await appDb.listCollections({ name: "applications" }).toArray()).toEqual([]);

    const confirmed = await call(app.base, "/restore", {
      method: "POST",
      body: { ...(await restoreBody({ mode: "record", expectedLiveHash: null })), allowNewCollections: true },
    });
    expect(confirmed.status).toBe(200);
    expect(serializeRecord(await appDb.collection("applications").findOne({ _id: appId }))).toBe(recordText);
  });

  test("records with non-ObjectId ids (e.g. a settings document) can be looked up and restored", async () => {
    const settings = { _id: "global", cycleName: "2026-fall", deadline: new Date("2026-09-14T19:00:00Z") };
    const counter = { _id: 7, value: 3 };
    const { manifest } = buildPayload({ sourceDb: "app", collections: [{ name: "settings", docs: [settings] }, { name: "counters", docs: [counter] }] });
    const id = (await store.insertBackup(db, { createdAt: new Date(), sizeBytes: 1, data: Buffer.from("x") }, manifest)).toHexString();
    await appDb.collection("settings").deleteMany({});
    await appDb.collection("settings").insertOne({ _id: "global", cycleName: "2027-winter", deadline: new Date("2027-01-10T19:00:00Z") });
    await appDb.collection("counters").deleteMany({});

    const live = await (await call(app.base, `/live/settings?id=${encodeURIComponent('"global"')}`)).json();
    expect(JSON.parse(live.record).cycleName).toBe("2027-winter");
    const res = await call(app.base, "/restore", {
      method: "POST",
      body: { backupId: id, collection: "settings", id: '"global"', record: serializeRecord(settings), expectedLiveHash: live.hash, reason, mode: "partial", fields: ["cycleName"] },
    });
    expect(res.status).toBe(200);
    expect(await appDb.collection("settings").findOne({ _id: "global" })).toMatchObject({ cycleName: "2026-fall", deadline: new Date("2027-01-10T19:00:00Z") });

    await appDb.collection("counters").insertOne({ _id: 99 }); // collection exists, record 7 doesn't
    const counterKey = JSON.stringify({ $numberInt: "7" });
    const recreated = await call(app.base, "/restore", {
      method: "POST",
      body: { backupId: id, collection: "counters", id: counterKey, record: serializeRecord(counter), expectedLiveHash: null, reason, mode: "record" },
    });
    expect(recreated.status).toBe(200);
    expect(await appDb.collection("counters").findOne({ _id: 7 })).toEqual({ _id: 7, value: 3 });
  });

  test("admin permissions cannot bypass the audited management workflow", async () => {
    const adminId = new ObjectId();
    const backedUpAdmin = { _id: adminId, email: "officer@ucsd.edu", role: "admin", permissions: { canChangeStatus: true, canGrade: true } };
    const { manifest } = buildPayload({ sourceDb: "app", collections: [{ name: "admins", docs: [backedUpAdmin] }] });
    const id = (await store.insertBackup(db, { createdAt: new Date(), sizeBytes: 1, data: Buffer.from("x") }, manifest)).toHexString();
    await appDb.collection("admins").insertOne({ _id: adminId, email: "officer@ucsd.edu", role: "admin", permissions: { canChangeStatus: false, canGrade: false } });

    const live = await (await call(app.base, `/live/admins/${adminId}`)).json();
    const res = await call(app.base, "/restore", {
      method: "POST",
      body: { backupId: id, collection: "admins", id: adminId.toHexString(), record: serializeRecord(backedUpAdmin), expectedLiveHash: live.hash, reason, mode: "partial", fields: ["permissions.canGrade"] },
    });
    expect(res.status).toBe(409);
    expect((await appDb.collection("admins").findOne({ _id: adminId })).permissions).toEqual({ canChangeStatus: false, canGrade: false });
  });

  describe("several linked records at once", () => {
    const roomId = new ObjectId();
    const groupId = new ObjectId();
    const room = { _id: roomId, name: "Center Hall 101" };
    const group = { _id: groupId, number: 3, roomId };
    let multiBackupId;

    beforeAll(async () => {
      const { manifest } = buildPayload({
        sourceDb: "app",
        collections: [{ name: "recoveryfolders", docs: [room] }, { name: "recoveryitems", docs: [group] }],
      });
      multiBackupId = (await store.insertBackup(db, { createdAt: new Date(), sizeBytes: 1, data: Buffer.from("x") }, manifest)).toHexString();
    });

    beforeEach(async () => {
      for (const name of ["recoveryfolders", "recoveryitems"]) {
        await appDb.collection(name).deleteMany({});
        await appDb.collection(name).insertOne({ _id: new ObjectId(), placeholder: true }); // collections exist
      }
    });

    const linked = () => ({
      backupId: multiBackupId,
      reason,
      records: [
        { collection: "recoveryitems", id: groupId.toHexString(), record: serializeRecord(group), expectedLiveHash: null, mode: "record" },
        { collection: "recoveryfolders", id: roomId.toHexString(), record: serializeRecord(room), expectedLiveHash: null, mode: "record" },
      ],
    });

    test("are restored together in one transaction, logged and undone as one", async () => {
      const res = await call(app.base, "/restore", { method: "POST", body: linked() });
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.records.map((r) => r.collection)).toEqual(["recoveryitems", "recoveryfolders"]);
      expect(await appDb.collection("recoveryitems").findOne({ _id: groupId })).toEqual(group);
      expect(await appDb.collection("recoveryfolders").findOne({ _id: roomId })).toEqual(room);

      const entry = (await (await call(app.base, "/activity")).json()).find((a) => a._id === body.activityId);
      expect(entry.details.records.map((r) => r.collection)).toEqual(["recoveryitems", "recoveryfolders"]);

      expect((await call(app.base, `/activity/${body.activityId}/undo`, { method: "POST", body: { previous: [null] } })).status).toBe(400);
      const undo = await call(app.base, `/activity/${body.activityId}/undo`, { method: "POST", body: { previous: await previousTexts(body.activityId) } });
      expect(await undo.json()).toEqual({ undone: true, deleted: 2 });
      expect(await appDb.collection("recoveryitems").findOne({ _id: groupId })).toBeNull();
      expect(await appDb.collection("recoveryfolders").findOne({ _id: roomId })).toBeNull();
    });

    test("a write that fails inside the transaction rolls back the earlier ones", async () => {
      await appDb.collection("recoveryfolders").createIndex({ name: 1 }, { unique: true });
      await appDb.collection("recoveryfolders").insertOne({ _id: new ObjectId(), name: "Center Hall 101" }); // clashes on name
      try {
        const res = await call(app.base, "/restore", { method: "POST", body: linked() });
        expect(res.status).toBe(409);
        expect((await res.json()).error).toMatch(/duplicate a unique value \(name\)/);
        // the group was written first; it must have been rolled back
        expect(await appDb.collection("recoveryitems").findOne({ _id: groupId })).toBeNull();
      } finally {
        await appDb.collection("recoveryfolders").dropIndex("name_1");
      }
    });

    test("a stale preview of any one record stops all of them", async () => {
      await appDb.collection("recoveryfolders").insertOne({ _id: roomId, name: "re-added by hand" });
      const res = await call(app.base, "/restore", { method: "POST", body: linked() }); // room previewed as missing
      expect(res.status).toBe(409);
      expect(await appDb.collection("recoveryitems").findOne({ _id: groupId })).toBeNull();
    });

    test("are refused on a database without transactions", async () => {
      const standalone = Object.create(appDb);
      standalone.admin = () => ({ command: async () => ({ isWritablePrimary: true }) });
      const plain = await startApp({ getDb: () => db, getAppDb: () => standalone, getScheduler: () => ({ tick: jest.fn() }), env: { BACKUP_ENCRYPTION_PUBLIC_KEY: RECIPIENT } });
      try {
        const res = await call(plain.base, "/restore", { method: "POST", body: linked() });
        expect(res.status).toBe(409);
        expect((await res.json()).error).toMatch(/needs a database that supports transactions/);
        expect(await appDb.collection("recoveryitems").findOne({ _id: groupId })).toBeNull();
      } finally {
        await plain.close();
      }
    });

    test.each([
      ["the same record twice", (b) => ({ ...b, records: [b.records[0], b.records[0]] })],
      ["too many records", (b) => ({ ...b, records: Array.from({ length: 201 }, () => b.records[0]) })],
      ["an empty list", (b) => ({ ...b, records: [] })],
    ])("refuses %s", async (_label, change) => {
      expect((await call(app.base, "/restore", { method: "POST", body: change(linked()) })).status).toBe(400);
    });
  });

  test("a restore that would break the app's current data rules needs explicit confirmation", async () => {
    const mongoose = require("mongoose");
    const Strict =
      mongoose.models.RouteSchemaThing ||
      mongoose.model("RouteSchemaThing", new mongoose.Schema({ cycle: { type: String, required: true, default: "2026-fall" }, name: String }), "routeschemas");
    const thingId = new ObjectId();
    const old = { _id: thingId, name: "from before cycles existed" }; // no cycle
    const { manifest } = buildPayload({ sourceDb: "app", collections: [{ name: "routeschemas", docs: [old] }] });
    const id = (await store.insertBackup(db, { createdAt: new Date(), sizeBytes: 1, data: Buffer.from("x") }, manifest)).toHexString();
    await appDb.collection("routeschemas").deleteMany({});
    await appDb.collection("routeschemas").insertOne({ _id: thingId, name: "current", cycle: "2027-winter" });
    const strictApp = await startApp({
      getDb: () => db,
      getAppDb: () => appDb,
      getModels: () => [Strict],
      getScheduler: () => ({ tick: jest.fn() }),
      env: { BACKUP_ENCRYPTION_PUBLIC_KEY: RECIPIENT },
    });
    try {
      const body = async (extra = {}) => ({
        backupId: id,
        reason,
        records: [{ collection: "routeschemas", id: thingId.toHexString(), record: serializeRecord(old), expectedLiveHash: (await (await call(strictApp.base, `/live/routeschemas/${thingId}`)).json()).hash, mode: "record" }],
        ...extra,
      });
      const refused = await call(strictApp.base, "/restore", { method: "POST", body: await body() });
      expect(refused.status).toBe(409);
      expect(await refused.json()).toMatchObject({
        code: "schema-mismatch",
        details: [{ collection: "routeschemas", id: thingId.toHexString(), problems: ["cycle is required by the app but missing"] }],
      });
      expect((await appDb.collection("routeschemas").findOne({ _id: thingId })).name).toBe("current");

      // restoring just the name is fine: it doesn't break any rule
      const partial = await call(strictApp.base, "/restore", {
        method: "POST",
        body: { ...(await body()), records: [{ ...(await body()).records[0], mode: "partial", fields: ["name"] }] },
      });
      expect(partial.status).toBe(200);
      expect(await appDb.collection("routeschemas").findOne({ _id: thingId })).toMatchObject({ name: "from before cycles existed", cycle: "2027-winter" });

      const confirmed = await call(strictApp.base, "/restore", { method: "POST", body: await body({ allowSchemaMismatch: true }) });
      expect(confirmed.status).toBe(200);
      expect((await appDb.collection("routeschemas").findOne({ _id: thingId })).cycle).toBeUndefined();
    } finally {
      await strictApp.close();
    }
  });

  test("malformed ids are refused", async () => {
    expect((await call(app.base, `/live/settings?id=${encodeURIComponent('{"$gt":""}')}`)).status).toBe(400);
    expect((await call(app.base, "/live/settings?id=a&id=b")).status).toBe(400);
    expect((await call(app.base, "/live/settings")).status).toBe(400);
  });

  test("undo is refused once the record changed again", async () => {
    const { activityId } = await (await call(app.base, "/restore", { method: "POST", body: await restoreBody({ mode: "partial", fields: ["status"] }) })).json();
    await appDb.collection("applications").updateOne({ _id: appId }, { $set: { status: "Accepted" } });
    const [previous] = await previousTexts(activityId);
    const res = await call(app.base, `/activity/${activityId}/undo`, { method: "POST", body: { previous: [previous] } });
    expect(res.status).toBe(409);
    expect((await appDb.collection("applications").findOne({ _id: appId })).status).toBe("Accepted");
  });
});
