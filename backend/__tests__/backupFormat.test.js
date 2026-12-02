const { execFileSync, spawnSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { ObjectId } = require("mongoose").mongo;
const {
  buildPayload,
  encodePayload,
  decodePayload,
  serializeRecord,
  parseRecord,
  idKey,
  idKeyOf,
  parseIdKey,
  sha256,
  recipientError,
  isCollectionName,
} = require("../services/dbBackups/format");

const appId = new ObjectId("6b022a9346483201b54ab86d");
const application = {
  _id: appId,
  email: "a@ucsd.edu",
  createdAt: new Date("2026-10-01T12:00:00Z"),
  comments: [{ _id: new ObjectId(), comment: "hi" }],
};
const admin = { _id: new ObjectId(), email: "boss@ucsd.edu", role: "super_admin" };

describe("records", () => {
  test("canonical EJSON keeps types and round-trips", () => {
    const text = serializeRecord(application);
    expect(text).toContain('"$oid":"6b022a9346483201b54ab86d"');
    expect(text).toContain('"$date"');
    const back = parseRecord(text);
    expect(back._id).toBeInstanceOf(ObjectId);
    expect(back.createdAt).toBeInstanceOf(Date);
    expect(serializeRecord(back)).toBe(text);
  });

  test("idKey matches between canonical JSON and live documents", () => {
    expect(idKey({ $oid: "6b022a9346483201b54ab86d" })).toBe("6b022a9346483201b54ab86d");
    expect(idKeyOf(application)).toBe("6b022a9346483201b54ab86d");
    expect(idKey("custom")).toBe('"custom"');
    expect(idKeyOf({ _id: "custom" })).toBe('"custom"');
  });
});

describe("parseIdKey", () => {
  test.each([
    [{ _id: appId }],
    [{ _id: "global" }],
    [{ _id: "6b022a9346483201b54ab86d" }], // a string that looks like an ObjectId stays a string
    [{ _id: 42 }],
    [{ _id: new Date("2026-01-01T00:00:00Z") }],
  ])("round-trips the id of %p", (doc) => {
    const key = idKeyOf(doc);
    expect(serializeRecord({ _id: parseIdKey(key) })).toBe(serializeRecord(doc));
  });

  test("tells ObjectId keys and look-alike strings apart", () => {
    expect(parseIdKey("6b022a9346483201b54ab86d")).toBeInstanceOf(ObjectId);
    expect(parseIdKey('"6b022a9346483201b54ab86d"')).toBe("6b022a9346483201b54ab86d");
  });

  test.each([undefined, "", "{not json", '{"$gt":""}', '{"a":1}', 7, ["x"], "x".repeat(2000)])("rejects %p", (key) => {
    expect(parseIdKey(key)).toBeUndefined();
  });
});

describe("buildPayload", () => {
  const { payload, manifest, counts } = buildPayload({
    sourceDb: "tcg",
    createdAt: new Date("2026-11-21T10:00:00Z"),
    collections: [
      { name: "applications", indexes: [{ key: { email: 1 }, name: "email_1", unique: true }], docs: [application] },
      { name: "admins", indexes: [], docs: [admin] },
    ],
  });

  test("stores every collection, counts and indexes", () => {
    expect(payload.version).toBe(1);
    expect(payload.meta).toEqual({
      createdAt: "2026-11-21T10:00:00.000Z",
      sourceDb: "tcg",
      counts: { applications: 1, admins: 1 },
      indexes: { applications: [{ key: { email: 1 }, name: "email_1", unique: true }], admins: [] },
    });
    expect(counts).toEqual({ applications: 1, admins: 1 });
    expect(payload.collections.applications).toEqual([serializeRecord(application)]);
    expect(payload.collections.admins).toHaveLength(1);
  });

  test("manifest fingerprints every record of every collection", () => {
    expect(manifest).toEqual([
      { c: "applications", id: appId.toHexString(), h: sha256(serializeRecord(application)) },
      { c: "admins", id: admin._id.toHexString(), h: sha256(serializeRecord(admin)) },
    ]);
  });

  test("encodes and decodes losslessly", () => {
    const bytes = encodePayload(payload);
    expect(bytes[0]).toBe(0x1f); // gzip magic
    expect(decodePayload(bytes)).toEqual(payload);
  });
});

describe("isCollectionName", () => {
  test.each(["applications", "admins", "recruitment_rounds", "evaluations.audit", "Rooms2"])("accepts %p", (name) => {
    expect(isCollectionName(name)).toBe(true);
  });
  test.each(["", "system.users", "$where", "a b", ".hidden", "x".repeat(121), 42, null])("rejects %p", (name) => {
    expect(isCollectionName(name)).toBe(false);
  });
});

describe("recipientError", () => {
  test.each([
    [undefined, /not set/],
    ["AGE-SECRET-KEY-1ABC", /public key/],
    ["age1 has spaces", /public key/],
  ])("rejects %p", (value, message) => {
    expect(recipientError(value)).toMatch(message);
  });

  test("accepts an age public key", () => {
    expect(recipientError("age1ql3z7hjy54pw3hyww5ayyfg7zqgvc7w3j2elw8zmrj2kg5sfn9aqmcac8p")).toBeNull();
  });
});

// age-encryption is ESM-only and Jest (CommonJS) can't import it, so run the real crypto in Node
describe("encryption (real age, in a child process)", () => {
  const run = (script) =>
    execFileSync(process.execPath, ["-e", script], { cwd: path.join(__dirname, ".."), encoding: "utf8" });

  test("encrypts to a public key and decrypts with the private key", () => {
    const out = run(`
      (async () => {
        const age = await import("age-encryption");
        const { encryptForRecipient, decryptWithIdentity } = require("./services/dbBackups/crypto");
        const { buildPayload, encodePayload, decodePayload } = require("./services/dbBackups/format");
        const id = await age.generateIdentity();
        const rcpt = await age.identityToRecipient(id);
        const { payload } = buildPayload({ sourceDb: "tcg", collections: [{ name: "users", docs: [{ _id: 1, email: "u" }] }] });
        const encrypted = await encryptForRecipient(encodePayload(payload), rcpt);
        const ok = JSON.stringify(decodePayload(await decryptWithIdentity(encrypted, id))) === JSON.stringify(payload);
        let wrongKeyFails = false;
        try { await decryptWithIdentity(encrypted, await age.generateIdentity()); } catch { wrongKeyFails = true; }
        console.log(JSON.stringify({ ok, wrongKeyFails, header: encrypted.subarray(0, 21).toString() }));
      })();
    `);
    expect(JSON.parse(out)).toEqual({ ok: true, wrongKeyFails: true, header: "age-encryption.org/v1" });
  });

  const hasAgeCli = spawnSync("age", ["--version"]).status === 0;
  (hasAgeCli ? test : test.skip)("output decrypts with the age command-line tool", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "age-interop-"));
    try {
      const keyFile = path.join(dir, "key.txt");
      const encFile = path.join(dir, "data.age");
      run(`
        (async () => {
          const age = await import("age-encryption");
          const { encryptForRecipient } = require("./services/dbBackups/crypto");
          const id = await age.generateIdentity();
          require("fs").writeFileSync(${JSON.stringify(keyFile)}, id + "\\n", { mode: 0o600 });
          require("fs").writeFileSync(${JSON.stringify(encFile)}, await encryptForRecipient(Buffer.from("interop ok"), await age.identityToRecipient(id)));
        })();
      `);
      expect(execFileSync("age", ["-d", "-i", keyFile, encFile], { encoding: "utf8" })).toBe("interop ok");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
