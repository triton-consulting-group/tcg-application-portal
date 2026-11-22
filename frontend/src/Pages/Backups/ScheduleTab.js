// Nightly schedule on/off and time, "back up now", one-off scheduled backups, and recent jobs
import React, { useCallback, useEffect, useState } from "react";
import { backupsApi, errorText } from "./backupsApi";
import { styles, btn, STATUS_COLORS, formatDateTime } from "./backupStyles";

const POLL_MS = 3000;
const KIND_LABELS = { nightly: "Nightly", manual: "Manual", scheduled: "Scheduled" };

// A job that is running, or pending and due within the next minute, is worth watching closely
const isActive = (job, now = Date.now()) =>
  job.status === "running" || (job.status === "pending" && new Date(job.runAt).getTime() <= now + 60 * 1000);

// <input type="datetime-local"> value (local time) -> ISO string
const localToIso = (value) => (value ? new Date(value).toISOString() : null);

const ScheduleTab = () => {
  const [status, setStatus] = useState(null);
  const [jobs, setJobs] = useState([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [timeOfDay, setTimeOfDay] = useState("");
  const [note, setNote] = useState("");
  const [oneOffAt, setOneOffAt] = useState("");
  const [oneOffNote, setOneOffNote] = useState("");

  const load = useCallback(async () => {
    try {
      const [s, j] = await Promise.all([backupsApi.status(), backupsApi.jobs()]);
      setStatus(s);
      setJobs(j);
      setTimeOfDay((current) => current || s.settings.timeOfDay);
    } catch (err) {
      setError(errorText(err, "Couldn't load the backup schedule."));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Refresh while a backup is running or about to start
  const watching = jobs.some((job) => isActive(job));
  useEffect(() => {
    if (!watching) return undefined;
    const timer = setInterval(load, POLL_MS);
    return () => clearInterval(timer);
  }, [watching, load]);

  const run = async (action, success) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
      setNotice(success);
      await load();
    } catch (err) {
      setError(errorText(err, "That didn't work. Please try again."));
    } finally {
      setBusy(false);
    }
  };

  if (!status) return error ? <div style={styles.error}>{error}</div> : <p>Loading schedule...</p>;
  const { settings } = status;

  return (
    <div>
      {error && <div style={styles.error}>{error}</div>}
      {notice && <div style={styles.notice}>{notice}</div>}
      {!status.configured && (
        <div style={styles.warning}>
          Backups aren't set up on the server yet (no public key configured), so nothing will run.
        </div>
      )}
      {status.stale && (
        <div style={styles.warning}>
          ⚠️ No backup in the last 26 hours
          {status.lastBackup ? ` (last one ${formatDateTime(status.lastBackup.createdAt)})` : ""}. Check the jobs below.
        </div>
      )}

      <section style={styles.card} aria-label="Nightly schedule">
        <h2 style={styles.cardTitle}>Nightly backup</h2>
        <div style={styles.row}>
          <strong>{settings.enabled ? "🟢 On" : "⚪ Off"}</strong>
          <button
            style={btn(settings.enabled ? "danger" : "success", { disabled: busy })}
            disabled={busy}
            onClick={() =>
              run(
                () => backupsApi.updateSettings({ enabled: !settings.enabled }),
                settings.enabled ? "Nightly backups stopped." : "Nightly backups started."
              )
            }
          >
            {settings.enabled ? "Stop nightly backups" : "Start nightly backups"}
          </button>
        </div>
        <div style={styles.row}>
          <label htmlFor="backup-time">Run every night at</label>
          <input id="backup-time" type="time" style={styles.input} value={timeOfDay} onChange={(e) => setTimeOfDay(e.target.value)} />
          <span style={styles.muted}>Pacific time</span>
          <button
            style={btn("primary", { small: true, disabled: busy || !timeOfDay || timeOfDay === settings.timeOfDay })}
            disabled={busy || !timeOfDay || timeOfDay === settings.timeOfDay}
            onClick={() => run(() => backupsApi.updateSettings({ timeOfDay }), `Nightly backups will run at ${timeOfDay} Pacific.`)}
          >
            Save time
          </button>
        </div>
        <p style={styles.muted}>
          Next run: {formatDateTime(status.nextRun)} · Last backup: {formatDateTime(status.lastBackup?.createdAt)} · Backups are
          kept for {status.retentionDays} days.
        </p>
      </section>

      <section style={styles.card} aria-label="Manual backup">
        <h2 style={styles.cardTitle}>Back up now</h2>
        <div style={styles.row}>
          <input
            aria-label="Note for this backup"
            style={{ ...styles.input, flex: 1, minWidth: "200px" }}
            placeholder="Optional note, e.g. before rebuilding case groups"
            maxLength={200}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <button
            style={btn("purple", { disabled: busy || !status.configured })}
            disabled={busy || !status.configured}
            onClick={() =>
              run(async () => {
                await backupsApi.requestBackup({ note });
                setNote("");
              }, "Backup started. It usually finishes within a few seconds.")
            }
          >
            Back up now
          </button>
        </div>
      </section>

      <section style={styles.card} aria-label="Schedule a one-off backup">
        <h2 style={styles.cardTitle}>Schedule a one-off backup</h2>
        <div style={styles.row}>
          <input
            aria-label="When to back up"
            type="datetime-local"
            style={styles.input}
            value={oneOffAt}
            onChange={(e) => setOneOffAt(e.target.value)}
          />
          <input
            aria-label="Note for the scheduled backup"
            style={{ ...styles.input, flex: 1, minWidth: "200px" }}
            placeholder="Optional note"
            maxLength={200}
            value={oneOffNote}
            onChange={(e) => setOneOffNote(e.target.value)}
          />
          <button
            style={btn("primary", { disabled: busy || !oneOffAt || !status.configured })}
            disabled={busy || !oneOffAt || !status.configured}
            onClick={() =>
              run(async () => {
                await backupsApi.requestBackup({ runAt: localToIso(oneOffAt), note: oneOffNote });
                setOneOffAt("");
                setOneOffNote("");
              }, "Backup scheduled.")
            }
          >
            Schedule
          </button>
        </div>
        <p style={styles.muted}>Times are in your computer's time zone. Stopping nightly backups doesn't cancel these.</p>
      </section>

      <section style={styles.card} aria-label="Recent backup jobs">
        <h2 style={styles.cardTitle}>Recent jobs</h2>
        {jobs.length === 0 ? (
          <p style={styles.muted}>No backup jobs yet.</p>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={styles.table}>
              <thead>
                <tr>
                  {["Type", "Runs at", "Status", "Requested by", "Note", ""].map((h) => (
                    <th key={h} style={styles.th}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {jobs.map((job) => (
                  <tr key={job._id}>
                    <td style={styles.td}>{KIND_LABELS[job.kind] || job.kind}</td>
                    <td style={styles.td}>{formatDateTime(job.runAt)}</td>
                    <td style={styles.td}>
                      <span style={styles.badge(STATUS_COLORS[job.status] || "#6c757d")}>{job.status}</span>
                      {job.error && <div style={{ ...styles.muted, color: "#dc3545" }}>{job.error}</div>}
                    </td>
                    <td style={styles.td}>{job.requestedBy || "schedule"}</td>
                    <td style={styles.td}>{job.note}</td>
                    <td style={styles.td}>
                      {job.status === "pending" && (
                        <button
                          style={btn("secondary", { small: true, disabled: busy })}
                          disabled={busy}
                          onClick={() => run(() => backupsApi.cancelJob(job._id), "Backup canceled.")}
                        >
                          Cancel
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};

export default ScheduleTab;
