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

  test("missing comments are put back where they were in the backup", () => {
    const plan = planRestore({
      ...base,
      mode: "partial",
      liveDoc,
      items: { comments: [deletedComment._id.toHexString()] },
    });
    expect(plan.update).toEqual({ $set: { comments: [deletedComment, keptComment] } });
    expect(plan.summary).toEqual({ mode: "partial", fields: [], items: { comments: 1 } });
  });

  test.each([
    ["no selection", { fields: [] }, 400, /at least one/],
    ["_id", { fields: ["_id"] }, 400, /can't be restored/],
    ["a path inside a list", { fields: ["comments.0"] }, 400, /inside a list/],
    ["an operator", { fields: ["$where"] }, 400, /can't be restored/],
    ["an empty path segment", { fields: ["profile..x"] }, 400, /can't be restored/],
    ["an unknown field", { fields: ["salary"] }, 400, /Unknown field/],
    ["a comment that already matches", { items: { comments: [keptComment._id.toHexString()] } }, 409, /already matches/],
    ["a comment not in the backup", { items: { comments: [new ObjectId().toHexString()] } }, 400, /isn't in the backup/],
    ["items of a field that isn't a list", { items: { email: ["x"] } }, 400, /isn't a list/],
    ["a field and its items together", { fields: ["comments"], items: { comments: [deletedComment._id.toHexString()] } }, 400, /either/],
    ["the same field twice", { fields: ["status", "status"] }, 400, /either/],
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

  describe("nested fields and any list", () => {
    const adminBackup = {
      _id: appId,
      email: "boss@ucsd.edu",
      permissions: { canGrade: true, canChangeStatus: true, nested: { level: 2 } },
      scores: [
        { _id: "s1", judge: "A", score: 4 },
        { _id: "s2", judge: "B", score: 5 },
        { _id: "s3", judge: "C", score: 3 },
      ],
    };
    const adminLive = {
      _id: appId,
      email: "boss@ucsd.edu",
      permissions: { canGrade: false, canChangeStatus: true, addedLater: true },
      scores: [
        { _id: "s1", judge: "A", score: 1 },
        { _id: "s3", judge: "C", score: 3 },
        { _id: "s4", judge: "D", score: 2 },
      ],
    };
    const plan = (selection) => planRestore({ collection: "admins", mode: "partial", backupDoc: adminBackup, liveDoc: adminLive, ...selection });

    test("one nested value is restored without touching its siblings", () => {
      expect(plan({ fields: ["permissions.canGrade"] }).update).toEqual({ $set: { "permissions.canGrade": true } });
      expect(plan({ fields: ["permissions.addedLater"] }).update).toEqual({ $unset: { "permissions.addedLater": "" } });
      expect(plan({ fields: ["permissions.nested.level"] }).update).toEqual({ $set: { "permissions.nested.level": 2 } });
    });

    test("a nested value and its parent can't both be chosen", () => {
      expect(() => plan({ fields: ["permissions", "permissions.canGrade"] })).toThrow(/either/);
    });

    test("items of any list with ids: missing ones go back in backup order, changed ones are reverted", () => {
      const update = plan({ items: { scores: ['"s2"', '"s1"'] } }).update;
      expect(update.$set.scores).toEqual([
        { _id: "s1", judge: "A", score: 4 }, // reverted in place
        { _id: "s2", judge: "B", score: 5 }, // put back after s1, as in the backup
        { _id: "s3", judge: "C", score: 3 },
        { _id: "s4", judge: "D", score: 2 }, // added since the backup, kept
      ]);
    });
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

describe("schema checks", () => {
  const mongoose = require("mongoose");
  const { resultOf, schemaProblems, newSchemaProblems } = require("../services/dbBackups/restore");
  const Thing =
    mongoose.models.SchemaCheckThing ||
    mongoose.model(
      "SchemaCheckThing",
      new mongoose.Schema({
        cycle: { type: String, required: true, default: "2026-fall" },
        status: { type: String, enum: ["Open", "Closed"] },
        ownerId: mongoose.Schema.Types.ObjectId,
        nested: { level: { type: Number, min: 0 } },
      }),
      "schemachecks"
    );
  const id = new ObjectId();

  test("a field the app now requires is reported even though the model has a default", () => {
    expect(schemaProblems(Thing, { _id: id, status: "Open" })).toEqual(["cycle is required by the app but missing"]);
  });

  test("other rule breaks are reported; valid records and ObjectIds pass", () => {
    expect(schemaProblems(Thing, { _id: id, cycle: "x", status: "Archived" })).toEqual([expect.stringMatching(/^status: .*not a valid enum/)]);
    expect(schemaProblems(Thing, { _id: id, cycle: "x", status: "Open", ownerId: new ObjectId() })).toEqual([]);
    expect(schemaProblems(undefined, { anything: true })).toEqual([]);
  });

  test("only problems the restore introduces count", () => {
    const live = { _id: id, status: "Archived", cycle: "2026-fall" }; // already invalid
    const after = { _id: id, status: "Archived" }; // and now missing cycle too
    expect(newSchemaProblems(Thing, after, live)).toEqual(["cycle is required by the app but missing"]);
    expect(newSchemaProblems(Thing, live, live)).toEqual([]);
  });

  test("resultOf applies $set/$unset paths in memory without touching the original", () => {
    const live = { _id: id, cycle: "2026-fall", nested: { level: 1, keep: true }, ownerId: new ObjectId() };
    const after = resultOf({ kind: "update", update: { $set: { "nested.level": -1, status: "Open" }, $unset: { cycle: "" } } }, live);
    expect(after).toEqual({ _id: id, nested: { level: -1, keep: true }, ownerId: live.ownerId, status: "Open" });
    expect(after.ownerId).toBeInstanceOf(ObjectId);
    expect(live.cycle).toBe("2026-fall");
    const problems = newSchemaProblems(Thing, after, live);
    expect(problems).toHaveLength(2);
    expect(problems).toEqual(expect.arrayContaining(["cycle is required by the app but missing", expect.stringMatching(/^nested.level: .*minimum/)]));
  });
});
