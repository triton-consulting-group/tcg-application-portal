const {
  parseArgs, selectObjects, archiveObjects, main
} = require("../scripts/archiveOldApplicantFiles");

const base = ["--source-bucket", "src", "--archive-bucket", "arch", "--before", "2025-01-01"];

// Archive HeadObject: uses heads[key].archive if given (object already there),
// else NotFound until the key has been copied, then a default matching object.
function makeClient({ pages = {}, heads = {}, failCopy = new Set(), archiveHeadErrors = {} } = {}) {
  const calls = [];
  const copied = new Set();
  return {
    calls,
    async send(cmd) {
      const name = cmd.constructor.name;
      const input = cmd.input;
      calls.push({ name, input });
      switch (name) {
        case "ListObjectsV2Command": {
          const all = pages[input.Prefix] || [[]];
          const idx = input.ContinuationToken ? Number(input.ContinuationToken) : 0;
          const more = idx + 1 < all.length;
          return { Contents: all[idx] || [], IsTruncated: more, NextContinuationToken: more ? String(idx + 1) : undefined };
        }
        case "CopyObjectCommand":
          if (failCopy.has(input.Key)) throw new Error("copy denied");
          copied.add(input.Key);
          return {};
        case "HeadObjectCommand": {
          const h = heads[input.Key] || {};
          if (input.Bucket !== "arch") return { ContentLength: 10, ETag: '"a"', ...(h.source || {}) };
          if (archiveHeadErrors[input.Key]) throw archiveHeadErrors[input.Key];
          if (!h.archive && !copied.has(input.Key)) {
            const e = new Error("NotFound");
            e.name = "NotFound";
            throw e;
          }
          return { ContentLength: 10, ETag: '"a"', ...(h.archive || {}) };
        }
        case "DeleteObjectCommand":
          return {};
        default:
          throw new Error("unexpected " + name);
      }
    }
  };
}
const count = (c, n) => c.calls.filter((x) => x.name === n).length;
const obj = (Key, date, Size = 10) => ({ Key, Size, LastModified: new Date(date) });

describe("parseArgs", () => {
  test("valid args with defaults", () => {
    const o = parseArgs(base);
    expect(o.region).toBe("us-west-1");
    expect(o.prefixes).toEqual(["resumes/", "transcripts/", "images/", "other/"]);
    expect(o.apply).toBe(false);
    expect(o.beforeDate.toISOString()).toBe("2025-01-01T00:00:00.000Z");
  });
  test("missing --before", () => {
    expect(() => parseArgs(["--source-bucket", "a", "--archive-bucket", "b"])).toThrow(/--before/);
  });
  test("invalid --before", () => {
    expect(() => parseArgs([...base.slice(0, 4), "--before", "01/01/2025"])).toThrow(/YYYY-MM-DD/);
    expect(() => parseArgs([...base.slice(0, 4), "--before", "2025-02-30"])).toThrow(/valid/);
  });
  test("--delete-source requires --apply", () => {
    expect(() => parseArgs([...base, "--delete-source"])).toThrow(/--apply/);
    expect(parseArgs([...base, "--apply", "--delete-source"]).deleteSource).toBe(true);
  });
  test("same source and archive rejected", () => {
    expect(() => parseArgs(["--source-bucket", "x", "--archive-bucket", "x", "--before", "2025-01-01"])).toThrow(/different/);
  });
  test("custom prefixes and unknown flag", () => {
    expect(parseArgs([...base, "--prefix", "resumes/"]).prefixes).toEqual(["resumes/"]);
    expect(() => parseArgs([...base, "--nope"])).toThrow(/Unknown/);
  });
});

describe("selectObjects", () => {
  test("strictly before the cutoff", () => {
    const cutoff = new Date("2025-01-01T00:00:00Z");
    const out = selectObjects([
      obj("a", "2024-12-31T23:59:59Z"),
      obj("b", "2025-01-01T00:00:00Z"),
      obj("c", "2025-06-01T00:00:00Z")
    ], cutoff);
    expect(out.map((o) => o.Key)).toEqual(["a"]);
  });
});

