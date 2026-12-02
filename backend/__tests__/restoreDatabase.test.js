const { MongoClient, ObjectId } = require("mongoose").mongo;
const { parseArgs, readIdentity, restoreIntoDb } = require("../scripts/restoreDatabase");
const { buildPayload, serializeRecord } = require("../services/dbBackups/format");

describe("parseArgs", () => {
  test("parses --list", () => {
    expect(parseArgs(["--list"])).toMatchObject({ list: true, download: null, restoreFile: null });
  });

  test("parses --download with --out", () => {
    expect(parseArgs(["--download", "latest", "--out", "b.age"])).toMatchObject({ download: "latest", out: "b.age" });
  });

  test("parses --restore-file with key, target and drop", () => {
    expect(parseArgs(["--restore-file", "b.age", "--key", "k.txt", "--target-db", "scratch", "--drop"])).toMatchObject({
      restoreFile: "b.age",
      key: "k.txt",
      targetDb: "scratch",
      drop: true,
    });
  });

  test.each([
    [[]],
    [["--list", "--download", "latest", "--out", "b.age"]],
    [["--download", "latest"]],
    [["--restore-file", "b.age"]],
    [["--bogus"]],
  ])("rejects %p", (argv) => {
    expect(() => parseArgs(argv)).toThrow();
  });
});

describe("readIdentity", () => {
  test("finds the key among age-keygen's comment lines", () => {
    const file = "# created: 2026-11-21\n# public key: age1abc\nAGE-SECRET-KEY-1QQQ\n";
    expect(readIdentity(file)).toBe("AGE-SECRET-KEY-1QQQ");
    expect(readIdentity("Public key: age1abc\r\nAGE-SECRET-KEY-1ZZZ")).toBe("AGE-SECRET-KEY-1ZZZ");
  });

  test("rejects a file without a private key", () => {
    expect(() => readIdentity("age1abc")).toThrow(/No AGE-SECRET-KEY/);
  });
});

const uri = process.env.BACKUP_TEST_MONGO_URI;
(uri ? describe : describe.skip)("restoreIntoDb against MongoDB", () => {
  let client;
  let target;
  const docs = [
    { _id: new ObjectId(), email: "a@ucsd.edu", createdAt: new Date("2026-10-01T00:00:00Z") },
    { _id: new ObjectId(), email: "b@ucsd.edu", createdAt: new Date("2026-10-02T00:00:00Z") },
  ];
  const { payload } = buildPayload({
    sourceDb: "tcg",
    collections: [
      { name: "applications", indexes: [{ v: 2, key: { _id: 1 }, name: "_id_" }, { v: 2, key: { email: 1 }, name: "email_1", unique: true }], docs },
      { name: "admins", indexes: [], docs: [{ _id: new ObjectId(), email: "boss@ucsd.edu" }] },
    ],
  });

  beforeAll(async () => {
    client = await MongoClient.connect(uri);
    target = client.db(`restore_cli_test_${Date.now()}`);
  });

  afterAll(async () => {
    if (target) await target.dropDatabase();
    if (client) await client.close();
  });

  test("copies every record exactly and recreates indexes", async () => {
    expect(await restoreIntoDb(target, payload)).toEqual({ applications: 2, admins: 1 });
    const apps = await target.collection("applications").find({}).sort({ email: 1 }).toArray();
    expect(apps.map(serializeRecord)).toEqual(docs.map(serializeRecord));
    const indexes = await target.collection("applications").indexes();
    expect(indexes.find((i) => i.name === "email_1")).toMatchObject({ unique: true });
  });

  test("refuses a non-empty database unless --drop", async () => {
    await expect(restoreIntoDb(target, payload)).rejects.toThrow(/not empty/);
    await target.collection("applications").insertOne({ email: "extra@ucsd.edu" });
    expect(await restoreIntoDb(target, payload, { drop: true })).toEqual({ applications: 2, admins: 1 });
    expect(await target.collection("applications").countDocuments()).toBe(2);
  });
});
