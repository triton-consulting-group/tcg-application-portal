// Unlock (decrypt) an opened backup in the browser, search its records, and pick one to compare/restore
import React, { useMemo, useState } from "react";
import { backupsApi, errorText } from "./backupsApi";
import { decryptBackup, readIdentity } from "../../utils/backupCrypto";
import { collectionsIn, distinctValues, getRecords, searchRecords, recordTitle } from "../../utils/backupRecords";
import { styles, btn, formatDateTime } from "./backupStyles";
import RecordDiff from "./RecordDiff";

const MAX_RESULTS = 50;

const readFileText = (file) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });

const UnlockPanel = ({ backup, onUnlocked }) => {
  const [keyText, setKeyText] = useState("");
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);

  const unlock = async (text) => {
    setWorking(true);
    setError("");
    try {
      const identity = readIdentity(text);
      const bytes = await backupsApi.download(backup._id);
      const payload = await decryptBackup(bytes, identity);
      setKeyText("");
      onUnlocked({ backup, identity, payload });
    } catch (err) {
      setError(err.response ? errorText(err, "Couldn't download the backup.") : err.message);
    } finally {
      setWorking(false);
    }
  };

  return (
    <section style={styles.card} aria-label="Unlock backup">
      <h2 style={styles.cardTitle}>Unlock backup from {formatDateTime(backup.createdAt)}</h2>
      <p style={styles.muted}>
        Paste the private key (it starts with AGE-SECRET-KEY-) or choose the key file. It's used only in this browser to decrypt
        the backup, is never sent to the server, and is forgotten when you lock, leave the page, or after 15 idle minutes.
      </p>
      {error && <div style={styles.error}>{error}</div>}
      <div style={styles.row}>
        <input
          aria-label="Private key"
          type="password"
          autoComplete="off"
          spellCheck={false}
          style={{ ...styles.input, flex: 1, minWidth: "260px" }}
          placeholder="AGE-SECRET-KEY-1..."
          value={keyText}
          onChange={(e) => setKeyText(e.target.value)}
        />
        <button
          style={btn("primary", { disabled: working || !keyText })}
          disabled={working || !keyText}
          onClick={() => unlock(keyText)}
        >
          {working ? "Decrypting..." : "Decrypt"}
        </button>
      </div>
      <div style={styles.row}>
        <label htmlFor="key-file" style={styles.muted}>
          Or choose the key file:
        </label>
        <input
          id="key-file"
          type="file"
          disabled={working}
          onChange={async (e) => {
            const file = e.target.files && e.target.files[0];
            e.target.value = "";
            if (file) unlock(await readFileText(file));
          }}
        />
      </div>
    </section>
  );
};

const BrowseRestoreTab = ({ backup, unlocked, onUnlocked }) => {
  const [collection, setCollection] = useState("applications");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [selectedId, setSelectedId] = useState(null);

  const isUnlocked = Boolean(backup && unlocked && unlocked.backup._id === backup._id);
  const records = useMemo(
    () => (isUnlocked ? getRecords(unlocked.payload, collection) : []),
    [isUnlocked, unlocked, collection]
  );
  // A status filter appears for any kind of record that has statuses
  const statuses = useMemo(() => distinctValues(records, "status"), [records]);
  const results = useMemo(
    () => searchRecords(records, query, { status: statuses.includes(status) ? status : "" }),
    [records, query, status, statuses]
  );
  const selected = records.find((r) => r.id === selectedId) || null;

  if (!backup) return <p style={styles.muted}>Open a backup from the Backups tab first.</p>;
  if (!isUnlocked) return <UnlockPanel backup={backup} onUnlocked={onUnlocked} />;

  return (
    <div>
      <section style={styles.card} aria-label="Search backup">
        <h2 style={styles.cardTitle}>🔓 Backup from {formatDateTime(backup.createdAt)}</h2>
        <div style={styles.row}>
          <select
            aria-label="Record type"
            style={styles.input}
            value={collection}
            onChange={(e) => {
              setCollection(e.target.value);
              setSelectedId(null);
            }}
          >
            {collectionsIn(unlocked.payload).map((c) => (
              <option key={c.key} value={c.key}>
                {c.label} ({c.count})
              </option>
            ))}
          </select>
          <input
            aria-label="Search records"
            style={{ ...styles.input, flex: 1, minWidth: "220px" }}
            placeholder="Search by name, email, phone, or any text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {statuses.length > 0 && (
            <select aria-label="Status filter" style={styles.input} value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">Any status</option>
              {statuses.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          )}
        </div>
        <p style={styles.muted}>
          {results.length} match{results.length === 1 ? "" : "es"}
          {results.length > MAX_RESULTS ? ` (showing the first ${MAX_RESULTS}; refine your search)` : ""}
        </p>
        <ul aria-label="Matching records" style={{ listStyle: "none", padding: 0, margin: 0, maxHeight: "320px", overflowY: "auto" }}>
          {results.slice(0, MAX_RESULTS).map((record) => (
            <li key={record.id}>
              <button
                onClick={() => setSelectedId(record.id)}
                style={{
                  width: "100%",
                  textAlign: "left",
                  padding: "8px",
                  border: "none",
                  borderBottom: "1px solid #eee",
                  background: record.id === selectedId ? "#e7f1ff" : "white",
                  cursor: "pointer",
                }}
              >
                {recordTitle(collection, record.display)}
                {record.display.status && <span style={{ ...styles.muted, marginLeft: "8px" }}>{record.display.status}</span>}
              </button>
            </li>
          ))}
        </ul>
      </section>
      {selected && (
        <RecordDiff key={`${collection}:${selected.id}`} backup={backup} payload={unlocked.payload} collection={collection} record={selected} />
      )}
    </div>
  );
};

export default BrowseRestoreTab;
