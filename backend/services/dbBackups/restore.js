// Restoring records from a backup the server cannot decrypt.
//
// The browser decrypts the backup and sends back the exact text of one record. The server proves
// it came from the backup by matching its sha256 against the backup's manifest, then applies one of:
//   record   replace the whole live record (or re-create it if it was deleted)
//   partial  set chosen fields (including nested ones like permissions.canGrade), and/or put back
//            chosen items of any list whose entries have an _id (comments, scores, members...)
// Writes are conditional on the live record still matching what the admin previewed, so a record
// that changed in the meantime is never silently overwritten.
const format = require("./format");

const httpError = (status, message) => Object.assign(new Error(message), { status });

const MAX_REASON_LENGTH = 500;

const recordHash = (doc) => (doc ? format.sha256(format.serializeRecord(doc)) : null);

// Parses a record sent by the browser and proves it is exactly the one stored in the backup
const verifyBackupRecord = ({ manifestHash, recordText, id }) => {
  if (typeof recordText !== "string" || !manifestHash || format.sha256(recordText) !== manifestHash) {
    throw httpError(400, "That record isn't part of this backup (it may have been altered).");
  }
  const json = JSON.parse(recordText);
  if (format.idKey(json._id) !== id) throw httpError(400, "The record doesn't match the requested id.");
  return format.parseRecord(recordText);
};

// Plain embedded documents (not arrays, dates, ObjectIds or other BSON values)
const isPlainObject = (value) =>
  value !== null && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype;

// A field path like "permissions.canGrade": dot-separated names, no operators, never the _id
const parsePath = (path) => {
  const segments = typeof path === "string" && path ? path.split(".") : [];
  if (!segments.length || segments.some((seg) => !seg || seg.startsWith("$")) || segments[0] === "_id") {
    throw httpError(400, `"${path}" can't be restored on its own.`);
  }
  return segments;
};

// The value at a path; only embedded documents can be walked through (list positions move, so
// anything inside a list is restored as a whole list or as list items instead)
const valueAt = (doc, segments, path) => {
  let current = doc;
  for (let i = 0; i < segments.length; i++) {
    if (current === undefined) return { exists: false };
    if (!isPlainObject(current)) {
      throw httpError(400, `"${path}" is inside a list; restore the whole list or individual items instead.`);
    }
    if (!(segments[i] in current)) return { exists: false };
    current = current[segments[i]];
  }
  return { exists: true, value: current };
};

const overlaps = (a, b) => a === b || a.startsWith(`${b}.`) || b.startsWith(`${a}.`);

// Items in a list are matched by their own _id
const itemKey = (item) => (isPlainObject(item) && item._id !== undefined ? format.idKeyOf(item) : null);

// The live list with the chosen backup items put back: changed ones replaced in place, missing ones
// inserted next to the item they followed (or preceded) in the backup
const mergeItems = (backupItems, liveItems, chosenKeys, path) => {
  const result = liveItems.slice();
  const indexOf = (key) => (key === null ? -1 : result.findIndex((item) => itemKey(item) === key));
  const remaining = new Set(chosenKeys);
  backupItems.forEach((item, b) => {
    const key = itemKey(item);
    if (key === null || !remaining.has(key)) return;
    remaining.delete(key);
    const existing = indexOf(key);
    if (existing >= 0) {
      if (format.serializeRecord(result[existing]) === format.serializeRecord(item)) {
        throw httpError(409, `Item ${key} in ${path} already matches the backup.`);
      }
      result[existing] = item;
      return;
    }
    let at = -1;
    for (let j = b - 1; j >= 0 && at < 0; j--) {
      const pos = indexOf(itemKey(backupItems[j]));
      if (pos >= 0) at = pos + 1;
    }
    for (let j = b + 1; j < backupItems.length && at < 0; j++) {
      const pos = indexOf(itemKey(backupItems[j]));
      if (pos >= 0) at = pos;
    }
    result.splice(at < 0 ? result.length : at, 0, item);
  });
  if (remaining.size) throw httpError(400, `Item ${[...remaining][0]} isn't in the backup's ${path}.`);
  return result;
};

