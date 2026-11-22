// Shared helpers and constants for encrypted database backups (see docs/DATABASE_BACKUPS.md).
const crypto = require("crypto");

const DEFAULT_BACKUP_DB = "tcg_backups";
const BACKUP_COLLECTION = "db_backups";
const RETENTION_DAYS = 30;
// MongoDB documents max out at 16 MB; leave headroom for the metadata fields
const MAX_BACKUP_BYTES = 15 * 1024 * 1024;
const BACKUP_FORMAT = "mongodump-archive-gzip+age";

// Returns a list of problems with the environment (empty when it is usable)
const validateEnv = (env) => {
  const errors = [];
  if (!env.BACKUP_MONGO_URI) errors.push("BACKUP_MONGO_URI is not set");
  if (!env.BACKUP_ENCRYPTION_PUBLIC_KEY) {
    errors.push("BACKUP_ENCRYPTION_PUBLIC_KEY is not set");
  } else if (!env.BACKUP_ENCRYPTION_PUBLIC_KEY.trim().startsWith("age1")) {
    errors.push("BACKUP_ENCRYPTION_PUBLIC_KEY must be an age public key (starts with age1)");
  }
  return errors;
};

// The app database named in the connection string path, e.g. mongodb+srv://u:p@host/<db>?opts
const getSourceDbName = (uri, backupDb = DEFAULT_BACKUP_DB) => {
  const match = /^mongodb(?:\+srv)?:\/\/(?:[^@/]*@)?[^/?]*\/([^?]*)/.exec(uri || "");
  const dbName = match ? decodeURIComponent(match[1]) : "";
  if (!dbName) {
    throw new Error("BACKUP_MONGO_URI must include the app database name in its path");
  }
  if (dbName === backupDb) {
    throw new Error("BACKUP_MONGO_URI must point at the app database, not the backups database");
  }
  return dbName;
};

// The document stored for one backup; `data` is the encrypted archive
const buildBackupDoc = (encrypted, { sourceDb, now = new Date() }) => {
  if (!encrypted || encrypted.length === 0) {
    throw new Error("Encrypted backup is empty");
  }
  if (encrypted.length > MAX_BACKUP_BYTES) {
    throw new Error(
      `Encrypted backup is ${encrypted.length} bytes, over the ${MAX_BACKUP_BYTES}-byte document limit`
    );
  }
  return {
    createdAt: now,
    sourceDb,
    sizeBytes: encrypted.length,
    sha256: crypto.createHash("sha256").update(encrypted).digest("hex"),
    format: BACKUP_FORMAT,
    data: encrypted,
  };
};

// Strip credentials from connection strings before anything reaches the logs
const redact = (text) => String(text).replace(/\/\/[^@\s/]*@/g, "//<credentials>@");

module.exports = {
  DEFAULT_BACKUP_DB,
  BACKUP_COLLECTION,
  RETENTION_DAYS,
  MAX_BACKUP_BYTES,
  BACKUP_FORMAT,
  validateEnv,
  getSourceDbName,
  buildBackupDoc,
  redact,
};
