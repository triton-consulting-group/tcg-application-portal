// Integration tests against a real MongoDB. They run only when BACKUP_TEST_MONGO_URI points at a
// throwaway server (e.g. a local Docker container); each run uses its own fresh database.
const { MongoClient } = require("mongoose").mongo;
const store = require("../services/dbBackups/store");

const { validateSettings, unwrap, toObjectId } = store;

describe("validateSettings", () => {
  test("accepts valid changes", () => {
    expect(validateSettings({ enabled: false })).toEqual([]);
    expect(validateSettings({ timeOfDay: "23:59" })).toEqual([]);
  });

  test.each([
    [{}, /Nothing to change/],
    [{ enabled: "yes" }, /true or false/],
    [{ timeOfDay: "24:00" }, /HH:MM/],
    [{ timeOfDay: "2:00" }, /HH:MM/],
  ])("rejects %p", (changes, message) => {
    expect(validateSettings(changes).join(" ")).toMatch(message);
  });
});

describe("helpers", () => {
  test("unwrap handles both driver result shapes", () => {
    expect(unwrap({ ok: 1, value: { a: 1 }, lastErrorObject: {} })).toEqual({ a: 1 });
    expect(unwrap({ ok: 1, value: null })).toBeNull();
    expect(unwrap({ a: 1 })).toEqual({ a: 1 });
    expect(unwrap(null)).toBeNull();
  });

  test("toObjectId only accepts 24-character hex ids", () => {
    expect(toObjectId("6b022a9346483201b54ab86d").toHexString()).toBe("6b022a9346483201b54ab86d");
    expect(toObjectId("nope")).toBeNull();
    expect(toObjectId("123456789012")).toBeNull();
    expect(toObjectId({ $gt: "" })).toBeNull();
  });
});

