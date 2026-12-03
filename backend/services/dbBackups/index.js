// Starts the in-process backup scheduler once the database is connected.
const mongoose = require("mongoose");
const { recipientError, redact } = require("./format");
const store = require("./store");
const { createScheduler } = require("./scheduler");
const { createBackup } = require("./createBackup");

let scheduler = null;

// The running scheduler (null when backups are disabled), used by the API for "back up now"
const getScheduler = () => scheduler;

const startBackupScheduler = ({ connection = mongoose.connection, env = process.env, logger = console } = {}) => {
  if (scheduler) return scheduler;
  if (env.NODE_ENV === "test" || env.BACKUP_SCHEDULER_DISABLED === "true") return null;
  const problem = recipientError(env.BACKUP_ENCRYPTION_PUBLIC_KEY);
  if (problem) {
    logger.warn(`⚠️  Database backups are off: ${problem}`);
    return null;
  }

  const getDb = () => store.getBackupDb(connection, env);
  scheduler = createScheduler({
    getDb,
    runBackup: (options) => createBackup({ connection, env, logger, ...options }),
    logger,
  });
  store
    .ensureIndexes(getDb())
    .then(() => {
      scheduler.start();
      logger.log("🗄️  Database backup scheduler started");
    })
    .catch((err) => logger.error(`Backup scheduler could not start: ${redact(err.message)}`));
  return scheduler;
};

// Starts the scheduler as soon as MongoDB is connected (or right away if it already is), so
// server.js doesn't need to know how or where the connection is made
const startBackupSchedulerOnConnect = (options = {}) => {
  const connection = options.connection || mongoose.connection;
  if (connection.readyState === 1) return startBackupScheduler(options);
  connection.once("connected", () => startBackupScheduler(options));
  return null;
};

const stopBackupScheduler = () => {
  if (scheduler) scheduler.stop();
  scheduler = null;
};

module.exports = { startBackupScheduler, startBackupSchedulerOnConnect, stopBackupScheduler, getScheduler };
