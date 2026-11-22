// Make one encrypted backup right now from the command line (see docs/DATABASE_BACKUPS.md).
// Nightly and portal-triggered backups run inside the backend; this is for one-offs and testing.
//
//   node scripts/backupDatabase.js [--note "before rebuild"]
//
// Uses MONGO_URI (the app database) and BACKUP_ENCRYPTION_PUBLIC_KEY (the public key).
require("dotenv").config();
const mongoose = require("mongoose");
const { createBackup } = require("../services/dbBackups/createBackup");
const { recipientError, redact } = require("../services/dbBackups/format");

const parseNote = (argv) => {
  const i = argv.indexOf("--note");
  return i === -1 ? "" : argv[i + 1] || "";
};

const main = async () => {
  try {
    const problem = recipientError(process.env.BACKUP_ENCRYPTION_PUBLIC_KEY);
    if (problem) throw new Error(problem);
    if (!process.env.MONGO_URI) throw new Error("MONGO_URI is not set");
    await mongoose.connect(process.env.MONGO_URI, { serverSelectionTimeoutMS: 15000 });
    const id = await createBackup({ trigger: "manual", requestedBy: "command line", note: parseNote(process.argv.slice(2)) });
    console.log(`Backup ${id} saved.`);
  } catch (err) {
    console.error(`Backup failed: ${redact(err.message)}`);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
};

if (require.main === module) {
  main();
}

module.exports = { parseNote };
