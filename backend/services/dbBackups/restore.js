// Restoring records from a backup the server cannot decrypt.
//
// The browser decrypts the backup and sends back the exact text of one record. The server proves
// it came from the backup by matching its sha256 against the backup's manifest, then applies one of:
//   record   replace the whole live record (or re-create it if it was deleted)
//   partial  set chosen top-level fields, and/or re-add chosen missing array items (comments, ...)
// Writes are conditional on the live record still matching what the admin previewed, so a record
// that changed in the meantime is never silently overwritten.
const format = require("./format");

const httpError = (status, message) => Object.assign(new Error(message), { status });

// Arrays of subdocuments whose individual items can be restored, with the field to keep them sorted by
const ITEM_ARRAYS = {
  applications: { comments: "commentedAt", statusHistory: "changedAt" },
};
const PROTECTED_FIELDS = ["_id", "__v"];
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

const sameId = (a, b) => format.idKeyOf(a) === format.idKeyOf(b);

const validateFields = (fields, backupDoc, liveDoc) => {
  if (!Array.isArray(fields)) throw httpError(400, "fields must be a list.");
  for (const field of fields) {
    if (typeof field !== "string" || !field || /[.$]/.test(field) || PROTECTED_FIELDS.includes(field)) {
      throw httpError(400, `"${field}" can't be restored on its own.`);
    }
    if (!(field in backupDoc) && !(field in liveDoc)) throw httpError(400, `Unknown field "${field}".`);
  }
};

// Builds the write for a restore request; throws a 400/409 for anything not allowed
const planRestore = ({ collection, mode, backupDoc, liveDoc, fields = [], items = {} }) => {
  if (mode === "record") {
    return liveDoc
      ? { kind: "replace", doc: backupDoc, summary: { mode } }
      : { kind: "insert", doc: backupDoc, summary: { mode, recreated: true } };
  }
  if (mode !== "partial") throw httpError(400, 'mode must be "record" or "partial".');
  if (!liveDoc) throw httpError(409, "This record no longer exists. Restore the whole record instead.");
  if (!items || typeof items !== "object" || Array.isArray(items)) throw httpError(400, "items must be an object.");

  validateFields(fields, backupDoc, liveDoc);
  const set = {};
  const unset = {};
  for (const field of fields) {
    if (field in backupDoc) set[field] = backupDoc[field];
    else unset[field] = "";
  }

  const push = {};
  const itemCounts = {};
  const arrays = ITEM_ARRAYS[collection] || {};
  for (const [field, ids] of Object.entries(items)) {
    if (!(field in arrays)) throw httpError(400, `Items in "${field}" can't be restored individually.`);
    if (!Array.isArray(ids) || ids.length === 0) continue;
    if (fields.includes(field)) throw httpError(400, `Choose either the whole "${field}" field or some of its items.`);
    const backupItems = Array.isArray(backupDoc[field]) ? backupDoc[field] : [];
    const liveItems = Array.isArray(liveDoc[field]) ? liveDoc[field] : [];
    const chosen = ids.map((itemId) => {
      const item = backupItems.find((i) => i && i._id !== undefined && format.idKeyOf(i) === itemId);
      if (!item) throw httpError(400, `Item ${itemId} isn't in the backup's ${field}.`);
      if (liveItems.some((live) => live && live._id !== undefined && sameId(live, item))) {
        throw httpError(409, `Item ${itemId} is already in the live ${field}.`);
      }
      return item;
    });
    push[field] = { $each: chosen, $sort: { [arrays[field]]: 1 } };
    itemCounts[field] = chosen.length;
  }

  const update = {};
  if (Object.keys(set).length) update.$set = set;
  if (Object.keys(unset).length) update.$unset = unset;
  if (Object.keys(push).length) update.$push = push;
  if (!Object.keys(update).length) throw httpError(400, "Choose at least one field or item to restore.");
  return { kind: "update", update, summary: { mode, fields, items: itemCounts } };
};

// Applies a plan. `filter` is the full live document the admin previewed, so the write only
// happens if nothing changed since; returns the record after the write.
const applyPlan = async (collection, plan, liveDoc) => {
  try {
    if (plan.kind === "insert") {
      await collection.insertOne(plan.doc);
    } else {
      const result =
        plan.kind === "replace"
          ? await collection.replaceOne(liveDoc, plan.doc)
          : await collection.updateOne(liveDoc, plan.update);
      if (result.matchedCount !== 1) throw httpError(409, "This record changed since you previewed it. Reload and try again.");
    }
  } catch (err) {
    if (err.code === 11000) {
      throw httpError(409, `Restoring would duplicate a unique value (${Object.keys(err.keyValue || {}).join(", ") || "unique field"}). Another record already uses it.`);
    }
    throw err;
  }
  const _id = plan.kind === "insert" ? plan.doc._id : liveDoc._id;
  return collection.findOne({ _id });
};

const validateReason = (reason) => {
  if (typeof reason !== "string" || reason.trim().length < 3 || reason.length > MAX_REASON_LENGTH) {
    throw httpError(400, `Give a reason for the restore (3-${MAX_REASON_LENGTH} characters).`);
  }
  return reason.trim();
};

module.exports = {
  ITEM_ARRAYS,
  recordHash,
  verifyBackupRecord,
  planRestore,
  applyPlan,
  validateReason,
  httpError,
};
