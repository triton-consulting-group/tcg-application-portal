// Side-by-side backup vs live record, with whole-record, per-field and per-item restore.
// Restores go through a confirmation step that needs a reason; every restore can be undone
// from the Activity tab.
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { backupsApi, errorText } from "./backupsApi";
import { diffFields, missingItems, formatValue } from "../../utils/backupRecords";
import { styles, btn, formatDateTime } from "./backupStyles";

const ITEM_LABELS = { comments: "comments", statusHistory: "status history entries" };

const itemSummary = (field, entry) =>
  field === "comments"
    ? `"${entry.item.comment}" by ${entry.item.adminName || entry.item.commentedBy || "unknown"}`
    : `${entry.item.status} by ${entry.item.changedBy || "unknown"}${entry.item.notes ? ` (${entry.item.notes})` : ""}`;

const Value = ({ value }) => (
  <pre style={{ margin: 0, whiteSpace: "pre-wrap", wordBreak: "break-word", fontFamily: "inherit" }}>{formatValue(value)}</pre>
);

const RecordDiff = ({ backup, collection, record }) => {
  const [live, setLive] = useState(null); // { record, hash, json }
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [fields, setFields] = useState([]);
  const [items, setItems] = useState({});
  const [confirming, setConfirming] = useState(null); // { mode, label }
  const [reason, setReason] = useState("");
  const [working, setWorking] = useState(false);

  const loadLive = useCallback(async () => {
    try {
      const data = await backupsApi.live(collection, record.id);
      setLive({ ...data, json: data.record ? JSON.parse(data.record) : null });
    } catch (err) {
      setError(errorText(err, "Couldn't load the live record."));
    }
  }, [collection, record.id]);

  useEffect(() => {
    loadLive();
  }, [loadLive]);

  const diff = useMemo(() => (live ? diffFields(record.json, live.json) : []), [live, record.json]);
  const missing = useMemo(() => (live?.json ? missingItems(collection, record.json, live.json) : {}), [live, collection, record.json]);

  const toggleField = (field) => {
    setFields((current) => (current.includes(field) ? current.filter((f) => f !== field) : [...current, field]));
    setItems((current) => ({ ...current, [field]: [] }));
  };
  const toggleItem = (field, id) =>
    setItems((current) => {
      const list = current[field] || [];
      return { ...current, [field]: list.includes(id) ? list.filter((i) => i !== id) : [...list, id] };
    });

  const chosenItems = Object.fromEntries(Object.entries(items).filter(([, ids]) => ids.length));
  const itemCount = Object.values(chosenItems).reduce((n, ids) => n + ids.length, 0);
  const deleted = live && !live.json;
  const changedCount = diff.filter((d) => d.changed && !d.protected).length;
  // Fields added to the live record since the backup (e.g. after a schema change) that a
  // whole-record restore would remove
  const newerFields = deleted ? [] : diff.filter((d) => d.backup === undefined && d.live !== undefined && !d.protected).map((d) => d.field);

  const restore = async () => {
    setWorking(true);
    setError("");
    try {
      const body = {
        backupId: backup._id,
        collection,
        id: record.id,
        record: record.text,
        expectedLiveHash: live.hash,
        reason,
        mode: confirming.mode,
        ...(confirming.mode === "partial" ? { fields, items: chosenItems } : {}),
      };
      await backupsApi.restore(body);
      setNotice(`Restored (${confirming.label}). You can undo this from the Activity tab.`);
      setConfirming(null);
      setReason("");
      setFields([]);
      setItems({});
      await loadLive();
    } catch (err) {
      setError(errorText(err, "The restore failed."));
      if (err?.response?.status === 409) await loadLive();
    } finally {
      setWorking(false);
    }
  };

  if (!live) return error ? <div style={styles.error}>{error}</div> : <p>Loading the live record...</p>;

  const partialLabel = [
    fields.length ? `${fields.length} field${fields.length === 1 ? "" : "s"}: ${fields.join(", ")}` : "",
    itemCount ? `${itemCount} item${itemCount === 1 ? "" : "s"}` : "",
  ]
    .filter(Boolean)
    .join(" and ");

  return (
    <section style={styles.card} aria-label="Compare and restore">
      <h2 style={styles.cardTitle}>Compare with the live record</h2>
      {error && <div style={styles.error}>{error}</div>}
      {notice && <div style={styles.notice}>{notice}</div>}
      {deleted ? (
        <div style={styles.warning}>This record no longer exists in the live database. You can re-create it from the backup.</div>
      ) : changedCount === 0 && !Object.keys(missing).length ? (
        <div style={styles.notice}>The live record matches this backup. Nothing to restore.</div>
      ) : null}

      <div style={{ overflowX: "auto" }}>
        <table style={styles.table}>
          <thead>
            <tr>
              <th style={styles.th}>Restore</th>
              <th style={styles.th}>Field</th>
              <th style={styles.th}>In backup ({formatDateTime(backup.createdAt)})</th>
              <th style={styles.th}>Live now</th>
            </tr>
          </thead>
          <tbody>
            {diff.map((d) => (
              <tr key={d.field} style={d.changed ? { background: "#fff8e1" } : undefined}>
                <td style={styles.td}>
                  {d.changed && !d.protected && !deleted && (
                    <input
                      type="checkbox"
                      aria-label={`Restore ${d.field}`}
                      checked={fields.includes(d.field)}
                      onChange={() => toggleField(d.field)}
                    />
                  )}
                </td>
                <td style={{ ...styles.td, fontWeight: d.changed ? "bold" : "normal" }}>{d.field}</td>
                <td style={styles.td}>
                  <Value value={d.backup} />
                </td>
                <td style={styles.td}>{deleted ? "—" : <Value value={d.live} />}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {Object.entries(missing).map(([field, entries]) => (
        <fieldset key={field} style={{ border: "1px solid #dee2e6", borderRadius: "6px", marginTop: "12px" }}>
          <legend>
            {entries.length} {ITEM_LABELS[field] || field} in the backup but not live
          </legend>
          {entries.map((entry) => (
            <label key={entry.id} style={{ display: "block", padding: "4px 0" }}>
              <input
                type="checkbox"
                disabled={fields.includes(field)}
                checked={(items[field] || []).includes(entry.id)}
                onChange={() => toggleItem(field, entry.id)}
              />{" "}
              {formatDateTime(entry.date)}: {itemSummary(field, entry)}
            </label>
          ))}
        </fieldset>
      ))}

      {!confirming && (
        <div style={{ ...styles.row, marginTop: "12px" }}>
          {!deleted && (
            <button
              style={btn("primary", { disabled: !fields.length && !itemCount })}
              disabled={!fields.length && !itemCount}
              onClick={() => setConfirming({ mode: "partial", label: partialLabel })}
            >
              Restore selected
            </button>
          )}
          <button
            style={btn(deleted ? "success" : "danger", { disabled: !deleted && changedCount === 0 })}
            disabled={!deleted && changedCount === 0}
            onClick={() =>
              setConfirming({ mode: "record", label: deleted ? "re-created the whole record" : "replaced the whole record" })
            }
          >
            {deleted ? "Re-create record" : "Restore whole record"}
          </button>
        </div>
      )}

      {confirming && (
        <div style={{ ...styles.warning, marginTop: "12px" }} role="alertdialog" aria-label="Confirm restore">
          <p style={{ marginTop: 0 }}>
            <strong>Confirm:</strong>{" "}
            {confirming.mode === "record"
              ? deleted
                ? "re-create this record exactly as it was in the backup."
                : `replace the entire live record with the backup version. Any changes made since will be lost (but can be undone).${
                    newerFields.length ? ` Fields added since this backup will be removed: ${newerFields.join(", ")}.` : ""
                  }`
              : `restore ${confirming.label} from the backup. Everything else stays as it is now.`}
          </p>
          <label htmlFor="restore-reason">Reason (kept in the activity log)</label>
          <textarea
            id="restore-reason"
            style={{ ...styles.input, display: "block", width: "100%", boxSizing: "border-box", margin: "6px 0" }}
            rows={2}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <div style={styles.row}>
            <button
              style={btn("danger", { disabled: working || reason.trim().length < 3 })}
              disabled={working || reason.trim().length < 3}
              onClick={restore}
            >
              {working ? "Restoring..." : "Confirm restore"}
            </button>
            <button style={btn("secondary")} disabled={working} onClick={() => setConfirming(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </section>
  );
};

export default RecordDiff;
