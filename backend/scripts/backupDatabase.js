// Nightly encrypted database backup (runs as a Railway cron service; see docs/DATABASE_BACKUPS.md).
// mongodump (app DB only) -> age public-key encryption -> one document in the backups database.
const { spawn } = require("child_process");
const {
  DEFAULT_BACKUP_DB,
  BACKUP_COLLECTION,
  RETENTION_DAYS,
  MAX_BACKUP_BYTES,
  BACKUP_FORMAT,
  validateEnv,
  getSourceDbName,
  buildBackupDoc,
  redact,
} = require("../services/dbBackups/format");

// A hung dump would never report failure (and keeps billing), so cap how long it may run
const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;

// Runs `mongodump | age` and resolves with the encrypted archive
const dumpAndEncrypt = ({ uri, sourceDb, recipient, timeoutMs = DEFAULT_TIMEOUT_MS }) =>
  new Promise((resolve, reject) => {
    const dump = spawn("mongodump", [`--uri=${uri}`, `--db=${sourceDb}`, "--archive", "--gzip"], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    const age = spawn("age", ["--encrypt", "--recipient", recipient.trim()], {
      stdio: ["pipe", "pipe", "pipe"],
    });

    const chunks = [];
    const stderr = { mongodump: "", age: "" };
    const exits = {};
    let failed = false;

    // Only signal children that actually started: killing one that failed to spawn
    // (no pid yet) can signal the whole process group
    const stop = (child) => {
      if (child.pid !== undefined && child.exitCode === null) child.kill();
    };

    const timer = setTimeout(
      () => fail(new Error(`timed out after ${Math.round(timeoutMs / 1000)}s`)),
      timeoutMs
    );

    const fail = (err) => {
      if (failed) return;
      failed = true;
      clearTimeout(timer);
      stop(dump);
      stop(age);
      reject(err);
    };

    const finish = (name, code) => {
      exits[name] = code;
      if (code !== 0) {
        const tail = stderr[name].trim().split("\n").slice(-5).join("\n");
        return fail(new Error(`${name} exited with code ${code}: ${redact(tail)}`));
      }
      if (exits.mongodump === 0 && exits.age === 0 && !failed) {
        clearTimeout(timer);
        resolve(Buffer.concat(chunks));
      }
    };

    dump.stdout.pipe(age.stdin);
    age.stdin.on("error", fail); // EPIPE if age dies early
    age.stdout.on("data", (chunk) => chunks.push(chunk));
    dump.stderr.on("data", (d) => (stderr.mongodump += d));
    age.stderr.on("data", (d) => (stderr.age += d));
    dump.on("error", (err) => fail(new Error(`could not start mongodump: ${err.message}`)));
    age.on("error", (err) => fail(new Error(`could not start age: ${err.message}`)));
    dump.on("close", (code) => finish("mongodump", code));
    age.on("close", (code) => finish("age", code));
  });

// Stores the backup and makes sure old ones expire after RETENTION_DAYS
const saveBackup = async (uri, backupDb, doc) => {
  // Driver bundled with mongoose; a small dedicated client instead of config/db.js
  const { MongoClient } = require("mongoose").mongo;
  const client = new MongoClient(uri, { maxPoolSize: 2, serverSelectionTimeoutMS: 15000 });
  try {
    await client.connect();
    const collection = client.db(backupDb).collection(BACKUP_COLLECTION);
    await collection.createIndex(
      { createdAt: 1 },
      { name: "createdAt_ttl", expireAfterSeconds: RETENTION_DAYS * 24 * 60 * 60 }
    );
    const { insertedId } = await collection.insertOne(doc);
    return insertedId;
  } finally {
    await client.close();
  }
};

const main = async (env = process.env) => {
  let stage = "validating environment";
  try {
    const errors = validateEnv(env);
    if (errors.length) throw new Error(errors.join("; "));
    const uri = env.BACKUP_MONGO_URI;
    const backupDb = env.BACKUP_DB_NAME || DEFAULT_BACKUP_DB;
    const sourceDb = getSourceDbName(uri, backupDb);

    stage = "dumping and encrypting";
    const started = Date.now();
    const encrypted = await dumpAndEncrypt({
      uri,
      sourceDb,
      recipient: env.BACKUP_ENCRYPTION_PUBLIC_KEY,
      timeoutMs: Number(env.BACKUP_TIMEOUT_SECONDS) * 1000 || DEFAULT_TIMEOUT_MS,
    });

    stage = "saving backup";
    const doc = buildBackupDoc(encrypted, { sourceDb });
    const id = await saveBackup(uri, backupDb, doc);
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    console.log(
      `Backup ${id} saved to ${backupDb}.${BACKUP_COLLECTION}: ${doc.sizeBytes} bytes, ` +
        `sha256 ${doc.sha256.slice(0, 12)}…, ${seconds}s`
    );

    if (env.BACKUP_HEARTBEAT_URL) {
      stage = "pinging heartbeat";
      try {
        await fetch(env.BACKUP_HEARTBEAT_URL, { signal: AbortSignal.timeout(10000) });
      } catch (err) {
        // The backup itself succeeded; a missed ping just shows up as an alert
        console.warn(`Backup saved, but the heartbeat ping failed: ${err.message}`);
      }
    }
  } catch (err) {
    console.error(`Backup failed while ${stage}: ${redact(err.message)}`);
    process.exitCode = 1;
  }
};

if (require.main === module) {
  main();
}

module.exports = {
  redact,
  dumpAndEncrypt,
  saveBackup,
  main,
  DEFAULT_BACKUP_DB,
  BACKUP_COLLECTION,
  RETENTION_DAYS,
  MAX_BACKUP_BYTES,
  BACKUP_FORMAT,
  validateEnv,
  getSourceDbName,
  buildBackupDoc,
};