describe("archiveObjects", () => {
  const objs = [obj("resumes/a.pdf", "2024-01-01"), obj("resumes/b.pdf", "2024-02-01")];
  const args = (client, extra) => ({ client, sourceBucket: "src", archiveBucket: "arch", objects: objs, apply: false, deleteSource: false, ...extra });

  test("dry run issues no calls", async () => {
    const c = makeClient();
    const r = await archiveObjects(args(c));
    expect(c.calls).toHaveLength(0);
    expect(r.total).toBe(2);
    expect(r.bytes).toBe(20);
  });

  test("apply copies then verifies, no delete", async () => {
    const c = makeClient();
    const r = await archiveObjects(args(c, { apply: true }));
    expect(count(c, "CopyObjectCommand")).toBe(2);
    expect(count(c, "HeadObjectCommand")).toBe(6);
    expect(count(c, "DeleteObjectCommand")).toBe(0);
    expect(r.verified).toBe(2);
    const copy = c.calls.find((x) => x.name === "CopyObjectCommand").input;
    expect(copy.ServerSideEncryption).toBe("AES256");
    expect(copy.MetadataDirective).toBe("COPY");
    expect(copy.Bucket).toBe("arch");
    expect(copy.CopySource).toBe("src/resumes/a.pdf");
    const copyIdx = c.calls.findIndex((x) => x.name === "CopyObjectCommand");
    const lastHeadForKey = c.calls.map((x, i) => [x, i]).filter(([x]) => x.name === "HeadObjectCommand" && x.input.Key === "resumes/a.pdf" && x.input.Bucket === "arch").pop()[1];
    expect(copyIdx).toBeLessThan(lastHeadForKey);
  });

  test("already-archived object is not re-copied, is counted, and can be deleted", async () => {
    const c = makeClient({ heads: { "resumes/a.pdf": { archive: {} } } });
    const r = await archiveObjects(args(c, { apply: true, deleteSource: true }));
    expect(c.calls.filter((x) => x.name === "CopyObjectCommand").map((x) => x.input.Key)).toEqual(["resumes/b.pdf"]);
    expect(r.alreadyArchived).toBe(1);
    expect(r.copied).toBe(1);
    expect(r.deleted).toBe(2);
    expect(r.failed).toBe(0);
  });

  test("archive object with a different size is re-copied", async () => {
    const c = makeClient({ heads: { "resumes/a.pdf": { archive: { ContentLength: 3 } } } });
    const r = await archiveObjects(args(c, { apply: true, objects: [objs[0]] }));
    expect(count(c, "CopyObjectCommand")).toBe(1);
    expect(r.alreadyArchived).toBe(0);
    // fake keeps returning the mismatched archive object, so verify fails and nothing is deleted
    expect(r.failed).toBe(1);
  });

  test("multipart archive object matching on size is treated as already archived", async () => {
    const c = makeClient({ heads: { "resumes/a.pdf": { source: { ETag: '"m-2"' }, archive: { ETag: '"x-2"' } } } });
    const r = await archiveObjects(args(c, { apply: true, objects: [objs[0]] }));
    expect(count(c, "CopyObjectCommand")).toBe(0);
    expect(r.alreadyArchived).toBe(1);
  });

  test("HeadObject error other than NotFound fails the object with no copy or delete", async () => {
    const denied = new Error("denied");
    denied.name = "AccessDenied";
    denied.$metadata = { httpStatusCode: 403 };
    const c = makeClient({ archiveHeadErrors: { "resumes/a.pdf": denied } });
    const r = await archiveObjects(args(c, { apply: true, deleteSource: true, objects: [objs[0]] }));
    expect(r.failed).toBe(1);
    expect(r.errors[0].message).toBe("denied");
    expect(count(c, "CopyObjectCommand")).toBe(0);
    expect(count(c, "DeleteObjectCommand")).toBe(0);
  });

  test("NotFound is detected by name or by 404 status", async () => {
    const byStatus = new Error("gone");
    byStatus.name = "UnknownError";
    byStatus.$metadata = { httpStatusCode: 404 };
    const byName = new Error("gone");
    byName.name = "NotFound";
    for (const err of [byStatus, byName]) {
      const c = makeClient({ archiveHeadErrors: { "resumes/a.pdf": err } });
      // after the copy the fake would throw again, so only check the copy was attempted
      await archiveObjects(args(c, { apply: true, objects: [objs[0]] }));
      expect(count(c, "CopyObjectCommand")).toBe(1);
    }
  });

  test("delete-source deletes verified objects only", async () => {
    const c = makeClient({ heads: { "resumes/b.pdf": { archive: { ContentLength: 9 } } } });
    const r = await archiveObjects(args(c, { apply: true, deleteSource: true }));
    const deleted = c.calls.filter((x) => x.name === "DeleteObjectCommand").map((x) => x.input.Key);
    expect(deleted).toEqual(["resumes/a.pdf"]);
    expect(r.deleted).toBe(1);
    expect(r.failed).toBe(1);
    expect(r.errors[0].message).toMatch(/size mismatch/);
  });

  test("ETag mismatch blocks delete; multipart ETags skip the ETag check", async () => {
    const c = makeClient({ heads: {
      "resumes/a.pdf": { archive: { ETag: '"zzz"' } },
      "resumes/b.pdf": { source: { ETag: '"m-2"' }, archive: { ETag: '"other-2"' } }
    } });
    const r = await archiveObjects(args(c, { apply: true, deleteSource: true }));
    expect(r.failed).toBe(1);
    expect(r.errors[0].message).toMatch(/ETag/);
    expect(c.calls.filter((x) => x.name === "DeleteObjectCommand").map((x) => x.input.Key)).toEqual(["resumes/b.pdf"]);
  });

  test("copy error is collected and the run continues", async () => {
    const c = makeClient({ failCopy: new Set(["resumes/a.pdf"]) });
    const r = await archiveObjects(args(c, { apply: true, deleteSource: true }));
    expect(r.failed).toBe(1);
    expect(r.copied).toBe(1);
    expect(count(c, "DeleteObjectCommand")).toBe(1);
  });

  test("objects over 5 GB fail clearly", async () => {
    const c = makeClient();
    const big = { Key: "other/big.bin", Size: 6 * 1024 ** 3, LastModified: new Date("2024-01-01") };
    const r = await archiveObjects(args(c, { apply: true, objects: [big] }));
    expect(r.failed).toBe(1);
    expect(r.errors[0].message).toMatch(/5 GB/);
    expect(count(c, "CopyObjectCommand")).toBe(0);
  });
});

