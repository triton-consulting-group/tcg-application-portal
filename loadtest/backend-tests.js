// Run every backend suite against an isolated, disposable replica set.
// No credentials or database URI from the caller are used.
const path = require("path");
const { spawn } = require("child_process");
const { MongoMemoryReplSet } = require("mongodb-memory-server");
const backend = path.resolve(__dirname, "../backend");

(async () => {
  const mongo = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  try {
    const uri = mongo.getUri("backend_verification");
    const env = { ...process.env, NODE_ENV: "test", MONGO_URI: uri, MONGO_TEST_URI: uri,
      DASHBOARD_TEST_MONGO_URI: uri, PORTAL_SETTINGS_TEST_URI: uri, ADMIN_TEST_MONGO_URI: uri, BACKUP_TEST_MONGO_URI: uri,
      EMAIL_USER: "", EMAIL_APP_PASSWORD: "", AWS_ACCESS_KEY_ID: "", AWS_SECRET_ACCESS_KEY: "", S3_BUCKET_NAME: "",
      BACKUP_ENCRYPTION_PUBLIC_KEY: "", FIREBASE_PROJECT_ID: "demo-backend-verification" };
    const child = spawn(process.execPath, [path.join(backend, "node_modules/jest/bin/jest.js"), "--runInBand", ...process.argv.slice(2)],
      { cwd: backend, env, stdio: "inherit", windowsHide: true });
    const code = await new Promise((resolve, reject) => { child.on("error", reject); child.on("exit", resolve); });
    process.exitCode = code ?? 1;
  } finally { await mongo.stop(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
