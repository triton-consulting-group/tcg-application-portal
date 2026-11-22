// List, download, or fully restore encrypted backups (see docs/DATABASE_BACKUPS.md).
// Single records are restored from the admin portal; this script is for whole-database recovery.
//
//   node scripts/restoreDatabase.js --list
//   node scripts/restoreDatabase.js --download latest --out backup.age
//   node scripts/restoreDatabase.js --download <id> --out backup.age
//   node scripts/restoreDatabase.js --restore-file backup.age --key tcg-db-backup.key [--target-db <name>] [--drop]
//
// --restore-file decrypts on this machine and copies every collection and index into --target-db,
// which defaults to "<app db>_restore". It refuses to write into a non-empty database unless --drop
// is given, which first drops the collections being restored.
//
// Connects with BACKUP_MONGO_URI, or MONGO_URI if that isn't set.
require("dotenv").config();
const fs = require("fs");
const { DEFAULT_BACKUP_DB, BACKUP_COLLECTION, redact, sha256, decodePayload, parseRecord } = require("../services/dbBackups/format");

const USAGE =
  "Usage: node scripts/restoreDatabase.js --list\n" +
  "       node scripts/restoreDatabase.js --download <id|latest> --out <file>\n" +
  "       node scripts/restoreDatabase.js --restore-file <file> --key <keyfile> [--target-db <name>] [--drop]";

const parseArgs = (argv) => {
  const args = { list: false, download: null, out: null, restoreFile: null, key: null, targetDb: null, drop: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--list") args.list = true;
    else if (argv[i] === "--download") args.download = argv[++i] || null;
    else if (argv[i] === "--out") args.out = argv[++i] || null;
    else if (argv[i] === "--restore-file") args.restoreFile = argv[++i] || null;
    else if (argv[i] === "--key") args.key = argv[++i] || null;
    else if (argv[i] === "--target-db") args.targetDb = argv[++i] || null;
    else if (argv[i] === "--drop") args.drop = true;
    else throw new Error(`Unknown argument: ${argv[i]}`);
  }
  const modes = [args.list, Boolean(args.download), Boolean(args.restoreFile)].filter(Boolean).length;
  if (modes !== 1) throw new Error("Pass exactly one of --list, --download or --restore-file");
  if (args.download && !args.out) throw new Error("--download needs --out <file>");
  if (args.restoreFile && !args.key) throw new Error("--restore-file needs --key <keyfile>");
  return args;
};

// The private key from a key file, ignoring age-keygen's comment lines
const readIdentity = (text) => {
  const line = text.split(/\r?\n/).map((l) => l.trim()).find((l) => l.startsWith("AGE-SECRET-KEY-"));
  if (!line) throw new Error("No AGE-SECRET-KEY found in the key file");
  return line;
};

const listBackups = async (collection) => {
  const backups = await collection.find({}, { projection: { data: 0, manifest: 0 } }).sort({ createdAt: -1 }).toArray();
  if (!backups.length) {
    console.log("No backups found.");
    return;
  }
  for (const b of backups) {
    const kb = (b.sizeBytes / 1024).toFixed(0).padStart(7);
    console.log(`${b._id}  ${b.createdAt.toISOString()}  ${kb} KB  ${(b.trigger || "").padEnd(9)} ${b.sourceDb}`);
  }
};

const downloadBackup = async (collection, which, outFile, { ObjectId }) => {
  if (fs.existsSync(outFile)) throw new Error(`${outFile} already exists; refusing to overwrite`);
  const backup =
    which === "latest"
      ? await collection.findOne({}, { sort: { createdAt: -1 } })
      : await collection.findOne({ _id: new ObjectId(which) });
  if (!backup) throw new Error(`No backup found for ${which}`);

  const data = Buffer.from(backup.data.buffer);
  if (sha256(data) !== backup.sha256) throw new Error("Checksum mismatch: the stored backup is corrupt");

  // Encrypted, but still keep it readable only by the current user
  fs.writeFileSync(outFile, data, { mode: 0o600 });
  console.log(
    `Saved backup ${backup._id} from ${backup.createdAt.toISOString()} (${data.length} bytes) to ${outFile}.\n` +
      `Restore it into a scratch database with:\n` +
      `  node scripts/restoreDatabase.js --restore-file ${outFile} --key <private-key-file>`
  );
};

// Copies every collection and its indexes from a decrypted payload into `db`; returns counts
const restoreIntoDb = async (db, payload, { drop = false } = {}) => {
  const names = Object.keys(payload.collections);
  const existing = (await db.listCollections({}, { nameOnly: true }).toArray()).map((c) => c.name);
  if (!drop && existing.length) {
    throw new Error(`Database "${db.databaseName}" is not empty; choose another --target-db or pass --drop`);
  }
  const counts = {};
  for (const name of names) {
    if (existing.includes(name)) await db.collection(name).drop();
    await db.createCollection(name);
    const indexes = (payload.meta.indexes[name] || [])
      .filter((index) => index.name !== "_id_")
      .map(({ v, ns, ...index }) => index);
    if (indexes.length) await db.collection(name).createIndexes(indexes);
    const docs = payload.collections[name].map(parseRecord);
    for (let i = 0; i < docs.length; i += 1000) {
      await db.collection(name).insertMany(docs.slice(i, i + 1000), { ordered: true });
    }
    counts[name] = docs.length;
  }
  return counts;
};

const restoreFromFile = async (client, { restoreFile, key, targetDb, drop }) => {
  const { decryptWithIdentity } = require("../services/dbBackups/crypto");
  const identity = readIdentity(fs.readFileSync(key, "utf8"));
  const payload = decodePayload(await decryptWithIdentity(fs.readFileSync(restoreFile), identity));
  const target = targetDb || `${payload.meta.sourceDb}_restore`;
  if (target === (process.env.BACKUP_DB_NAME || DEFAULT_BACKUP_DB)) {
    throw new Error("Refusing to restore into the backups database");
  }
  if (target === payload.meta.sourceDb) {
    console.log(`⚠️  Restoring over the live database "${target}".`);
  }
  const counts = await restoreIntoDb(client.db(target), payload, { drop });
  console.log(`Restored backup from ${payload.meta.createdAt} into "${target}":`);
  for (const [name, count] of Object.entries(counts)) console.log(`  ${name.padEnd(24)} ${count}`);
};

const main = async () => {
  let client;
  try {
    const args = parseArgs(process.argv.slice(2));
    const uri = process.env.BACKUP_MONGO_URI || process.env.MONGO_URI;
    if (!uri) throw new Error("Set BACKUP_MONGO_URI or MONGO_URI");

    const { MongoClient, ObjectId } = require("mongoose").mongo;
    client = new MongoClient(uri, { serverSelectionTimeoutMS: 15000 });
    await client.connect();
    const backups = client.db(process.env.BACKUP_DB_NAME || DEFAULT_BACKUP_DB).collection(BACKUP_COLLECTION);

    if (args.list) await listBackups(backups);
    else if (args.download) await downloadBackup(backups, args.download, args.out, { ObjectId });
    else await restoreFromFile(client, args);
  } catch (err) {
    console.error(redact(err.message));
    if (/argument|--list|--download|--out|--restore-file|--key/.test(err.message)) console.error(USAGE);
    process.exitCode = 1;
  } finally {
    if (client) await client.close();
  }
};

if (require.main === module) {
  main();
}

module.exports = { parseArgs, readIdentity, restoreIntoDb };
