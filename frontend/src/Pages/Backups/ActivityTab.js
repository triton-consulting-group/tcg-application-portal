// Who did what with backups, and undo for restores. The version a restore replaced is stored
// encrypted, so undoing needs the private key: it's decrypted here and sent back for the server
// to check against the hash it kept.
import React, { useCallback, useEffect, useState } from "react";
import { backupsApi, errorText } from "./backupsApi";
import { decryptText } from "../../utils/backupCrypto";
import { collectionLabel } from "../../utils/backupRecords";
import { styles, btn, formatDateTime } from "./backupStyles";

// Restore entries list their records; entries from before multi-record restores had one
const restoredRecords = (d) => d.records || (d.collection ? [{ collection: d.collection, recordId: d.recordId, ...d }] : []);

const describeRecord = (r) => {
  const what =
    r.mode === "record"
      ? r.recreated
        ? "re-created"
        : "whole record"
      : [
          r.fields && r.fields.length ? `fields: ${r.fields.join(", ")}` : "",
          ...Object.entries(r.items || {}).map(([path, n]) => `${n} item${n === 1 ? "" : "s"} in ${path}`),
        ]
          .filter(Boolean)
          .join("; ");
  return `${collectionLabel(r.collection)} ${r.recordId}${what ? ` (${what})` : ""}`;
};

const describe = (entry) => {
  const d = entry.details || {};
  switch (entry.action) {
    case "settings-changed": {
      const parts = [];
      if (d.enabled !== undefined && d.enabled !== null) parts.push(d.enabled ? "turned nightly backups on" : "turned nightly backups off");
      if (d.timeOfDay) parts.push(`set the time to ${d.timeOfDay}`);
      return `Schedule: ${parts.join(", ") || "updated"}`;
    }
    case "backup-requested":
      return d.kind === "scheduled" ? `Scheduled a backup for ${formatDateTime(d.runAt)}` : "Started a backup";
    case "backup-canceled":
      return "Canceled a scheduled backup";
    case "backup-downloaded":
      return "Downloaded or opened a backup";
    case "restore":
      return `Restored ${restoredRecords(d).map(describeRecord).join(", ")}`;
    case "restore-undone":
      return `Undid a restore of ${restoredRecords(d).map((r) => `${collectionLabel(r.collection)} ${r.recordId}`).join(", ")}`;
    default:
      return entry.action;
  }
};

const ActivityTab = ({ unlocked }) => {
  const [entries, setEntries] = useState(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [undoing, setUndoing] = useState(null);

  const load = useCallback(async () => {
    try {
      setEntries(await backupsApi.activity());
    } catch (err) {
      setError(errorText(err, "Couldn't load the activity log."));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const undo = async (entry) => {
    const count = restoredRecords(entry.details || {}).length;
    const question =
      count > 1
        ? `Undo this restore of ${count} records? Each goes back to how it was just before the restore (re-created ones are deleted again), all together.`
        : "Undo this restore? The record goes back to how it was just before the restore (a re-created record is deleted again).";
    if (!window.confirm(question)) return;
    setUndoing(entry._id);
    setError("");
    setNotice("");
    try {
      // The replaced versions are stored encrypted; decrypt each here and send them back
      const { records } = await backupsApi.previous(entry._id);
      const previous = await Promise.all(
        records.map((r) => (r.previous === null ? null : decryptText(Uint8Array.from(atob(r.previous), (c) => c.charCodeAt(0)), unlocked.identity)))
      );
      await backupsApi.undo(entry._id, previous);
      setNotice("Restore undone.");
      await load();
    } catch (err) {
      setError(err.response ? errorText(err, "Couldn't undo that restore.") : err.message);
    } finally {
      setUndoing(null);
    }
  };

  if (!entries) return error ? <div style={styles.error}>{error}</div> : <p>Loading activity...</p>;

  return (
    <section style={styles.card} aria-label="Backup activity">
      {error && <div style={styles.error}>{error}</div>}
      {notice && <div style={styles.notice}>{notice}</div>}
      <h2 style={styles.cardTitle}>Activity (last 90 days)</h2>
      {!unlocked && <p style={styles.muted}>To undo a restore, first unlock any backup on the Browse & restore tab.</p>}
      {entries.length === 0 ? (
        <p style={styles.muted}>Nothing yet.</p>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table style={styles.table}>
            <thead>
              <tr>
                {["When", "Who", "What", "Reason", ""].map((h) => (
                  <th key={h} style={styles.th}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => (
                <tr key={entry._id}>
                  <td style={{ ...styles.td, whiteSpace: "nowrap" }}>{formatDateTime(entry.at)}</td>
                  <td style={styles.td}>{entry.by}</td>
                  <td style={styles.td}>{describe(entry)}</td>
                  <td style={styles.td}>{entry.details?.reason}</td>
                  <td style={styles.td}>
                    {entry.action === "restore" &&
                      (entry.undoneAt ? (
                        <span style={styles.muted}>
                          Undone by {entry.undoneBy} {formatDateTime(entry.undoneAt)}
                        </span>
                      ) : (
                        <button
                          style={btn("secondary", { small: true, disabled: !unlocked || undoing === entry._id })}
                          disabled={!unlocked || undoing === entry._id}
                          onClick={() => undo(entry)}
                        >
                          {undoing === entry._id ? "Undoing..." : "Undo"}
                        </button>
                      ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
};

export default ActivityTab;
