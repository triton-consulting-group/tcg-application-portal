const { MongoClient, ObjectId } = require("mongoose").mongo;
const { serializeRecord, sha256, parseRecord } = require("../services/dbBackups/format");
const { verifyBackupRecord, planRestore, applyPlan, recordHash, validateReason } = require("../services/dbBackups/restore");

const appId = new ObjectId();
const keptComment = { _id: new ObjectId(), comment: "kept", commentedAt: new Date("2026-10-02T00:00:00Z") };
const deletedComment = { _id: new ObjectId(), comment: "deleted later", commentedAt: new Date("2026-10-01T00:00:00Z") };
const backupDoc = {
  _id: appId,
  email: "a@ucsd.edu",
  status: "Case Night - Yes",
  zombieAnswer: "run",
  comments: [deletedComment, keptComment],
  statusHistory: [],
};
const liveDoc = { _id: appId, email: "a@ucsd.edu", status: "Rejected", comments: [keptComment], statusHistory: [], note: "new field" };
const recordText = serializeRecord(backupDoc);

describe("verifyBackupRecord", () => {
  const id = appId.toHexString();

  test("accepts the exact record from the backup and restores its types", () => {
    const doc = verifyBackupRecord({ manifestHash: sha256(recordText), recordText, id });
    expect(doc._id).toBeInstanceOf(ObjectId);
    expect(doc.comments[0].commentedAt).toBeInstanceOf(Date);
  });

  test.each([
    ["an altered record", recordText.replace("Case Night - Yes", "Accepted"), sha256(recordText)],
    ["a record not in the backup", recordText, null],
    ["a non-string record", { status: "Accepted" }, sha256(recordText)],
  ])("rejects %s", (_label, text, manifestHash) => {
    expect(() => verifyBackupRecord({ manifestHash, recordText: text, id })).toThrow(/isn't part of this backup/);
  });

  test("rejects a genuine record sent under another id", () => {
    expect(() =>
      verifyBackupRecord({ manifestHash: sha256(recordText), recordText, id: new ObjectId().toHexString() })
    ).toThrow(/doesn't match/);
  });
});

describe("planRestore", () => {
  const base = { collection: "applications", backupDoc };

  test("whole record replaces a live record, or re-creates a deleted one", () => {
    expect(planRestore({ ...base, mode: "record", liveDoc })).toEqual({ kind: "replace", doc: backupDoc, summary: { mode: "record" } });
    expect(planRestore({ ...base, mode: "record", liveDoc: null })).toMatchObject({ kind: "insert", summary: { recreated: true } });
  });

  test("fields are set from the backup, or unset when the backup didn't have them", () => {
    const plan = planRestore({ ...base, mode: "partial", liveDoc, fields: ["status", "note"] });
    expect(plan.update).toEqual({ $set: { status: "Case Night - Yes" }, $unset: { note: "" } });
  });

  test("missing comments are re-added in date order", () => {
    const plan = planRestore({
      ...base,
      mode: "partial",
      liveDoc,
      items: { comments: [deletedComment._id.toHexString()] },
    });
    expect(plan.update).toEqual({ $push: { comments: { $each: [deletedComment], $sort: { commentedAt: 1 } } } });
    expect(plan.summary).toEqual({ mode: "partial", fields: [], items: { comments: 1 } });
  });

  test.each([
    ["no selection", { fields: [] }, 400, /at least one/],
    ["_id", { fields: ["_id"] }, 400, /can't be restored/],
    ["a nested path", { fields: ["comments.0"] }, 400, /can't be restored/],
    ["an operator", { fields: ["$where"] }, 400, /can't be restored/],
    ["an unknown field", { fields: ["salary"] }, 400, /Unknown field/],
    ["a comment already present", { items: { comments: [keptComment._id.toHexString()] } }, 409, /already in the live/],
    ["a comment not in the backup", { items: { comments: [new ObjectId().toHexString()] } }, 400, /isn't in the backup/],
    ["items from a non-item field", { items: { email: ["x"] } }, 400, /individually/],
    ["a field and its items together", { fields: ["comments"], items: { comments: [deletedComment._id.toHexString()] } }, 400, /either/],
  ])("rejects %s", (_label, selection, status, message) => {
    let error;
    try {
      planRestore({ ...base, mode: "partial", liveDoc, ...selection });
    } catch (err) {
      error = err;
    }
    expect(error).toMatchObject({ status });
    expect(error.message).toMatch(message);
  });

  test("partial restore needs the record to still exist", () => {
    expect(() => planRestore({ ...base, mode: "partial", liveDoc: null, fields: ["status"] })).toThrow(/no longer exists/);
  });

  test("unknown modes are rejected", () => {
    expect(() => planRestore({ ...base, mode: "everything", liveDoc })).toThrow(/mode must be/);
  });
});

describe("validateReason", () => {
  test("requires a short explanation", () => {
    expect(validateReason("  accidentally deleted  ")).toBe("accidentally deleted");
    expect(() => validateReason("")).toThrow(/reason/);
    expect(() => validateReason("x".repeat(501))).toThrow(/reason/);
    expect(() => validateReason({})).toThrow(/reason/);
  });
});

const uri = process.env.BACKUP_TEST_MONGO_URI;
(uri ? describe : describe.skip)("applyPlan against MongoDB", () => {
  let client;
  let db;
  let apps;

  beforeAll(async () => {
    client = await MongoClient.connect(uri);
    db = client.db(`backup_restore_test_${Date.now()}`);
    apps = db.collection("applications");
    await apps.createIndex({ email: 1 }, { unique: true });
  });

  afterAll(async () => {
    if (db) await db.dropDatabase();
    if (client) await client.close();
  });

  beforeEach(async () => {
    await apps.deleteMany({});
    await apps.insertOne(parseRecord(serializeRecord(liveDoc)));
  });

  const live = () => apps.findOne({ _id: appId });

  test("whole-record restore writes the exact backup version", async () => {
    const current = await live();
    const after = await applyPlan(apps, planRestore({ collection: "applications", mode: "record", backupDoc, liveDoc: current }), current);
    expect(recordHash(after)).toBe(sha256(recordText));
  });

  test("restoring a field and a comment leaves everything else alone", async () => {
    const current = await live();
    const plan = planRestore({
      collection: "applications",
      mode: "partial",
      backupDoc,
      liveDoc: current,
      fields: ["status"],
      items: { comments: [deletedComment._id.toHexString()] },
    });
    const after = await applyPlan(apps, plan, current);
    expect(after.status).toBe("Case Night - Yes");
    expect(after.note).toBe("new field");
    expect(after.comments.map((c) => c.comment)).toEqual(["deleted later", "kept"]);
  });

  test("a record that changed after the preview is not overwritten", async () => {
    const previewed = await live();
    await apps.updateOne({ _id: appId }, { $set: { status: "Accepted" } });
    const plan = planRestore({ collection: "applications", mode: "record", backupDoc, liveDoc: previewed });
    await expect(applyPlan(apps, plan, previewed)).rejects.toMatchObject({ status: 409 });
    expect((await live()).status).toBe("Accepted");
  });

  test("re-creating a deleted record that clashes with a new one is refused", async () => {
    await apps.deleteMany({});
    await apps.insertOne({ _id: new ObjectId(), email: "a@ucsd.edu" }); // re-applied since
    const plan = planRestore({ collection: "applications", mode: "record", backupDoc, liveDoc: null });
    await expect(applyPlan(apps, plan, null)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/email/) });
  });
});
