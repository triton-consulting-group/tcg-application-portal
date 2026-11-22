// Working with decrypted backup records in the browser. Each record arrives as canonical Extended
// JSON text; that exact text is what gets sent back to restore, so it is kept untouched alongside
// a readable version for display, search and comparison.

export const RESTORABLE = [
  { key: "applications", label: "Applications" },
  { key: "casegroupassignments", label: "Case group assignments" },
  { key: "users", label: "Users" },
];

// Arrays whose individual items can be restored, and the date field shown for each item
export const ITEM_ARRAYS = {
  applications: { comments: "commentedAt", statusHistory: "changedAt" },
};

// Matches the server: {"$oid": "..."} -> hex, anything else -> its JSON
export const idKey = (jsonId) =>
  jsonId && typeof jsonId === "object" && typeof jsonId.$oid === "string" ? jsonId.$oid : JSON.stringify(jsonId);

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

// A short label for a record in result lists
export const recordTitle = (collection, display) => {
  if (collection === "applications") return `${display.fullName || "(no name)"} · ${display.email || ""}`;
  if (collection === "casegroupassignments") {
    return `${display.timeSlot || "?"} · group ${display.groupNumber ?? "?"} · ${display.candidateType || ""}`;
  }
  return display.email || display.name || display._id;
};

const searchableText = (display) =>
  Object.entries(display)
    .filter(([key]) => key !== "_id")
    .map(([, value]) => (typeof value === "object" ? JSON.stringify(value) : String(value)))
    .join(" ")
    .toLowerCase();

// Records matching every word of `query` (any field) and, for applications, the status filter
export const searchRecords = (records, query = "", { status = "" } = {}) => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return records.filter((record) => {
    if (status && record.display.status !== status) return false;
    if (!words.length) return true;
    const text = searchableText(record.display) + " " + record.id;
    return words.every((word) => text.includes(word));
  });
};

// Field-by-field comparison of a backup record with the live one (null when deleted)
export const diffFields = (backupJson, liveJson) => {
  const fields = new Set([...Object.keys(backupJson), ...Object.keys(liveJson || {})]);
  fields.delete("_id");
  return [...fields].sort().map((field) => {
    const inBackup = field in backupJson;
    const inLive = Boolean(liveJson) && field in liveJson;
    return {
      field,
      backup: inBackup ? toDisplay(backupJson[field]) : undefined,
      live: inLive ? toDisplay(liveJson[field]) : undefined,
      changed: !liveJson || JSON.stringify(backupJson[field]) !== JSON.stringify(liveJson[field]),
      protected: field === "__v",
    };
  });
};

// Items (e.g. comments) present in the backup but missing from the live record, per array field
export const missingItems = (collection, backupJson, liveJson) => {
  const arrays = ITEM_ARRAYS[collection] || {};
  const result = {};
  for (const [field, dateField] of Object.entries(arrays)) {
    const liveIds = new Set(((liveJson && liveJson[field]) || []).filter((i) => i && i._id).map((i) => idKey(i._id)));
    const missing = (backupJson[field] || [])
      .filter((item) => item && item._id && !liveIds.has(idKey(item._id)))
      .map((item) => ({ id: idKey(item._id), date: toDisplay(item[dateField]), item: toDisplay(item) }));
    if (missing.length) result[field] = missing;
  }
  return result;
};

// The values an application's status can take, for the search filter
export const APPLICATION_STATUSES = [
  "Under Review",
  "Case Night - Yes",
  "Case Night - No",
  "Final Interview - Yes",
  "Final Interview - No",
  "Final Interview - Maybe",
  "Accepted",
  "Rejected",
];
