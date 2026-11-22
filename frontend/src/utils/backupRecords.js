// Working with decrypted backup records in the browser. Each record arrives as canonical Extended
// JSON text; that exact text is what gets sent back to restore, so it is kept untouched alongside
// a readable version for display, search and comparison. Nothing here is specific to particular
// collections or fields, so new ones work without changes.

// Friendlier names for collections we know; any other collection is shown by its own name
const COLLECTION_LABELS = {
  applications: "Applications",
  admins: "Admins",
  users: "Users",
  casegroupassignments: "Case group assignments",
  casegroupbackups: "Case group backups",
  casegroupeditlogs: "Case group edit logs",
};

export const collectionLabel = (name) => COLLECTION_LABELS[name] || name;

// Every collection in a decrypted backup with its record count, applications first
export const collectionsIn = (payload) =>
  Object.keys(payload?.collections || {})
    .sort((a, b) => (a === "applications" ? -1 : b === "applications" ? 1 : a.localeCompare(b)))
    .map((key) => ({ key, label: collectionLabel(key), count: payload.collections[key].length }));

// Matches the server: {"$oid": "..."} -> hex, anything else -> its JSON
export const idKey = (jsonId) =>
  jsonId && typeof jsonId === "object" && typeof jsonId.$oid === "string" ? jsonId.$oid : JSON.stringify(jsonId);

// Extended JSON wrappers for single values ({"$oid": ...}, {"$date": ...}) as opposed to documents
const isValueWrapper = (value) => {
  const keys = Object.keys(value);
  return keys.length === 1 && keys[0].startsWith("$");
};

// A nested document (not a list, not a wrapped value like a date or id)
export const isDocument = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value) && !isValueWrapper(value);

// Canonical Extended JSON -> plain readable values (ids as hex, dates as ISO strings, numbers as numbers)
export const toDisplay = (value) => {
  if (Array.isArray(value)) return value.map(toDisplay);
  if (value && typeof value === "object") {
    const keys = Object.keys(value);
    if (keys.length === 1) {
      const [k] = keys;
      const v = value[k];
      if (k === "$oid") return v;
      if (k === "$date") {
        const ms = typeof v === "object" && v.$numberLong !== undefined ? Number(v.$numberLong) : v;
        return new Date(ms).toISOString();
      }
      if (k === "$numberInt" || k === "$numberDouble" || k === "$numberLong" || k === "$numberDecimal") return Number(v);
    }
    return Object.fromEntries(keys.map((key) => [key, toDisplay(value[key])]));
  }
  return value;
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

// One value as short readable text
export const formatValue = (value) => {
  if (value === undefined) return "(not set)";
  if (value === null) return "(empty)";
  if (typeof value === "string") return ISO_DATE.test(value) ? new Date(value).toLocaleString() : value;
  if (typeof value === "object") return JSON.stringify(value, null, 2);
  return String(value);
};

// A collection's records from a decrypted payload: [{ id, text, json, display }]
export const getRecords = (payload, collection) =>
  (payload?.collections?.[collection] || []).map((text) => {
    const json = JSON.parse(text);
    return { id: idKey(json._id), text, json, display: toDisplay(json) };
  });

const TITLE_FIELDS = ["fullName", "name", "title", "label", "email", "timeSlot"];

// A short label for any record: its name-like field (plus email), or its first few simple fields
export const recordTitle = (collection, display) => {
  const primaryField = TITLE_FIELDS.find((f) => typeof display[f] === "string" && display[f]);
  if (primaryField) {
    const email = primaryField !== "email" && typeof display.email === "string" ? ` · ${display.email}` : "";
    return `${display[primaryField]}${email}`;
  }
  const simple = Object.entries(display)
    .filter(([key, value]) => key !== "_id" && (typeof value === "string" || typeof value === "number"))
    .slice(0, 3)
    .map(([key, value]) => `${key}: ${value}`);
  return simple.length ? simple.join(" · ") : String(display._id);
};

// The distinct text values of a field across records (e.g. every status), for filters
export const distinctValues = (records, field) =>
  [...new Set(records.map((r) => r.display[field]).filter((v) => typeof v === "string" && v))].sort();

const searchableText = (display) =>
  Object.entries(display)
    .filter(([key]) => key !== "_id")
    .map(([, value]) => (typeof value === "object" ? JSON.stringify(value) : String(value)))
    .join(" ")
    .toLowerCase();

// Records matching every word of `query` (any field) and, optionally, a status
export const searchRecords = (records, query = "", { status = "" } = {}) => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return records.filter((record) => {
    if (status && record.display.status !== status) return false;
    if (!words.length) return true;
    const text = searchableText(record.display) + " " + record.id;
    return words.every((word) => text.includes(word));
  });
};