const uri = process.env.BACKUP_TEST_MONGO_URI;
(uri ? describe : describe.skip)("store against MongoDB", () => {
  let client;
  let db;

  beforeAll(async () => {
    client = await MongoClient.connect(uri);
    db = client.db(`backup_store_test_${Date.now()}`);
    await store.ensureIndexes(db);
  });

  afterAll(async () => {
    if (db) await db.dropDatabase();
    if (client) await client.close();
  });

  test("settings default, update and persist", async () => {
    expect(await store.getSettings(db)).toEqual(store.DEFAULT_SETTINGS);
    const updated = await store.updateSettings(db, { enabled: false, timeOfDay: "03:30" }, "boss@ucsd.edu");
    expect(updated).toMatchObject({ enabled: false, timeOfDay: "03:30", updatedBy: "boss@ucsd.edu" });
    await expect(store.updateSettings(db, { timeOfDay: "99:00" }, "x")).rejects.toMatchObject({ status: 400 });
  });

  test("dedupeKey prevents duplicate nightly jobs", async () => {
    const runAt = new Date();
    expect(await store.createJob(db, { kind: "nightly", runAt, dedupeKey: "nightly-2026-11-22" })).not.toBeNull();
    expect(await store.createJob(db, { kind: "nightly", runAt, dedupeKey: "nightly-2026-11-22" })).toBeNull();
    // jobs without a dedupeKey never collide
    expect(await store.createJob(db, { kind: "manual", runAt })).not.toBeNull();
    expect(await store.createJob(db, { kind: "manual", runAt })).not.toBeNull();
  });

  test("claimDueJob hands each due job to exactly one worker", async () => {
    await db.collection(store.JOBS_COLLECTION).deleteMany({});
    const now = new Date();
    await store.createJob(db, { kind: "manual", runAt: new Date(now.getTime() - 1000) });
    await store.createJob(db, { kind: "scheduled", runAt: new Date(now.getTime() + 60000) }); // not due

    const claims = await Promise.all([1, 2, 3, 4].map((n) => store.claimDueJob(db, `worker-${n}`, now)));
    const claimed = claims.filter(Boolean);
    expect(claimed).toHaveLength(1);
    expect(claimed[0]).toMatchObject({ kind: "manual", status: "running" });

    await store.finishJob(db, claimed[0]._id, { status: "succeeded" });
    expect((await store.getJob(db, claimed[0]._id.toHexString())).status).toBe("succeeded");
  });

  test("cancelJob only cancels pending jobs", async () => {
    const job = await store.createJob(db, { kind: "scheduled", runAt: new Date(Date.now() + 3600e3) });
    expect(await store.cancelJob(db, job._id.toHexString(), "boss@ucsd.edu")).toBe(true);
    expect(await store.cancelJob(db, job._id.toHexString(), "boss@ucsd.edu")).toBe(false);
    expect(await store.cancelJob(db, "not-an-id", "boss@ucsd.edu")).toBe(false);
  });

  test("failStaleJobs fails jobs stuck running", async () => {
    const now = new Date();
    const job = await store.createJob(db, { kind: "manual", runAt: new Date(now.getTime() - 3600e3) });
    await store.claimDueJob(db, "crashed-worker", new Date(now.getTime() - 20 * 60e3));
    expect(await store.failStaleJobs(db, 15 * 60e3, now)).toBeGreaterThanOrEqual(1);
    expect((await store.getJob(db, job._id.toHexString())).status).toBe("failed");
  });

  test("fingerprints are stored per record and found by backup, collection and id", async () => {
    const createdAt = new Date();
    const manifest = Array.from({ length: 2500 }, (_, i) => ({ c: i % 2 ? "admins" : "applications", id: `id${i}`, h: `h${i}` }));
    const id = await store.insertBackup(db, { createdAt, sizeBytes: 1, data: Buffer.from("x") }, manifest);
    expect(await db.collection(store.MANIFEST_COLLECTION).countDocuments({ backupId: id })).toBe(2500);
    expect(await store.getManifestHash(db, id.toHexString(), "admins", "id2499")).toBe("h2499");
    expect(await store.getManifestHash(db, id.toHexString(), "applications", "id2499")).toBeNull();
    expect(await store.getManifestHash(db, id.toHexString(), { $gt: "" }, "id1")).toBeNull();
  });

  test("a backup whose fingerprints can't be saved is not kept", async () => {
    const before = await db.collection("db_backups").countDocuments();
    const duplicate = [{ c: "users", id: "same", h: "a" }, { c: "users", id: "same", h: "b" }];
    await expect(store.insertBackup(db, { createdAt: new Date(), sizeBytes: 1, data: Buffer.from("x") }, duplicate)).rejects.toThrow();
    expect(await db.collection("db_backups").countDocuments()).toBe(before);
  });

  test("backups list without data, and older embedded fingerprints still work", async () => {
    const id = await store.insertBackup(db, {
      createdAt: new Date(),
      sizeBytes: 3,
      data: Buffer.from("abc"),
      manifest: [
        { c: "applications", id: "aaa", h: "hash-a" },
        { c: "users", id: "aaa", h: "hash-u" },
      ],
    });
    const [summary] = await store.listBackups(db);
    expect(summary.data).toBeUndefined();
    expect(summary.manifest).toBeUndefined();
    expect(await store.getManifestHash(db, id.toHexString(), "users", "aaa")).toBe("hash-u");
    expect(await store.getManifestHash(db, id.toHexString(), "users", "bbb")).toBeNull();
    expect((await store.getBackupData(db, id.toHexString())).data.buffer).toBeDefined();
  });

  test("activity log hides stored previous versions in listings", async () => {
    await store.logActivity(db, { action: "restore", by: "boss@ucsd.edu", previous: Buffer.from("secret") });
    const [entry] = await store.listActivity(db);
    expect(entry.action).toBe("restore");
    expect(entry.previous).toBeUndefined();
    expect((await store.getActivity(db, entry._id.toHexString())).previous).toBeDefined();
  });
});
