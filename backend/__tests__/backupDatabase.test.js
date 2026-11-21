const crypto = require("crypto");
const {
  redact,
  validateEnv,
  getSourceDbName,
  buildBackupDoc,
  MAX_BACKUP_BYTES,
  BACKUP_FORMAT,
} = require("../scripts/backupDatabase");

const RECIPIENT = "age1ql3z7hjy54pw3hyww5ayyfg7zqgvc7w3j2elw8zmrj2kg5sfn9aqmcac8p";

describe("validateEnv", () => {
  test("accepts a complete environment", () => {
    expect(
      validateEnv({ BACKUP_MONGO_URI: "mongodb://localhost/app", BACKUP_ENCRYPTION_PUBLIC_KEY: RECIPIENT })
    ).toEqual([]);
  });

  test("reports missing variables", () => {
    const errors = validateEnv({});
    expect(errors).toHaveLength(2);
    expect(errors.join(" ")).toMatch(/BACKUP_MONGO_URI/);
    expect(errors.join(" ")).toMatch(/BACKUP_ENCRYPTION_PUBLIC_KEY/);
  });

  test("rejects a recipient that is not an age public key", () => {
    const errors = validateEnv({
      BACKUP_MONGO_URI: "mongodb://localhost/app",
      BACKUP_ENCRYPTION_PUBLIC_KEY: "AGE-SECRET-KEY-1ABC",
    });
    expect(errors).toEqual([expect.stringMatching(/starts with age1/)]);
  });
});

describe("getSourceDbName", () => {
  test.each([
    ["mongodb+srv://user:p%40ss@cluster0.abc.mongodb.net/tcg?retryWrites=true&w=majority", "tcg"],
    ["mongodb://localhost:27017/tcg-portal", "tcg-portal"],
    ["mongodb://user:pw@h1:27017,h2:27017/appdb?replicaSet=rs0", "appdb"],
  ])("reads the database from %p", (uri, expected) => {
    expect(getSourceDbName(uri)).toBe(expected);
  });

  test.each([
    "mongodb+srv://user:pw@cluster0.abc.mongodb.net/",
    "mongodb+srv://user:pw@cluster0.abc.mongodb.net/?retryWrites=true",
    "mongodb://localhost:27017",
    "",
  ])("requires a database name in %p", (uri) => {
    expect(() => getSourceDbName(uri)).toThrow(/database name/);
  });

  test("refuses to back up the backups database", () => {
    expect(() => getSourceDbName("mongodb://localhost/tcg_backups")).toThrow(/not the backups/);
    expect(() => getSourceDbName("mongodb://localhost/custom", "custom")).toThrow(/not the backups/);
  });
});

describe("buildBackupDoc", () => {
  test("records size, checksum and format", () => {
    const data = Buffer.from("encrypted bytes");
    const now = new Date("2026-11-21T10:00:00Z");
    const doc = buildBackupDoc(data, { sourceDb: "tcg", now });

    expect(doc).toEqual({
      createdAt: now,
      sourceDb: "tcg",
      sizeBytes: data.length,
      sha256: crypto.createHash("sha256").update(data).digest("hex"),
      format: BACKUP_FORMAT,
      data,
    });
  });

  test("rejects an empty backup", () => {
    expect(() => buildBackupDoc(Buffer.alloc(0), { sourceDb: "tcg" })).toThrow(/empty/);
  });

  test("rejects a backup over the document size limit", () => {
    expect(() => buildBackupDoc(Buffer.alloc(MAX_BACKUP_BYTES + 1), { sourceDb: "tcg" })).toThrow(
      /document limit/
    );
  });
});

describe("redact", () => {
  test("hides credentials in connection strings", () => {
    const out = redact("failed for mongodb+srv://backup-job:s3cret@cluster0.abc.mongodb.net/tcg");
    expect(out).not.toMatch(/s3cret/);
    expect(out).toContain("mongodb+srv://<credentials>@cluster0.abc.mongodb.net/tcg");
  });

  test("leaves text without credentials alone", () => {
    expect(redact("mongodump exited with code 1")).toBe("mongodump exited with code 1");
  });
});

describe("restoreDatabase parseArgs", () => {
  const { parseArgs } = require("../scripts/restoreDatabase");

  test("parses --list", () => {
    expect(parseArgs(["--list"])).toEqual({ list: true, download: null, out: null });
  });

  test("parses --download with --out", () => {
    expect(parseArgs(["--download", "latest", "--out", "b.age"])).toEqual({
      list: false,
      download: "latest",
      out: "b.age",
    });
  });

  test.each([[[]], [["--list", "--download", "latest", "--out", "b.age"]], [["--download", "latest"]], [["--bogus"]]])(
    "rejects %p",
    (argv) => {
      expect(() => parseArgs(argv)).toThrow();
    }
  );
});