// Builds the write for a restore request; throws a 400/409 for anything not allowed.
//   record   replace the whole record, or re-create it if deleted
//   partial  `fields`: paths to set from the backup (or unset if the backup didn't have them)
//            `items`: { listPath: [itemKey...] } list items (matched by _id) to put back or revert
const planRestore = ({ mode, backupDoc, liveDoc, fields = [], items = {} }) => {
  if (mode === "record") {
    return liveDoc
      ? { kind: "replace", doc: backupDoc, summary: { mode } }
      : { kind: "insert", doc: backupDoc, summary: { mode, recreated: true } };
  }
  if (mode !== "partial") throw httpError(400, 'mode must be "record" or "partial".');
  if (!liveDoc) throw httpError(409, "This record no longer exists. Restore the whole record instead.");
  if (!Array.isArray(fields)) throw httpError(400, "fields must be a list.");
  if (!isPlainObject(items)) throw httpError(400, "items must be an object.");

  const set = {};
  const unset = {};
  const chosenPaths = [];
  const claim = (path) => {
    const clash = chosenPaths.find((other) => overlaps(other, path));
    if (clash) throw httpError(400, `Choose either "${clash}" or "${path}", not both.`);
    chosenPaths.push(path);
  };

  for (const path of fields) {
    const segments = parsePath(path);
    claim(path);
    const inBackup = valueAt(backupDoc, segments, path);
    const inLive = valueAt(liveDoc, segments, path);
    if (!inBackup.exists && !inLive.exists) throw httpError(400, `Unknown field "${path}".`);
    if (inBackup.exists) set[path] = inBackup.value;
    else unset[path] = "";
  }

  const itemCounts = {};
  for (const [path, keys] of Object.entries(items)) {
    if (!Array.isArray(keys) || keys.length === 0) continue;
    const segments = parsePath(path);
    claim(path);
    const inBackup = valueAt(backupDoc, segments, path);
    const inLive = valueAt(liveDoc, segments, path);
    if (!inBackup.exists || !Array.isArray(inBackup.value)) {
      throw httpError(400, `"${path}" isn't a list in the backup, so its items can't be restored individually.`);
    }
    if (inLive.exists && !Array.isArray(inLive.value)) {
      throw httpError(400, `"${path}" is no longer a list; restore the whole field instead.`);
    }
    if (keys.some((key) => typeof key !== "string")) throw httpError(400, "Item ids must be text.");
    set[path] = mergeItems(inBackup.value, inLive.exists ? inLive.value : [], keys, path);
    itemCounts[path] = keys.length;
  }

  const update = {};
  if (Object.keys(set).length) update.$set = set;
  if (Object.keys(unset).length) update.$unset = unset;
  if (!Object.keys(update).length) throw httpError(400, "Choose at least one field or item to restore.");
  return { kind: "update", update, summary: { mode, fields, items: itemCounts } };
};

// Applies a plan. The filter is the full live document the admin previewed, so the write only
// happens if nothing changed since; returns the record after the write. Pass a session to make it
// part of a transaction.
const applyPlan = async (collection, plan, liveDoc, session) => {
  const options = session ? { session } : {};
  try {
    if (plan.kind === "insert") {
      await collection.insertOne(plan.doc, options);
    } else {
      const result =
        plan.kind === "replace"
          ? await collection.replaceOne(liveDoc, plan.doc, options)
          : await collection.updateOne(liveDoc, plan.update, options);
      if (result.matchedCount !== 1) throw httpError(409, "This record changed since you previewed it. Reload and try again.");
    }
  } catch (err) {
    if (err.code === 11000) {
      throw httpError(409, `Restoring would duplicate a unique value (${Object.keys(err.keyValue || {}).join(", ") || "unique field"}). Another record already uses it.`);
    }
    throw err;
  }
  const _id = plan.kind === "insert" ? plan.doc._id : liveDoc._id;
  return collection.findOne({ _id }, options);
};

// The record a plan would leave behind, worked out in memory (plans only use $set/$unset on paths)
const resultOf = (plan, liveDoc) => {
  if (plan.kind !== "update") return plan.doc;
  // copy through canonical Extended JSON so ObjectIds, dates etc. keep their types
  const doc = format.parseRecord(format.serializeRecord(liveDoc));
  const walk = (path, create) => {
    const segments = path.split(".");
    let parent = doc;
    for (const seg of segments.slice(0, -1)) {
      if (!isPlainObject(parent[seg])) {
        if (!create) return {};
        parent[seg] = {};
      }
      parent = parent[seg];
    }
    return { parent, key: segments[segments.length - 1] };
  };
  for (const [path, value] of Object.entries(plan.update.$set || {})) {
    const { parent, key } = walk(path, true);
    parent[key] = value;
  }
  for (const path of Object.keys(plan.update.$unset || {})) {
    const { parent, key } = walk(path, false);
    if (parent) delete parent[key];
  }
  return doc;
};

const pathValue = (doc, path) =>
  path.split(".").reduce((value, key) => (isPlainObject(value) ? value[key] : undefined), doc);

// Ways a record doesn't fit the app's current model for its collection (none if the app has no
// model for it). Required fields are checked on the raw record, because restores write it as-is
// and a model default (e.g. a cycle) would otherwise hide that the field is missing.
const schemaProblems = (Model, doc) => {
  if (!Model || !doc) return [];
  const problems = Model.schema
    .requiredPaths()
    .filter((path) => {
      const value = pathValue(doc, path);
      return value === undefined || value === null;
    })
    .map((path) => `${path} is required by the app but missing`);
  try {
    const error = new Model(doc).validateSync();
    if (error) {
      for (const e of Object.values(error.errors)) {
        const message = `${e.path}: ${e.message}`;
        if (!problems.some((p) => p.startsWith(`${e.path} `))) problems.push(message);
      }
    }
  } catch (err) {
    problems.push(err.message);
  }
  return problems;
};

// Problems a restore would introduce (ones the live record already has don't count)
const newSchemaProblems = (Model, after, live) => {
  const existing = new Set(schemaProblems(Model, live));
  return schemaProblems(Model, after).filter((p) => !existing.has(p));
};

const validateReason = (reason) => {
  if (typeof reason !== "string" || reason.trim().length < 3 || reason.length > MAX_REASON_LENGTH) {
    throw httpError(400, `Give a reason for the restore (3-${MAX_REASON_LENGTH} characters).`);
  }
  return reason.trim();
};

module.exports = {
  resultOf,
  schemaProblems,
  newSchemaProblems,
  isPlainObject,
  mergeItems,
  recordHash,
  verifyBackupRecord,
  planRestore,
  applyPlan,
  validateReason,
  httpError,
};
