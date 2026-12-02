const { parseArgs, planPurge, executePurge, printPlan, printSummary, toFileRef, makeDeleteFile } = require("../scripts/purgeOldApplicants");

// Only makeDeleteFile reads the S3 config; the rest of the suite injects its own deleteFile.
jest.mock("../config/s3Config", () => ({ s3Client: { send: jest.fn() }, S3_CONFIG: { bucketName: "test-bucket" } }));

const BUCKET = "https://tcg-bucket.s3.us-west-1.amazonaws.com/";
const BEFORE = new Date(Date.UTC(2025, 0, 1));

// Minimal in-memory stand-ins for the Mongoose models, recording every call in `calls`
const makeModels = (apps, calls = []) => {
  const live = [...apps];
  const assignments = apps.map((a) => ({ applicationId: a._id }));
  const editLogs = apps.map((a) => ({ applicationId: a._id }));
  const inList = (list, v) => list.some((x) => String(x) === String(v));
  const models = {
    Application: {
      find: jest.fn((q) => ({ lean: async () => live.filter((a) => a.createdAt < q.createdAt.$lt) })),
      distinct: jest.fn(async (field, q) =>
        live.filter((a) => inList(q.email.$in, a.email) && !inList(q._id.$nin, a._id)).map((a) => a[field])),
      deleteMany: jest.fn(async (q) => {
        calls.push("apps");
        const before = live.length;
        for (let i = live.length - 1; i >= 0; i--) if (inList(q._id.$in, live[i]._id)) live.splice(i, 1);
        return { deletedCount: before - live.length };
      })
    },
    CaseGroupAssignment: {
      countDocuments: jest.fn(async (q) => assignments.filter((a) => inList(q.applicationId.$in, a.applicationId)).length),
      deleteMany: jest.fn(async (q) => { calls.push("assignments"); return { deletedCount: q.applicationId.$in.length }; })
    },
    CaseGroupEditLog: {
      countDocuments: jest.fn(async (q) => editLogs.filter((a) => inList(q.applicationId.$in, a.applicationId)).length),
      deleteMany: jest.fn(async (q) => { calls.push("editLogs"); return { deletedCount: q.applicationId.$in.length }; })
    },
    CaseGroupBackup: {
      countDocuments: jest.fn(async () => 1),
      updateMany: jest.fn(async () => { calls.push("backups"); return { modifiedCount: 1 }; })
    },
    User: {
      countDocuments: jest.fn(async (q) => q.email.$in.length),
      deleteMany: jest.fn(async (q) => { calls.push("users"); return { deletedCount: q.email.$in.length }; })
    },
    live
  };
  return models;
};

const makeApps = (n) =>
  Array.from({ length: n }, (_, i) => ({
    _id: `id${i}`,
    email: `person${i}@example.com`,
    createdAt: new Date(Date.UTC(2024, 0, 1 + i)),
    resume: `${BUCKET}resumes/${i}-Secret_Name_Resume.pdf`,
    transcript: i % 2 ? null : `${BUCKET}transcripts/${i}-t.pdf`,
    image: i === 0 ? "/uploads/pic0.png" : null
  }));

describe("parseArgs", () => {
  test("accepts a dry run", () => {
    const a = parseArgs(["--before", "2025-01-01"]);
    expect(a.apply).toBe(false);
    expect(a.beforeDate.toISOString()).toBe("2025-01-01T00:00:00.000Z");
  });
  test("accepts apply with confirm and skip-files", () => {
    const a = parseArgs(["--before", "2025-01-01", "--apply", "--confirm", "7", "--skip-files"]);
    expect(a).toMatchObject({ apply: true, confirm: 7, skipFiles: true });
  });
  test("help needs nothing else", () => expect(parseArgs(["--help"]).help).toBe(true));
  test.each([
    [[], /--before/],
    [["--before"], /needs a value/],
    [["--before", "01/01/2025"], /YYYY-MM-DD/],
    [["--before", "2025-02-30"], /real date/],
    [["--before", "2999-01-01"], /future/],
    [["--before", "2025-01-01", "--apply"], /--confirm/],
    [["--before", "2025-01-01", "--apply", "--confirm", "abc"], /whole number/],
    [["--before", "2025-01-01", "--confirm", "3"], /--apply/],
    [["--before", "2025-01-01", "--nope"], /Unknown/]
  ])("rejects %j", (argv, msg) => expect(() => parseArgs(argv)).toThrow(msg));
});