describe("main", () => {
  const twoPages = {
    "resumes/": [
      [obj("resumes/Jane Doe.pdf", "2024-01-01")],
      [obj("resumes/John Roe.pdf", "2024-02-01"), obj("resumes/new.pdf", "2025-06-01")]
    ]
  };

  test("paginates across two pages; default output has no keys", async () => {
    const c = makeClient({ pages: twoPages });
    const out = [];
    const code = await main([...base, "--prefix", "resumes/"], { client: c, log: (s) => out.push(s), errLog: (s) => out.push(s) });
    expect(code).toBe(0);
    expect(count(c, "ListObjectsV2Command")).toBe(2);
    const text = out.join("\n");
    expect(text).toMatch(/objects: 2/);
    expect(text).not.toMatch(/Jane|John|\.pdf/);
    expect(count(c, "CopyObjectCommand")).toBe(0);
  });

  test("verbose prints keys", async () => {
    const c = makeClient({ pages: twoPages });
    const out = [];
    await main([...base, "--prefix", "resumes/", "--verbose"], { client: c, log: (s) => out.push(s) });
    expect(out.join("\n")).toMatch(/Jane Doe\.pdf/);
  });

  test("failures give a non-zero exit code", async () => {
    const c = makeClient({ pages: twoPages, failCopy: new Set(["resumes/Jane Doe.pdf"]) });
    const quiet = () => {};
    expect(await main([...base, "--prefix", "resumes/", "--apply"], { client: c, log: quiet, errLog: quiet })).toBe(1);
  });

  test("missing --before returns 1; --help returns 0", async () => {
    const quiet = () => {};
    expect(await main(["--source-bucket", "a", "--archive-bucket", "b"], { client: makeClient(), log: quiet, errLog: quiet })).toBe(1);
    expect(await main(["--help"], { log: quiet, errLog: quiet })).toBe(0);
  });
});
