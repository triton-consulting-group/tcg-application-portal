// Side-by-side backup vs live record for any kind of record: restore the whole record, single
// fields (including ones inside nested documents), or single items of any list. Linked records
// that are missing from the live database (e.g. the group and room an evaluation points to) can be
// restored in the same step. Every restore needs a reason and can be undone from the Activity tab.
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { backupsApi, errorText } from "./backupsApi";
import {
  diffFields,
  listItemChanges,
  findLinks,
  formatValue,
  itemSummary,
  recordTitle,
  collectionLabel,
} from "../../utils/backupRecords";
import { styles, btn, formatDateTime } from "./backupStyles";

const linkKey = (link) => `${link.collection}\u0000${link.record.id}`;
const MAX_LINK_DEPTH = 4;
const MAX_MISSING_LINKS = 50;
const isWithin = (path, ancestor) => path === ancestor || path.startsWith(`${ancestor}.`);

const Value = ({ value }) => (
  <pre style={{ margin: 0, whiteSpace: "pre-wrap", wordBreak: "break-word", fontFamily: "inherit" }}>{formatValue(value)}</pre>
);

const RecordDiff = ({ backup, payload, collection, record }) => {
  const [live, setLive] = useState(null); // { record, hash, json }
  // Linked records missing from the live database: { outgoing, incoming }
  const [missingLinks, setMissingLinks] = useState({ outgoing: [], incoming: [] });
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [fields, setFields] = useState([]);
  const [items, setItems] = useState({});
  const [chosenLinks, setChosenLinks] = useState([]);
  const [confirming, setConfirming] = useState(null); // { mode, label }
  // A server check the admin must confirm before retrying: { kind: "collection-missing", collection }
  // or { kind: "schema-mismatch", details: [{ collection, id, problems }] }
  const [prompt, setPrompt] = useState(null);
  const [confirmed, setConfirmed] = useState({});
  const [reason, setReason] = useState("");
  const [working, setWorking] = useState(false);

  const links = useMemo(() => (payload ? findLinks(payload, collection, record) : { outgoing: [], incoming: [] }), [payload, collection, record]);

  const load = useCallback(async () => {
    const isMissing = async (link) => (await backupsApi.live(link.collection, link.record.id)).record === null;
    try {
      const data = await backupsApi.live(collection, record.id);
      setLive({ ...data, json: data.record ? JSON.parse(data.record) : null });
      // Follow what this record points to, and what those missing records point to in turn (an
      // evaluation -> its group -> the group's room), so a chain of deleted records comes back whole
      const seen = new Set([`${collection}\u0000${record.id}`]);
      const outgoing = [];
      let frontier = links.outgoing.filter((link) => !seen.has(linkKey(link)) && seen.add(linkKey(link)));
      for (let depth = 0; depth < MAX_LINK_DEPTH && frontier.length && outgoing.length < MAX_MISSING_LINKS; depth++) {
        const missing = (await Promise.all(frontier.map(async (link) => ((await isMissing(link)) ? link : null)))).filter(Boolean);
        outgoing.push(...missing.slice(0, MAX_MISSING_LINKS - outgoing.length));
        frontier = missing
          .flatMap((link) => findLinks(payload, link.collection, link.record).outgoing)
          .filter((link) => !seen.has(linkKey(link)) && seen.add(linkKey(link)));
      }
      const incoming = (await Promise.all(links.incoming.map(async (link) => ((await isMissing(link)) ? link : null)))).filter(
        (link) => link && !seen.has(linkKey(link))
      );
      setMissingLinks({ outgoing, incoming });
      // Records this one points to are needed for it to make sense, so they start ticked
      setChosenLinks(outgoing.map(linkKey));
    } catch (err) {
      setError(errorText(err, "Couldn't load the live record."));
    }
  }, [collection, record.id, links, payload]);

  useEffect(() => {
    load();
  }, [load]);

  const diff = useMemo(() => (live ? diffFields(record.json, live.json) : []), [live, record.json]);
  const itemChanges = useMemo(() => (live?.json ? listItemChanges(record.json, live.json) : {}), [live, record.json]);

  const deleted = live && !live.json;
  const chosenItems = Object.fromEntries(Object.entries(items).filter(([, ids]) => ids.length));
  const itemCount = Object.values(chosenItems).reduce((n, ids) => n + ids.length, 0);
  const changedTopLevel = diff.filter((d) => d.depth === 0 && d.changed).length;
  // Fields added to the live record since the backup (e.g. after a schema change) that a
  // whole-record restore would remove
  const newerFields = deleted ? [] : diff.filter((d) => d.depth === 0 && d.backup === undefined && d.live !== undefined).map((d) => d.path);
  const selectedLinks = [...missingLinks.outgoing, ...missingLinks.incoming].filter((link) => chosenLinks.includes(linkKey(link)));

  const fieldCovered = (path) => fields.some((f) => f !== path && isWithin(path, f));
  const toggleField = (path) => {
    setFields((current) =>
      current.includes(path) ? current.filter((f) => f !== path) : [...current.filter((f) => !isWithin(f, path)), path]
    );
    setItems((current) => Object.fromEntries(Object.entries(current).filter(([listPath]) => !isWithin(listPath, path))));
  };
  const toggleItem = (path, id) =>
    setItems((current) => {
      const list = current[path] || [];
      return { ...current, [path]: list.includes(id) ? list.filter((i) => i !== id) : [...list, id] };
    });
  const toggleLink = (key) => setChosenLinks((current) => (current.includes(key) ? current.filter((k) => k !== key) : [...current, key]));

  const restore = async (confirmations = confirmed) => {
    setWorking(true);
    setError("");
    try {
      const main = {
        collection,
        id: record.id,
        record: record.text,
        expectedLiveHash: live.hash,
        mode: confirming.mode,
        ...(confirming.mode === "partial" ? { fields, items: chosenItems } : {}),
      };
      const linked = selectedLinks.map((link) => ({
        collection: link.collection,
        id: link.record.id,
        record: link.record.text,
        expectedLiveHash: null,
        mode: "record",
      }));
      await backupsApi.restore({
        backupId: backup._id,
        reason,
        records: [main, ...linked],
        allowNewCollections: Boolean(confirmations.allowNewCollections),
        ...(confirmations.allowSchemaMismatch ? { allowSchemaMismatch: true } : {}),
      });
      setNotice(
        `Restored (${confirming.label}${linked.length ? ` and ${linked.length} linked record${linked.length === 1 ? "" : "s"}` : ""}). You can undo this from the Activity tab.`
      );
      setConfirming(null);
      setPrompt(null);
      setConfirmed({});
      setReason("");
      setFields([]);
      setItems({});
      await load();
    } catch (err) {
      const data = err?.response?.data;
      if (data?.code === "collection-missing" || data?.code === "schema-mismatch") {
        setConfirmed(confirmations);
        setPrompt({ kind: data.code, collection: data.collection, details: data.details || [] });
      } else {
        setError(errorText(err, "The restore failed."));
        if (err?.response?.status === 409) await load();
      }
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

  const linkList = (title, list) =>
    list.length > 0 && (
      <div>
        <strong>{title}</strong>
        {list.map((link) => (
          <label key={linkKey(link)} style={{ display: "block", padding: "4px 0" }}>
            <input type="checkbox" checked={chosenLinks.includes(linkKey(link))} onChange={() => toggleLink(linkKey(link))} />{" "}
            {collectionLabel(link.collection)}: {recordTitle(link.collection, link.record.display)}
          </label>
        ))}
      </div>
    );

  return (
    <section style={styles.card} aria-label="Compare and restore">
      <h2 style={styles.cardTitle}>Compare with the live record</h2>
      {error && <div style={styles.error}>{error}</div>}
      {notice && <div style={styles.notice}>{notice}</div>}
      {deleted ? (
        <div style={styles.warning}>This record no longer exists in the live database. You can re-create it from the backup.</div>
      ) : changedTopLevel === 0 ? (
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
            {diff.map((d) => {
              const covered = fieldCovered(d.path);
              const name = d.depth ? d.path.slice(d.parent.length + 1) : d.path;
              return (
                <tr key={d.path} style={d.changed ? { background: "#fff8e1" } : undefined}>
                  <td style={styles.td}>
                    {d.changed && !deleted && (
                      <input
                        type="checkbox"
                        aria-label={`Restore ${d.path}`}
                        disabled={covered || Boolean(chosenItems[d.path])}
                        checked={covered || fields.includes(d.path)}
                        onChange={() => toggleField(d.path)}
                      />
                    )}
                  </td>
                  <td style={{ ...styles.td, paddingLeft: `${8 + d.depth * 20}px`, fontWeight: d.changed ? "bold" : "normal" }}>
                    {d.depth ? "↳ " : ""}
                    {name}
                  </td>
                  <td style={styles.td}>{d.isDocument && d.changed && !deleted ? <span style={styles.muted}>see below</span> : <Value value={d.backup} />}</td>
                  <td style={styles.td}>
                    {deleted ? "—" : d.isDocument && d.changed ? <span style={styles.muted}>see below</span> : <Value value={d.live} />}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {Object.entries(itemChanges).map(([path, entries]) => {
        const listChosen = fields.some((f) => isWithin(path, f));
        return (
          <fieldset key={path} style={{ border: "1px solid #dee2e6", borderRadius: "6px", marginTop: "12px" }}>
            <legend>
              {entries.length} item{entries.length === 1 ? "" : "s"} in "{path}" differ from the backup
            </legend>
            {entries.map((entry) => (
              <label key={entry.id} style={{ display: "block", padding: "4px 0" }}>
                <input
                  type="checkbox"
                  disabled={listChosen}
                  checked={listChosen || (items[path] || []).includes(entry.id)}
                  onChange={() => toggleItem(path, entry.id)}
                />{" "}
                <span style={styles.badge(entry.status === "missing" ? "#dc3545" : "#fd7e14")}>
                  {entry.status === "missing" ? "missing" : "changed"}
                </span>{" "}
                {itemSummary(entry.item)}
              </label>
            ))}
          </fieldset>
        );
      })}

      {(missingLinks.outgoing.length > 0 || missingLinks.incoming.length > 0) && (
        <fieldset style={{ border: "1px solid #dee2e6", borderRadius: "6px", marginTop: "12px" }} aria-label="Linked records">
          <legend>Linked records missing from the live database (restored together with this one)</legend>
          {linkList("This record points to (directly or through each other):", missingLinks.outgoing)}
          {linkList("These point to this record:", missingLinks.incoming)}
        </fieldset>
      )}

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
            style={btn(deleted ? "success" : "danger", { disabled: !deleted && changedTopLevel === 0 })}
            disabled={!deleted && changedTopLevel === 0}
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
            {selectedLinks.length > 0 &&
              ` Also re-create ${selectedLinks.length} linked record${selectedLinks.length === 1 ? "" : "s"}; all of them are restored together or not at all.`}
          </p>
          {prompt ? (
            <div>
              {prompt.kind === "collection-missing" ? (
                <p>
                  The app no longer stores "{prompt.collection}" records. Restoring anyway re-creates that collection. Only do this
                  if you're sure the app should have them again.
                </p>
              ) : (
                <div>
                  <p>
                    This would leave records that don't fit the app's current data rules (for example a field that became required
                    after this backup was made). The app may reject them or refuse to start until they're fixed:
                  </p>
                  <ul>
                    {prompt.details.map((d) => (
                      <li key={`${d.collection}:${d.id}`}>
                        {collectionLabel(d.collection)} {d.id}: {d.problems.join("; ")}
                      </li>
                    ))}
                  </ul>
                  <p>Restoring only the fields you need usually avoids this.</p>
                </div>
              )}
              <div style={styles.row}>
                <button
                  style={btn("danger", { disabled: working })}
                  disabled={working}
                  onClick={() =>
                    restore({
                      ...confirmed,
                      [prompt.kind === "collection-missing" ? "allowNewCollections" : "allowSchemaMismatch"]: true,
                    })
                  }
                >
                  Restore anyway
                </button>
                <button
                  style={btn("secondary")}
                  disabled={working}
                  onClick={() => {
                    setPrompt(null);
                    setConfirmed({});
                  }}
                >
                  Go back
                </button>
              </div>
            </div>
          ) : (
            <>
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
                  onClick={() => restore({})}
                >
                  {working ? "Restoring..." : "Confirm restore"}
                </button>
                <button style={btn("secondary")} disabled={working} onClick={() => setConfirming(null)}>
                  Cancel
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
};

export default RecordDiff;