// Field-by-field comparison of a backup record with the live one (null when deleted), including
// fields inside nested documents. Rows: { path, depth, backup, live, changed, isDocument, parent }
export const diffFields = (backupJson, liveJson) => {
  const rows = [];
  const walk = (backupObj, liveObj, prefix, depth, parent) => {
    const keys = new Set([...Object.keys(backupObj || {}), ...Object.keys(liveObj || {})]);
    if (depth === 0) keys.delete("_id");
    [...keys].sort().forEach((key) => {
      const path = prefix ? `${prefix}.${key}` : key;
      const inBackup = Boolean(backupObj) && key in backupObj;
      const inLive = Boolean(liveObj) && key in liveObj;
      const b = inBackup ? backupObj[key] : undefined;
      const l = inLive ? liveObj[key] : undefined;
      const bothDocs = inBackup && isDocument(b) && (!inLive || isDocument(l));
      const changed = !liveJson || JSON.stringify(b) !== JSON.stringify(l);
      rows.push({
        path,
        depth,
        parent,
        backup: inBackup ? toDisplay(b) : undefined,
        live: inLive ? toDisplay(l) : undefined,
        changed,
        isDocument: bothDocs || (!inBackup && inLive && isDocument(l)),
      });
      // look inside nested documents that differ, so single values can be restored
      if (changed && liveJson && ((inBackup && isDocument(b)) || (inLive && isDocument(l)))) {
        walk(isDocument(b) ? b : null, isDocument(l) ? l : null, path, depth + 1, path);
      }
    });
  };
  walk(backupJson, liveJson, "", 0, null);
  return rows;
};

// Every list (at any depth inside nested documents) whose backup entries have their own _id
const listsWithIds = (json, prefix = "", found = []) => {
  Object.entries(json || {}).forEach(([key, value]) => {
    if (!prefix && key === "_id") return;
    const path = prefix ? `${prefix}.${key}` : key;
    if (Array.isArray(value) && value.some((item) => isDocument(item) && item._id !== undefined)) found.push(path);
    else if (isDocument(value)) listsWithIds(value, path, found);
  });
  return found;
};

const valueAtPath = (json, path) =>
  path.split(".").reduce((value, key) => (isDocument(value) && key in value ? value[key] : undefined), json);

// Short text describing a list item: its first few simple fields
export const itemSummary = (item) =>
  Object.entries(item)
    .filter(([key, value]) => key !== "_id" && value !== null && typeof value !== "object")
    .slice(0, 4)
    .map(([key, value]) => `${key}: ${formatValue(value)}`)
    .join(" · ") || item._id;

// Items of any list that are missing from the live record, or differ from it, per list path:
// { path: [{ id, status: "missing" | "changed", item, liveItem }] }
export const listItemChanges = (backupJson, liveJson) => {
  const result = {};
  if (!liveJson) return result;
  for (const path of listsWithIds(backupJson)) {
    const liveList = valueAtPath(liveJson, path);
    if (liveList !== undefined && !Array.isArray(liveList)) continue;
    const liveById = new Map(
      (liveList || []).filter((i) => isDocument(i) && i._id !== undefined).map((i) => [idKey(i._id), i])
    );
    const changes = valueAtPath(backupJson, path)
      .filter((item) => isDocument(item) && item._id !== undefined)
      .map((item) => {
        const live = liveById.get(idKey(item._id));
        if (live && JSON.stringify(live) === JSON.stringify(item)) return null;
        return { id: idKey(item._id), status: live ? "changed" : "missing", item: toDisplay(item), liveItem: live ? toDisplay(live) : undefined };
      })
      .filter(Boolean);
    if (changes.length) result[path] = changes;
  }
  return result;
};

// ---- links between records ----

const recordIndexes = new WeakMap();

// All records of a payload by ObjectId (built once per payload)
const indexOf = (payload) => {
  if (!recordIndexes.has(payload)) {
    const byId = new Map();
    for (const collection of Object.keys(payload.collections || {})) {
      for (const record of getRecords(payload, collection)) {
        if (record.json._id && typeof record.json._id.$oid === "string") byId.set(record.json._id.$oid, { collection, record });
      }
    }
    recordIndexes.set(payload, byId);
  }
  return recordIndexes.get(payload);
};

// ObjectId values a record points to (any field, any depth), ignoring ids of its own list items
const referencedIds = (value, key = "", found = new Set()) => {
  if (Array.isArray(value)) value.forEach((v) => referencedIds(v, key, found));
  else if (value && typeof value === "object") {
    if (typeof value.$oid === "string" && Object.keys(value).length === 1) {
      if (key !== "_id") found.add(value.$oid);
    } else Object.entries(value).forEach(([k, v]) => referencedIds(v, k, found));
  }
  return found;
};

const MAX_LINKS = 25;

// Other records in the same backup that this record points to (e.g. its group, room or applicant),
// and that point to it (e.g. evaluations of an application): { outgoing, incoming }, each
// [{ collection, record }]
export const findLinks = (payload, collection, record) => {
  const byId = indexOf(payload);
  const self = record.json._id && record.json._id.$oid;
  const outgoing = [...referencedIds(record.json)]
    .filter((oid) => oid !== self && byId.has(oid))
    .map((oid) => byId.get(oid))
    .slice(0, MAX_LINKS);
  const incoming = [];
  if (self) {
    const needle = `{"$oid":"${self}"}`;
    for (const name of Object.keys(payload.collections)) {
      for (const text of payload.collections[name]) {
        if (incoming.length >= MAX_LINKS) break;
        if (!text.includes(needle)) continue;
        const json = JSON.parse(text);
        if (json._id && json._id.$oid === self) continue;
        if (referencedIds(json).has(self)) {
          incoming.push({ collection: name, record: { id: idKey(json._id), text, json, display: toDisplay(json) } });
        }
      }
    }
  }
  return { outgoing, incoming };
};