describe("toFileRef", () => {
  test("maps stored values like the file-url route", () => {
    expect(toFileRef(`${BUCKET}resumes/a.pdf`)).toEqual({ kind: "s3", key: "resumes/a.pdf" });
    expect(toFileRef("resumes/a.pdf")).toEqual({ kind: "s3", key: "resumes/a.pdf" });
    expect(toFileRef("/uploads/a.pdf")).toEqual({ kind: "local", key: "uploads/a.pdf" });
    expect(toFileRef(null)).toBeNull();
  });
  test("decodes percent-encoded URL keys", () => {
    expect(toFileRef(`${BUCKET}resumes/1-My%20Resume.pdf`).key).toBe("resumes/1-My Resume.pdf");
    expect(toFileRef(`${BUCKET}resumes/1-Jos%C3%A9.pdf`).key).toBe("resumes/1-José.pdf");
  });
  test("flags a malformed escape instead of guessing", () => {
    expect(toFileRef(`${BUCKET}resumes/1-%E0%A4%A.pdf`)).toMatchObject({ kind: "s3", key: null, error: "InvalidKey" });
  });
});

describe("planPurge (dry run)", () => {
  test("includes recovery-only applicants and every historical file version", async () => {
    const old = makeApps(1)[0];
    const models = makeModels([]);
    models.loadRecoveryApplications = jest.fn(async () => [old, { ...old, resume: "resumes/older.pdf" }]);
    models.purgeRecruitmentData = jest.fn(async () => ({ recoveryCopiesDeleted: 2 }));
    const plan = await planPurge({ models, before: BEFORE });
    expect(plan.counts.applications).toBe(1);
    expect(plan.applications[0].files.filter(file => file.field === "resume")).toHaveLength(2);
    const result = await executePurge({ models, plan, deleteFile: async () => true });
    expect(models.purgeRecruitmentData).toHaveBeenCalledWith([old._id]);
    expect(result.recoveryCopiesDeleted).toBe(2);
    expect(result.applicationsDeleted).toBe(0);
    expect(result.failed).toBe(false);
  });
  test("counts everything and deletes nothing", async () => {
    const models = makeModels(makeApps(3));
    const plan = await planPurge({ models, before: BEFORE });
    expect(plan.counts).toMatchObject({ applications: 3, files: 3 + 2 + 1, assignments: 3, editLogs: 3, backups: 1, users: 3 });
    expect(plan.oldest).toEqual(new Date(Date.UTC(2024, 0, 1)));
    expect(plan.newest).toEqual(new Date(Date.UTC(2024, 0, 3)));
    expect(models.Application.deleteMany).not.toHaveBeenCalled();
    expect(models.CaseGroupAssignment.deleteMany).not.toHaveBeenCalled();
  });
  test("only selects applications older than the cutoff", async () => {
    const apps = [...makeApps(2), { ...makeApps(1)[0], _id: "new", createdAt: new Date(Date.UTC(2025, 5, 1)) }];
    const plan = await planPurge({ models: makeModels(apps), before: BEFORE });
    expect(plan.counts.applications).toBe(2);
  });
  test("keeps the login record of someone who applied again after the cutoff", async () => {
    const old = makeApps(2);
    const reapplied = { ...old[0], _id: "later", createdAt: new Date(Date.UTC(2025, 5, 1)) };
    const models = makeModels([...old, reapplied]);
    const plan = await planPurge({ models, before: BEFORE });
    expect(plan.counts.users).toBe(1);
    await executePurge({ models, plan, deleteFile: async () => true });
    expect(models.User.deleteMany).toHaveBeenCalledWith({ email: { $in: ["person1@example.com"] }, role: "applicant" });
    expect(models.live.map((a) => a._id)).toEqual(["later"]);
  });
});

