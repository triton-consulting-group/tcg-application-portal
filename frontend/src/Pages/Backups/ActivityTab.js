// Who did what with backups, and undo for restores. The version a restore replaced is stored
// encrypted, so undoing needs the private key: it's decrypted here and sent back for the server
// to check against the hash it kept.
import React, { useCallback, useEffect, useState } from "react";
import { backupsApi, errorText } from "./backupsApi";
import { decryptText } from "../../utils/backupCrypto";
import { styles, btn, formatDateTime } from "./backupStyles";

const COLLECTION_LABELS = { applications: "application", casegroupassignments: "case group assignment", users: "user" };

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
    case "restore": {
      const what =
        d.mode === "record"
          ? d.recreated
            ? "re-created the whole record"
            : "the whole record"
          : [
              d.fields && d.fields.length ? `fields: ${d.fields.join(", ")}` : "",
              ...Object.entries(d.items || {}).map(([field, n]) => `${n} ${field}`),
            ]
              .filter(Boolean)
              .join("; ");
      return `Restored ${COLLECTION_LABELS[d.collection] || d.collection} ${d.recordId} (${what})`;
    }
    case "restore-undone":
      return `Undid a restore of ${COLLECTION_LABELS[d.collection] || d.collection} ${d.recordId}`;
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
    const recreated = !entry.previousHash;
    const question = recreated
      ? "Undo this restore? The re-created record will be deleted again."
      : "Undo this restore? The record goes back to how it was just before the restore.";
    if (!window.confirm(question)) return;
    setUndoing(entry._id);
    setError("");
    setNotice("");
    try {
      const previous = recreated ? null : await decryptText(await backupsApi.previous(entry._id), unlocked.identity);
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
