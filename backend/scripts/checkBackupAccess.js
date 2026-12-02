// Read-only check: can the app's database user use the backups database (tcg_backups)?
// It asks MongoDB which roles the connected user has; it writes nothing.
//
//   MONGO_URI="<production connection string>" node scripts/checkBackupAccess.js
//
// Reads MONGO_URI from the environment (or backend/.env). The connection string is never printed.
require("dotenv").config();
const { MongoClient } = require("mongoose").mongo;
const { DEFAULT_BACKUP_DB, redact } = require("../services/dbBackups/format");

// Built-in roles that include reading and writing a database (and creating its indexes)
const WRITE_ANY = ["readWriteAnyDatabase", "dbAdminAnyDatabase", "root", "atlasAdmin", "__system"];
const WRITE_ONE = ["readWrite", "dbOwner"];
const NEEDED = ["find", "insert", "update", "remove", "createIndex"];

const canUseBackups = ({ roles = [], privileges = [] }, backupDb) => {
  if (roles.some((r) => WRITE_ANY.includes(r.role) || (WRITE_ONE.includes(r.role) && r.db === backupDb))) return true;
  // custom roles: check the actual actions granted on the backups database (or on every database)
  const actions = new Set(
    privileges
      .filter((p) => p.resource && (p.resource.db === backupDb || p.resource.db === "") && p.resource.collection === "")
      .flatMap((p) => p.actions)
  );
  return NEEDED.every((a) => actions.has(a));
};

const main = async () => {
  const uri = process.env.MONGO_URI;
  if (!uri) throw new Error("Set MONGO_URI to the production connection string");
  const backupDb = process.env.BACKUP_DB_NAME || DEFAULT_BACKUP_DB;
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 15000 });
  try {
    await client.connect();
    const { authInfo } = await client.db("admin").command({ connectionStatus: 1, showPrivileges: true });
    const user = authInfo.authenticatedUsers[0];
    const roles = authInfo.authenticatedUserRoles || [];
    console.log(`User: ${user ? user.user : "(not authenticated)"}`);
    console.log(`Roles: ${roles.map((r) => `${r.role}@${r.db}`).join(", ") || "(none)"}`);
    const app = client.db().databaseName;
    console.log(`App database: ${app}`);
    if (!user) {
      // Atlas always requires a login; only a local server without access control gets here
      console.log("✅ This server doesn't require a login (a local database), so every database is writable.");
    } else if (canUseBackups({ roles, privileges: authInfo.authenticatedUserPrivileges || [] }, backupDb)) {
      console.log(`✅ This user can read and write "${backupDb}". Nothing to change in Atlas.`);
    } else {
      console.log(`❌ This user can't write "${backupDb}". In Atlas → Database Access → Edit this user → Add Specific Privilege: readWrite on ${backupDb}.`);
      process.exitCode = 2;
    }
  } finally {
    await client.close();
  }
};

if (require.main === module) {
  main().catch((err) => {
    console.error(`Check failed: ${redact(err.message)}`);
    process.exitCode = 1;
  });
}

module.exports = { canUseBackups };
