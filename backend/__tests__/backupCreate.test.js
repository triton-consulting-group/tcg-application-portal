// Real encryption is covered in backupFormat.test.js; here it's replaced by a reversible stand-in
jest.mock("../services/dbBackups/crypto", () => ({
  encryptForRecipient: async (bytes) => Buffer.concat([Buffer.from("ENC:"), Buffer.from(bytes)]),
}));

const { MongoClient, ObjectId } = require("mongoose").mongo;
const { createBackup } = require("../services/dbBackups/createBackup");
const { startBackupScheduler } = require("../services/dbBackups");
const { decodePayload, serializeRecord, sha256 } = require("../services/dbBackups/format");
const store = require("../services/dbBackups/store");

const RECIPIENT = "age1ql3z7hjy54pw3hyww5ayyfg7zqgvc7w3j2elw8zmrj2kg5sfn9aqmcac8p";

describe("startBackupScheduler", () => {
  const logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };

  test("stays off in tests, when disabled, or without a public key", () => {
    expect(startBackupScheduler({ env: { NODE_ENV: "test", BACKUP_ENCRYPTION_PUBLIC_KEY: RECIPIENT }, logger })).toBeNull();
    expect(startBackupScheduler({ env: { BACKUP_SCHEDULER_DISABLED: "true", BACKUP_ENCRYPTION_PUBLIC_KEY: RECIPIENT }, logger })).toBeNull();
    expect(startBackupScheduler({ env: {}, logger })).toBeNull();
    expect(logger.warn).toHaveBeenCalledWith(expect.stringMatching(/backups are off: BACKUP_ENCRYPTION_PUBLIC_KEY is not set/));
  });
});

describe("createBackup", () => {
  test("refuses to run without a valid public key", async () => {
    await expect(createBackup({ connection: {}, env: {}, trigger: "manual" })).rejects.toThrow(/not set/);
  });

  test("refuses to back up the backups database into itself", async () => {
    const connection = { db: { databaseName: "tcg_backups" } };
    await expect(
      createBackup({ connection, env: { BACKUP_ENCRYPTION_PUBLIC_KEY: RECIPIENT }, trigger: "manual" })
    ).rejects.toThrow(/must be different/);
  });
});

const uri = process.env.BACKUP_TEST_MONGO_URI;
(uri ? describe : describe.skip)("createBackup against MongoDB", () => {
  let client;
  let appDb;
  let backupDb;
  let connection;
  const env = { BACKUP_ENCRYPTION_PUBLIC_KEY: RECIPIENT };

  beforeAll(async () => {
    const suffix = Date.now();
    client = await MongoClient.connect(uri);
    appDb = client.db(`backup_create_app_${suffix}`);
    env.BACKUP_DB_NAME = `backup_create_store_${suffix}`;
    backupDb = client.db(env.BACKUP_DB_NAME);
    connection = { db: appDb, getClient: () => client };
    await appDb.collection("applications").insertMany([
      { _id: new ObjectId(), email: "a@ucsd.edu", createdAt: new Date("2026-10-01T00:00:00Z") },
      { _id: new ObjectId(), email: "b@ucsd.edu", createdAt: new Date("2026-10-02T00:00:00Z") },
    ]);
    await appDb.collection("applications").createIndex({ email: 1 }, { unique: true });
    await appDb.collection("admins").insertOne({ email: "boss@ucsd.edu", role: "super_admin" });
  });

  afterAll(async () => {
    if (appDb) await appDb.dropDatabase();
    if (backupDb) await backupDb.dropDatabase();
    if (client) await client.close();
  });

  test("stores an encrypted backup of every collection with a manifest", async () => {
    const id = await createBackup({ connection, env, trigger: "manual", requestedBy: "boss@ucsd.edu", note: "before rebuild" });
    const doc = await store.getBackupData(backupDb, id.toHexString());

    expect(doc).toMatchObject({
      sourceDb: appDb.databaseName,
      trigger: "manual",
      requestedBy: "boss@ucsd.edu",
      note: "before rebuild",
      format: "ejson-gzip+age",
      counts: { admins: 1, applications: 2 },
    });
    const data = Buffer.from(doc.data.buffer);
    expect(data.subarray(0, 4).toString()).toBe("ENC:");
    expect(doc.sha256).toBe(sha256(data));

    const payload = decodePayload(data.subarray(4));
    const apps = await appDb.collection("applications").find({}).toArray();
    expect(payload.collections.applications.sort()).toEqual(apps.map(serializeRecord).sort());
    expect(payload.meta.indexes.applications.map((i) => i.name)).toEqual(["_id_", "email_1"]);

    // every record of every collection is fingerprinted, in its own collection
    expect((await backupDb.collection("db_backups").findOne({ _id: id })).manifest).toBeUndefined();
    const manifest = await backupDb.collection("db_backup_manifests").find({ backupId: id }).toArray();
    expect(manifest.map((m) => m.c).sort()).toEqual(["admins", "applications", "applications"]);
    expect(await store.getManifestHash(backupDb, id.toHexString(), "applications", apps[0]._id.toHexString())).toBe(
      sha256(serializeRecord(apps[0]))
    );
    const admin = await appDb.collection("admins").findOne({});
    expect(await store.getManifestHash(backupDb, id.toHexString(), "admins", admin._id.toHexString())).toBe(
      sha256(serializeRecord(admin))
    );
  });
});

describe("startBackupSchedulerOnConnect", () => {
  const { EventEmitter } = require("events");
  const { startBackupSchedulerOnConnect } = require("../services/dbBackups");

  test("waits for the connection before starting", () => {
    const connection = Object.assign(new EventEmitter(), { readyState: 2 });
    const logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
    // env without a public key: starting just logs that backups are off, which shows it ran
    expect(startBackupSchedulerOnConnect({ connection, env: {}, logger })).toBeNull();
    expect(logger.warn).not.toHaveBeenCalled();
    connection.emit("connected");
    expect(logger.warn).toHaveBeenCalledWith(expect.stringMatching(/backups are off/));
  });

  test("starts right away when already connected", () => {
    const connection = Object.assign(new EventEmitter(), { readyState: 1 });
    const logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
    startBackupSchedulerOnConnect({ connection, env: {}, logger });
    expect(logger.warn).toHaveBeenCalledWith(expect.stringMatching(/backups are off/));
  });
});
