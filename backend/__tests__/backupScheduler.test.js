const { MongoClient } = require("mongoose").mongo;
const store = require("../services/dbBackups/store");
const { zonedParts, nightlyDueKey, nextNightlyRun, createScheduler } = require("../services/dbBackups/scheduler");

const LA = "America/Los_Angeles";
const on = (timeOfDay = "02:00") => ({ enabled: true, timeOfDay, timeZone: LA });
const quiet = { log: () => {}, error: () => {} };

describe("zonedParts", () => {
  test("uses the zone's local date and time, across daylight saving", () => {
    expect(zonedParts(new Date("2026-11-22T09:59:00Z"), LA)).toEqual({ date: "2026-11-22", minutes: 1 * 60 + 59 }); // PST
    expect(zonedParts(new Date("2026-07-01T09:00:00Z"), LA)).toEqual({ date: "2026-07-01", minutes: 2 * 60 }); // PDT
    expect(zonedParts(new Date("2026-11-22T07:30:00Z"), LA)).toEqual({ date: "2026-11-21", minutes: 23 * 60 + 30 });
  });
});

describe("nightlyDueKey", () => {
  test("is null before the scheduled time and the day's key after it", () => {
    expect(nightlyDueKey(on(), new Date("2026-11-22T09:59:00Z"))).toBeNull(); // 01:59 PST
    expect(nightlyDueKey(on(), new Date("2026-11-22T10:00:00Z"))).toBe("nightly-2026-11-22"); // 02:00 PST
    expect(nightlyDueKey(on(), new Date("2026-11-23T07:00:00Z"))).toBe("nightly-2026-11-22"); // 23:00 PST
  });

  test("is null when the schedule is off", () => {
    expect(nightlyDueKey({ ...on(), enabled: false }, new Date("2026-11-22T12:00:00Z"))).toBeNull();
  });
});

describe("nextNightlyRun", () => {
  test.each([
    ["later today", "2026-11-22T09:00:00Z", "02:00", "2026-11-22T10:00:00.000Z"],
    ["tomorrow once today's has passed", "2026-11-22T10:30:00Z", "02:00", "2026-11-23T10:00:00.000Z"],
    ["summer time", "2026-07-01T08:00:00Z", "02:00", "2026-07-01T09:00:00.000Z"],
    // 2:30 AM doesn't exist on 8 Mar 2026 (clocks jump 2:00 -> 3:00), so it runs at 3:00 PDT
    ["spring-forward gap", "2026-03-08T08:00:00Z", "02:30", "2026-03-08T10:00:00.000Z"],
    // 1 Nov 2026 has two 1:30s; the first one counts
    ["fall-back repeat", "2026-11-01T07:00:00Z", "01:30", "2026-11-01T08:30:00.000Z"],
  ])("%s", (_label, now, timeOfDay, expected) => {
    expect(nextNightlyRun(on(timeOfDay), new Date(now)).toISOString()).toBe(expected);
  });

  test("is null when the schedule is off", () => {
    expect(nextNightlyRun({ ...on(), enabled: false })).toBeNull();
  });
});

describe("tick (store mocked)", () => {
  afterEach(() => jest.restoreAllMocks());

  test("overlapping ticks share one run", async () => {
    let release;
    jest.spyOn(store, "getSettings").mockReturnValue(new Promise((r) => (release = r)));
    jest.spyOn(store, "failStaleJobs").mockResolvedValue(0);
    jest.spyOn(store, "claimDueJob").mockResolvedValue(null);
    const scheduler = createScheduler({ getDb: () => ({}), runBackup: jest.fn(), logger: quiet });

    const a = scheduler.tick();
    const b = scheduler.tick();
    expect(a).toBe(b);
    release({ enabled: false, timeOfDay: "02:00", timeZone: LA });
    await a;
    expect(store.getSettings).toHaveBeenCalledTimes(1);
  });

  test("a failing backup marks the job failed with credentials redacted", async () => {
    const job = { _id: "j1", kind: "manual", requestedBy: "boss@ucsd.edu", note: "" };
    jest.spyOn(store, "getSettings").mockResolvedValue({ enabled: false, timeOfDay: "02:00", timeZone: LA });
    jest.spyOn(store, "failStaleJobs").mockResolvedValue(0);
    jest.spyOn(store, "claimDueJob").mockResolvedValueOnce(job).mockResolvedValueOnce(null);
    jest.spyOn(store, "finishJob").mockResolvedValue({});
    const runBackup = jest.fn().mockRejectedValue(new Error("connect to mongodb+srv://u:pw@host failed"));
    await createScheduler({ getDb: () => ({}), runBackup, logger: quiet }).tick();

    expect(runBackup).toHaveBeenCalledWith(expect.objectContaining({ trigger: "manual", requestedBy: "boss@ucsd.edu" }));
    expect(store.finishJob).toHaveBeenCalledWith({}, "j1", {
      status: "failed",
      error: "connect to mongodb+srv://<credentials>@host failed",
    });
  });
});

const uri = process.env.BACKUP_TEST_MONGO_URI;
(uri ? describe : describe.skip)("scheduler against MongoDB", () => {
  let client;
  let db;

  beforeAll(async () => {
    client = await MongoClient.connect(uri);
    db = client.db(`backup_scheduler_test_${Date.now()}`);
    await store.ensureIndexes(db);
  });

  afterAll(async () => {
    if (db) await db.dropDatabase();
    if (client) await client.close();
  });

  test("two servers ticking at the nightly time make exactly one backup", async () => {
    await store.updateSettings(db, { enabled: true, timeOfDay: "02:00" }, "boss@ucsd.edu");
    const runBackup = jest.fn().mockResolvedValue("backup-1");
    const servers = [1, 2].map((n) => createScheduler({ getDb: () => db, runBackup, logger: quiet, workerId: `s${n}` }));
    const at = new Date("2026-11-22T10:05:00Z");

    await Promise.all(servers.map((s) => s.tick(at)));
    await Promise.all(servers.map((s) => s.tick(new Date("2026-11-22T10:06:00Z"))));

    expect(runBackup).toHaveBeenCalledTimes(1);
    const jobs = await store.listJobs(db);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ kind: "nightly", dedupeKey: "nightly-2026-11-22", status: "succeeded", backupId: "backup-1" });
  });

  test("manual jobs run, future and canceled jobs don't", async () => {
    await store.updateSettings(db, { enabled: false }, "boss@ucsd.edu");
    const now = new Date();
    const manual = await store.createJob(db, { kind: "manual", runAt: now, requestedBy: "boss@ucsd.edu" });
    const future = await store.createJob(db, { kind: "scheduled", runAt: new Date(now.getTime() + 3600e3) });
    const canceled = await store.createJob(db, { kind: "scheduled", runAt: now });
    await store.cancelJob(db, canceled._id.toHexString(), "boss@ucsd.edu");

    const runBackup = jest.fn().mockResolvedValue("backup-2");
    await createScheduler({ getDb: () => db, runBackup, logger: quiet }).tick();

    expect(runBackup).toHaveBeenCalledTimes(1);
    expect((await store.getJob(db, manual._id.toHexString())).status).toBe("succeeded");
    expect((await store.getJob(db, future._id.toHexString())).status).toBe("pending");
    expect((await store.getJob(db, canceled._id.toHexString())).status).toBe("canceled");
  });
});
