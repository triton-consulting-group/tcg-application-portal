// Stored (encrypted) backups: details, encrypted download, and "Open" to decrypt one in the browser
import React, { useEffect, useState } from "react";
import { backupsApi, errorText } from "./backupsApi";
import { styles, btn, formatDateTime, formatBytes } from "./backupStyles";

const TRIGGER_LABELS = { nightly: "Nightly", manual: "Manual", scheduled: "Scheduled" };

const totalRecords = (counts = {}) => Object.values(counts).reduce((sum, n) => sum + n, 0);

const saveFile = (bytes, filename) => {
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
};

const BackupListTab = ({ onOpen, openId }) => {
  const [backups, setBackups] = useState(null);
  const [error, setError] = useState("");
  const [downloading, setDownloading] = useState(null);

  useEffect(() => {
    backupsApi
      .list()
      .then(setBackups)
      .catch((err) => setError(errorText(err, "Couldn't load backups.")));
  }, []);

  const download = async (backup) => {
    setDownloading(backup._id);
    setError("");
    try {
      const bytes = await backupsApi.download(backup._id);
      const stamp = new Date(backup.createdAt).toISOString().replace(/[:.]/g, "-");
      saveFile(bytes, `tcg-backup-${stamp}.json.gz.age`);
    } catch (err) {
      setError(errorText(err, "Couldn't download that backup."));
    } finally {
      setDownloading(null);
    }
  };

  if (!backups) return error ? <div style={styles.error}>{error}</div> : <p>Loading backups...</p>;

  return (
    <section style={styles.card} aria-label="Stored backups">
      {error && <div style={styles.error}>{error}</div>}
      <h2 style={styles.cardTitle}>Stored backups ({backups.length})</h2>
      <p style={styles.muted}>
        Each backup is encrypted; opening one asks for the private key and decrypts it only in this browser. Downloads stay
        encrypted.
      </p>
      {backups.length === 0 ? (
        <p style={styles.muted}>No backups yet. Use "Back up now" on the Schedule tab.</p>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table style={styles.table}>
            <thead>
              <tr>
                {["Created", "Type", "Requested by", "Note", "Size", "Records", "Deleted on", ""].map((h) => (
                  <th key={h} style={styles.th}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {backups.map((backup) => (
                <tr key={backup._id} style={backup._id === openId ? { background: "#e7f1ff" } : undefined}>
                  <td style={styles.td}>{formatDateTime(backup.createdAt)}</td>
                  <td style={styles.td}>{TRIGGER_LABELS[backup.trigger] || backup.trigger || "—"}</td>
                  <td style={styles.td}>{backup.requestedBy || "schedule"}</td>
                  <td style={styles.td}>{backup.note}</td>
                  <td style={styles.td}>{formatBytes(backup.sizeBytes)}</td>
                  <td style={styles.td} title={Object.entries(backup.counts || {}).map(([c, n]) => `${c}: ${n}`).join("\n")}>
                    {totalRecords(backup.counts)}
                  </td>
                  <td style={styles.td}>{formatDateTime(backup.expiresAt)}</td>
                  <td style={{ ...styles.td, whiteSpace: "nowrap" }}>
                    <button style={btn("primary", { small: true })} onClick={() => onOpen(backup)}>
                      {backup._id === openId ? "Opened" : "Open"}
                    </button>{" "}
                    <button
                      style={btn("secondary", { small: true, disabled: downloading === backup._id })}
                      disabled={downloading === backup._id}
                      onClick={() => download(backup)}
                    >
                      {downloading === backup._id ? "Downloading..." : "Download encrypted"}
                    </button>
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

export default BackupListTab;
