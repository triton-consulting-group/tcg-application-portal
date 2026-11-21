// List or download encrypted backups made by backupDatabase.js (see docs/DATABASE_BACKUPS.md).
// This never decrypts: decrypt offline with the age private key, then pipe into mongorestore.
//
//   node scripts/restoreDatabase.js --list
//   node scripts/restoreDatabase.js --download latest --out backup.age
//   node scripts/restoreDatabase.js --download <id> --out backup.age
//
// Connects with BACKUP_MONGO_URI (any user that can read the backups database).
require("dotenv").config();
const crypto = require("crypto");
const fs = require("fs");
const { DEFAULT_BACKUP_DB, BACKUP_COLLECTION, redact } = require("./backupDatabase");

const USAGE =
  "Usage: node scripts/restoreDatabase.js --list\n" +
  "       node scripts/restoreDatabase.js --download <id|latest> --out <file>";

const parseArgs = (argv) => {
  const args = { list: false, download: null, out: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--list") args.list = true;
    else if (argv[i] === "--download") args.download = argv[++i] || null;
    else if (argv[i] === "--out") args.out = argv[++i] || null;
    else throw new Error(`Unknown argument: ${argv[i]}`);
  }
  if (args.list === Boolean(args.download)) throw new Error("Pass exactly one of --list or --download");
  if (args.download && !args.out) throw new Error("--download needs --out <file>");
  return args;
};

const listBackups = async (collection) => {
  const backups = await collection
    .find({}, { projection: { data: 0 } })
    .sort({ createdAt: -1 })
    .toArray();
  if (!backups.length) {
    console.log("No backups found.");
    return;
  }
  for (const b of backups) {
    const kb = (b.sizeBytes / 1024).toFixed(0).padStart(7);
    console.log(`${b._id}  ${b.createdAt.toISOString()}  ${kb} KB  ${b.sourceDb}`);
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
  const sha256 = crypto.createHash("sha256").update(data).digest("hex");
  if (sha256 !== backup.sha256) throw new Error("Checksum mismatch: the stored backup is corrupt");

  // Encrypted, but still keep it readable only by the current user
  fs.writeFileSync(outFile, data, { mode: 0o600 });
  console.log(
    `Saved backup ${backup._id} from ${backup.createdAt.toISOString()} (${data.length} bytes) to ${outFile}.\n` +
      `Decrypt and restore into a scratch database first:\n` +
      `  age -d -i <private-key-file> ${outFile} | mongorestore --uri="<uri>" --archive --gzip ` +
      `--nsFrom='${backup.sourceDb}.*' --nsTo='${backup.sourceDb}_restore.*'`
  );
};

const main = async () => {
  let client;
  try {
    const args = parseArgs(process.argv.slice(2));
    if (!process.env.BACKUP_MONGO_URI) throw new Error("BACKUP_MONGO_URI is not set");

    const { MongoClient, ObjectId } = require("mongoose").mongo;
    client = new MongoClient(process.env.BACKUP_MONGO_URI, { serverSelectionTimeoutMS: 15000 });
    await client.connect();
    const collection = client
      .db(process.env.BACKUP_DB_NAME || DEFAULT_BACKUP_DB)
      .collection(BACKUP_COLLECTION);

    if (args.list) await listBackups(collection);
    else await downloadBackup(collection, args.download, args.out, { ObjectId });
  } catch (err) {
    console.error(redact(err.message));
    if (/argument|--list|--download|--out/.test(err.message)) console.error(USAGE);
    process.exitCode = 1;
  } finally {
    if (client) await client.close();
  }
};

if (require.main === module) {
  main();
}

module.exports = { parseArgs };