describe("executePurge", () => {
  test("deletes files, then related records, then applications", async () => {
    const order = [];
    const models = makeModels(makeApps(2), order);
    const plan = await planPurge({ models, before: BEFORE });
    const deleteFile = jest.fn(async () => { order.push("file"); return true; });
    const r = await executePurge({ models, plan, deleteFile });
    expect(order).toEqual(["file", "file", "file", "file", "assignments", "editLogs", "backups", "users", "apps"]);
    expect(deleteFile).toHaveBeenCalledWith({ field: "resume", kind: "s3", key: "resumes/0-Secret_Name_Resume.pdf" });
    expect(r).toMatchObject({ applicationsDeleted: 2, filesDeleted: 4, failed: false });
    expect(models.live).toHaveLength(0);
  });

  test("a failed file deletion keeps that application and its records", async () => {
    const models = makeModels(makeApps(3));
    const plan = await planPurge({ models, before: BEFORE });
    const deleteFile = jest.fn(async (f) => !f.key.startsWith("resumes/1-"));
    const r = await executePurge({ models, plan, deleteFile });
    expect(r).toMatchObject({ applicationsDeleted: 2, applicationsKept: 1, filesFailed: 1, failed: true });
    expect(models.live.map((a) => a._id)).toEqual(["id1"]);
    expect(models.CaseGroupAssignment.deleteMany.mock.calls[0][0].applicationId.$in).not.toContain("id1");
  });

  test("a thrown file error counts as a failure", async () => {
    const models = makeModels(makeApps(1));
    const plan = await planPurge({ models, before: BEFORE });
    const r = await executePurge({ models, plan, deleteFile: async () => { throw new Error("boom"); } });
    expect(r.applicationsDeleted).toBe(0);
    expect(r.failed).toBe(true);
  });

  test("a database error keeps the batch's applications", async () => {
    const models = makeModels(makeApps(2));
    models.CaseGroupEditLog.deleteMany.mockRejectedValue(new Error("db"));
    const plan = await planPurge({ models, before: BEFORE });
    const r = await executePurge({ models, plan, deleteFile: async () => true });
    expect(models.Application.deleteMany).not.toHaveBeenCalled();
    expect(r).toMatchObject({ batchErrors: 1, applicationsKept: 2, failed: true });
  });

  test("a malformed stored key keeps the application and is not sent to deleteFile", async () => {
    const apps = makeApps(1);
    apps[0].resume = `${BUCKET}resumes/1-%E0%A4%A.pdf`;
    const models = makeModels(apps);
    const plan = await planPurge({ models, before: BEFORE });
    const deleteFile = jest.fn(async () => true);
    const r = await executePurge({ models, plan, deleteFile });
    expect(models.live).toHaveLength(1);
    expect(r.failureReasons).toEqual({ InvalidKey: 1 });
    expect(deleteFile).toHaveBeenCalledTimes(2);
  });

  test("failure reasons are counted by error code only", async () => {
    const models = makeModels(makeApps(2));
    const plan = await planPurge({ models, before: BEFORE });
    const deleteFile = async () => { throw Object.assign(new Error("Secret_Name.pdf denied"), { code: "AccessDenied" }); };
    const r = await executePurge({ models, plan, deleteFile });
    expect(r.failureReasons).toEqual({ AccessDenied: 4 });
    const lines = [];
    printSummary(r, (l) => lines.push(l));
    expect(lines.join("\n")).toMatch(/file delete failures by reason: AccessDenied=4/);
    expect(lines.join("\n")).not.toMatch(/Secret_Name/);
  });

  test("skip-files never calls deleteFile", async () => {
    const models = makeModels(makeApps(2));
    const plan = await planPurge({ models, before: BEFORE });
    const deleteFile = jest.fn();
    const r = await executePurge({ models, plan, deleteFile, skipFiles: true });
    expect(deleteFile).not.toHaveBeenCalled();
    expect(r).toMatchObject({ applicationsDeleted: 2, filesSkipped: 4 });
  });

  test("works through more than one batch", async () => {
    const models = makeModels(makeApps(250));
    const plan = await planPurge({ models, before: BEFORE });
    const r = await executePurge({ models, plan, deleteFile: async () => true });
    expect(models.Application.deleteMany).toHaveBeenCalledTimes(3);
    expect(models.Application.deleteMany.mock.calls[0][0]._id.$in).toHaveLength(100);
    expect(r.applicationsDeleted).toBe(250);
  });

  test("output contains no emails, names or file names", async () => {
    const models = makeModels(makeApps(3));
    const lines = [];
    const log = (l) => lines.push(l);
    const plan = await planPurge({ models, before: BEFORE });
    printPlan(plan, log);
    const r = await executePurge({ models, plan, deleteFile: async () => true, log });
    printSummary(r, log);
    const text = lines.join("\n");
    expect(text).not.toMatch(/@example\.com|person\d|Secret_Name|\.pdf|\.png/);
    expect(text).toMatch(/applications deleted: 3/);
  });
});

describe("makeDeleteFile (S3)", () => {
  const { s3Client } = require("../config/s3Config");
  beforeEach(() => s3Client.send.mockReset());

  test("deletes the decoded key from the configured bucket", async () => {
    s3Client.send.mockResolvedValueOnce({});
    await expect(makeDeleteFile()({ kind: "s3", key: "resumes/a b.pdf" })).resolves.toBe(true);
    expect(s3Client.send.mock.calls[0][0].input).toEqual({ Bucket: "test-bucket", Key: "resumes/a b.pdf" });
  });

  test("passes on only the error code, never the message that names the file", async () => {
    s3Client.send.mockRejectedValueOnce(
      Object.assign(new Error("Access Denied for resumes/Jane_Doe_Resume.pdf"), { name: "AccessDenied" })
    );
    const err = await makeDeleteFile()({ kind: "s3", key: "resumes/Jane_Doe_Resume.pdf" }).catch((e) => e);
    expect(err.code).toBe("AccessDenied");
    expect(err.message).not.toContain("Jane");
  });
});
