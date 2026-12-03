// In-process backup scheduler. Every minute it:
//   1. creates today's nightly job once the scheduled time has passed (dedupeKey makes it once-only,
//      even with several server instances),
//   2. fails jobs left "running" by a crash or restart,
//   3. claims due jobs atomically and runs them.
const crypto = require("crypto");
const store = require("./store");
const { redact } = require("./format");

const TICK_MS = 60 * 1000;
const STALE_JOB_MS = 15 * 60 * 1000;

// Calendar date and minutes-past-midnight of `date` in a time zone (handles daylight saving)
const zonedParts = (date, timeZone) => {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(date)
      .map((p) => [p.type, p.value])
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
  };
};

const toMinutes = (timeOfDay) => {
  const [h, m] = timeOfDay.split(":").map(Number);
  return h * 60 + m;
};

// The nightly job key for `now`, or null if the schedule is off or today's time hasn't come yet
const nightlyDueKey = (settings, now = new Date()) => {
  if (!settings.enabled) return null;
  const { date, minutes } = zonedParts(now, settings.timeZone);
  return minutes >= toMinutes(settings.timeOfDay) ? `nightly-${date}` : null;
};

// The next moment the nightly backup will run (null when the schedule is off): the next minute
// where local time crosses the scheduled time. Searching minute by minute over two days lets Intl
// handle daylight saving (a skipped 2:30 runs at 3:00; a repeated 1:30 runs at the first one).
const nextNightlyRun = (settings, now = new Date()) => {
  if (!settings.enabled) return null;
  const target = toMinutes(settings.timeOfDay);
  let t = new Date(Math.floor(now.getTime() / 60000) * 60000);
  let prev = zonedParts(new Date(t.getTime() - 60000), settings.timeZone);
  for (let i = 0; i < 2 * 24 * 60 + 120; i++, t = new Date(t.getTime() + 60000)) {
    const cur = zonedParts(t, settings.timeZone);
    const crossed = cur.minutes >= target && (prev.date !== cur.date || prev.minutes < target);
    if (crossed && t > now) return t;
    prev = cur;
  }
  return null;
};

const createScheduler = ({ getDb, runBackup, logger = console, workerId = crypto.randomUUID() }) => {
  let timer = null;
  let ticking = null;

  const runJob = async (db, job) => {
    try {
      const backupId = await runBackup({ trigger: job.kind, requestedBy: job.requestedBy, note: job.note, jobId: job._id });
      await store.finishJob(db, job._id, { status: "succeeded", backupId });
      logger.log(`Backup job ${job._id} (${job.kind}) succeeded: backup ${backupId}`);
    } catch (err) {
      const error = redact(err.message || String(err));
      await store.finishJob(db, job._id, { status: "failed", error });
      logger.error(`Backup job ${job._id} (${job.kind}) failed: ${error}`);
    }
  };

  const doTick = async (now = new Date()) => {
    const db = getDb();
    const settings = await store.getSettings(db);
    const key = nightlyDueKey(settings, now);
    if (key) await store.createJob(db, { kind: "nightly", runAt: now, dedupeKey: key }, now);
    await store.failStaleJobs(db, STALE_JOB_MS, now);
    // Claim with the same `now`, so a job created this tick is due this tick
    let job;
    while ((job = await store.claimDueJob(db, workerId, now))) {
      await runJob(db, job);
    }
  };

  // Overlapping ticks share one run, so "back up now" can call tick() without double-running
  const tick = (now) => {
    if (!ticking) {
      ticking = doTick(now)
        .catch((err) => logger.error(`Backup scheduler tick failed: ${redact(err.message)}`))
        .finally(() => {
          ticking = null;
        });
    }
    return ticking;
  };

  const start = () => {
    if (timer) return;
    timer = setInterval(tick, TICK_MS);
    if (timer.unref) timer.unref();
    tick();
  };

  const stop = () => {
    clearInterval(timer);
    timer = null;
  };

  return { start, stop, tick };
};

module.exports = { TICK_MS, STALE_JOB_MS, zonedParts, nightlyDueKey, nextNightlyRun, createScheduler };
