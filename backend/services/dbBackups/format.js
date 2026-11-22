// Shared helpers and constants for encrypted database backups (see docs/DATABASE_BACKUPS.md).
//
// Backup format "ejson-gzip+age": a JSON payload, gzipped, then age-encrypted to a public key.
//   { version, meta: { createdAt, sourceDb, counts, indexes }, collections: { name: [recordString] } }
// Each record is kept as its canonical Extended JSON string so the browser can send back the
// exact text, and the server can prove it came from the backup by comparing sha256 hashes
// against the backup's manifest (the server itself can never decrypt a backup).
const crypto = require("crypto");
const zlib = require("zlib");
const { EJSON } = require("mongoose").mongo.BSON;

const DEFAULT_BACKUP_DB = "tcg_backups";
const BACKUP_COLLECTION = "db_backups";
const RETENTION_DAYS = 30;
// MongoDB documents max out at 16 MB; leave headroom for the metadata fields
const MAX_BACKUP_BYTES = 15 * 1024 * 1024;
const BACKUP_FORMAT = "ejson-gzip+age";
const PAYLOAD_VERSION = 1;
// Collections whose records can be restored from the admin portal (admins deliberately excluded)
const RESTORABLE_COLLECTIONS = ["applications", "casegroupassignments", "users"];

const sha256 = (data) => crypto.createHash("sha256").update(data).digest("hex");

// Returns a problem with an age public key, or null when it looks valid
const recipientError = (recipient) => {
  if (!recipient) return "BACKUP_ENCRYPTION_PUBLIC_KEY is not set";
  if (!/^age1[0-9a-z]+$/.test(recipient.trim())) {
    return "BACKUP_ENCRYPTION_PUBLIC_KEY must be an age public key (starts with age1)";
  }
  return null;
};

// Returns a list of problems with the environment (empty when it is usable)
const validateEnv = (env) => {
  const errors = [];
  if (!env.BACKUP_MONGO_URI) errors.push("BACKUP_MONGO_URI is not set");
  const problem = recipientError(env.BACKUP_ENCRYPTION_PUBLIC_KEY);
  if (problem) errors.push(problem);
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

// Canonical Extended JSON keeps exact types (ObjectId, Date, Long...) and is deterministic
const serializeRecord = (doc) => EJSON.stringify(doc, { relaxed: false });
const parseRecord = (text) => EJSON.parse(text, { relaxed: false });

// A stable string key for an _id, given its canonical-JSON form ({"$oid": "..."} -> hex)
const idKey = (jsonId) =>
  jsonId && typeof jsonId === "object" && typeof jsonId.$oid === "string"
    ? jsonId.$oid
    : JSON.stringify(jsonId);

// The same key computed from a live BSON document's _id
const idKeyOf = (doc) => idKey(EJSON.serialize({ _id: doc._id }, { relaxed: false })._id);

// Builds the (unencrypted) payload plus the manifest of record hashes and per-collection counts.
// `collections` is [{ name, indexes, docs }] as read from the database.
const buildPayload = ({ sourceDb, createdAt = new Date(), collections }) => {
  const payload = {
    version: PAYLOAD_VERSION,
    meta: { createdAt: createdAt.toISOString(), sourceDb, counts: {}, indexes: {} },
    collections: {},
  };
  const manifest = [];
  for (const { name, indexes = [], docs } of collections) {
    const records = docs.map(serializeRecord);
    payload.collections[name] = records;
    payload.meta.counts[name] = records.length;
    payload.meta.indexes[name] = indexes;
    if (RESTORABLE_COLLECTIONS.includes(name)) {
      docs.forEach((doc, i) => manifest.push({ c: name, id: idKeyOf(doc), h: sha256(records[i]) }));
    }
  }
  return { payload, manifest, counts: payload.meta.counts };
};

const encodePayload = (payload) => zlib.gzipSync(Buffer.from(JSON.stringify(payload)));
const decodePayload = (bytes) => JSON.parse(zlib.gunzipSync(Buffer.from(bytes)).toString("utf8"));

// The document stored for one backup; `data` is the encrypted payload
const buildBackupDoc = (encrypted, { sourceDb, now = new Date(), format = BACKUP_FORMAT, ...extra }) => {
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
    sha256: sha256(encrypted),
    format,
    ...extra,
    data: Buffer.from(encrypted),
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
  PAYLOAD_VERSION,
  RESTORABLE_COLLECTIONS,
  sha256,
  recipientError,
  validateEnv,
  getSourceDbName,
  serializeRecord,
  parseRecord,
  idKey,
  idKeyOf,
  buildPayload,
  encodePayload,
  decodePayload,
  buildBackupDoc,
  redact,
};
