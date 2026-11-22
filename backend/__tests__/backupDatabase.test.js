const crypto = require("crypto");
const { parseNote } = require("../scripts/backupDatabase");
const { redact, buildBackupDoc, MAX_BACKUP_BYTES, BACKUP_FORMAT } = require("../services/dbBackups/format");

describe("backupDatabase CLI", () => {
  test("reads an optional --note", () => {
    expect(parseNote([])).toBe("");
    expect(parseNote(["--note", "before rebuild"])).toBe("before rebuild");
    expect(parseNote(["--note"])).toBe("");
  });
});

describe("buildBackupDoc", () => {
  test("records size, checksum, format and extra metadata", () => {
    const data = Buffer.from("encrypted bytes");
    const now = new Date("2026-11-21T10:00:00Z");
    const doc = buildBackupDoc(data, { sourceDb: "tcg", now, trigger: "manual", manifest: [] });

    expect(doc).toEqual({
      createdAt: now,
      sourceDb: "tcg",
      sizeBytes: data.length,
      sha256: crypto.createHash("sha256").update(data).digest("hex"),
      format: BACKUP_FORMAT,
      trigger: "manual",
      manifest: [],
      data,
    });
  });

  test("rejects an empty backup", () => {
    expect(() => buildBackupDoc(Buffer.alloc(0), { sourceDb: "tcg" })).toThrow(/empty/);
  });

  test("rejects a backup over the document size limit", () => {
    expect(() => buildBackupDoc(Buffer.alloc(MAX_BACKUP_BYTES + 1), { sourceDb: "tcg" })).toThrow(/document limit/);
  });
});

describe("redact", () => {
  test("hides credentials in connection strings", () => {
    const out = redact("failed for mongodb+srv://backup-job:s3cret@cluster0.abc.mongodb.net/tcg");
    expect(out).not.toMatch(/s3cret/);
    expect(out).toContain("mongodb+srv://<credentials>@cluster0.abc.mongodb.net/tcg");
  });

  test("leaves text without credentials alone", () => {
    expect(redact("connection refused")).toBe("connection refused");
  });
});
