// Makes one encrypted backup of the app database and stores it in the backups database.
// Uses the app's existing mongoose connection; the server only ever holds the public key.
const mongoose = require("mongoose");
const format = require("./format");
const { encryptForRecipient } = require("./crypto");
const store = require("./store");

// Every collection in the app database: its index definitions and all documents
const readCollections = async (appDb) => {
  const infos = await appDb.listCollections({}, { nameOnly: false }).toArray();
  const names = infos
    .filter((info) => (info.type || "collection") === "collection" && !info.name.startsWith("system."))
    .map((info) => info.name)
    .sort();
  return Promise.all(
    names.map(async (name) => ({
      name,
      indexes: await appDb.collection(name).indexes(),
      docs: await appDb.collection(name).find({}).toArray(),
    }))
  );
};

const pingHeartbeat = async (url, logger) => {
  try {
    await fetch(url, { signal: AbortSignal.timeout(10000) });
  } catch (err) {
    // The backup itself succeeded; a missed ping just shows up as an alert
    logger.warn(`Backup saved, but the heartbeat ping failed: ${err.message}`);
  }
};

// Returns the new backup's id. `trigger` is nightly | manual | scheduled.
const createBackup = async ({
  connection = mongoose.connection,
  env = process.env,
  trigger,
  requestedBy = null,
  note = "",
  jobId = null,
  now = new Date(),
  logger = console,
}) => {
  const problem = format.recipientError(env.BACKUP_ENCRYPTION_PUBLIC_KEY);
  if (problem) throw new Error(problem);

  const appDb = connection.db;
  const sourceDb = appDb.databaseName;
  if (sourceDb === store.backupDbName(env)) {
    throw new Error("The app database and the backups database must be different");
  }

  const collections = await readCollections(appDb);
  const { payload, manifest, counts } = format.buildPayload({ sourceDb, createdAt: now, collections });
  const encrypted = await encryptForRecipient(format.encodePayload(payload), env.BACKUP_ENCRYPTION_PUBLIC_KEY);
  const doc = format.buildBackupDoc(encrypted, { sourceDb, now, manifest, counts, trigger, requestedBy, note, jobId });
  const id = await store.insertBackup(store.getBackupDb(connection, env), doc);

  if (env.BACKUP_HEARTBEAT_URL && trigger === "nightly") await pingHeartbeat(env.BACKUP_HEARTBEAT_URL, logger);
  return id;
};

module.exports = { readCollections, createBackup };
