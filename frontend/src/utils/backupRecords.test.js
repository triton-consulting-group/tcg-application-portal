import {
  idKey,
  toDisplay,
  formatValue,
  getRecords,
  recordTitle,
  searchRecords,
  distinctValues,
  diffFields,
  listItemChanges,
  collectionsIn,
  collectionLabel,
  findLinks,
  itemSummary,
} from "./backupRecords";
import { readIdentity } from "./backupCrypto";

const oid = (hex) => ({ $oid: hex });
const date = (ms) => ({ $date: { $numberLong: String(ms) } });
const appJson = {
  _id: oid("6b022a9346483201b54ab86d"),
  fullName: "Ada Lovelace",
  email: "ada@ucsd.edu",
  phoneNumber: "+18585550100",
  status: "Case Night - Yes",
  createdAt: date(1790000000000),
  comments: [
    { _id: oid("aaaaaaaaaaaaaaaaaaaaaaaa"), comment: "kept", commentedAt: date(1790000000000) },
    { _id: oid("bbbbbbbbbbbbbbbbbbbbbbbb"), comment: "deleted", commentedAt: date(1780000000000) },
  ],
  __v: { $numberInt: "0" },
};
const otherJson = { _id: oid("6b022a9346483201b54ab86e"), fullName: "Grace Hopper", email: "grace@ucsd.edu", status: "Rejected" };
const payload = { version: 1, collections: { applications: [JSON.stringify(appJson), JSON.stringify(otherJson)], users: [] } };

describe("collections", () => {
  test("lists every collection in the backup, applications first", () => {
    const p = { collections: { rooms: ["{}"], applications: [], admins: ["{}", "{}"], evaluations: [] } };
    expect(collectionsIn(p)).toEqual([
      { key: "applications", label: "Applications", count: 0 },
      { key: "admins", label: "Admins", count: 2 },
      { key: "evaluations", label: "evaluations", count: 0 },
      { key: "rooms", label: "rooms", count: 1 },
    ]);
    expect(collectionLabel("casegroupassignments")).toBe("Case group assignments");
  });
});

describe("ids and display", () => {
  test("idKey matches the server's format", () => {
    expect(idKey({ $oid: "abc" })).toBe("abc");
    expect(idKey("global")).toBe('"global"');
    expect(idKey({ $numberInt: "7" })).toBe('{"$numberInt":"7"}');
  });

  test("toDisplay turns Extended JSON into plain values", () => {
    const display = toDisplay(appJson);
    expect(display._id).toBe("6b022a9346483201b54ab86d");
    expect(display.createdAt).toBe(new Date(1790000000000).toISOString());
    expect(display.__v).toBe(0);
  });

  test("formatValue labels missing and empty values", () => {
    expect(formatValue(undefined)).toBe("(not set)");
    expect(formatValue(null)).toBe("(empty)");
    expect(formatValue(3)).toBe("3");
  });
});

describe("records, titles and search", () => {
  const records = getRecords(payload, "applications");

  test("keeps each record's exact text next to its readable form", () => {
    expect(records[0].text).toBe(JSON.stringify(appJson));
    expect(records[0].id).toBe("6b022a9346483201b54ab86d");
  });

  test.each([
    ["applications", { fullName: "Ada", email: "ada@ucsd.edu" }, "Ada · ada@ucsd.edu"],
    ["admins", { name: "Boss", email: "boss@ucsd.edu" }, "Boss · boss@ucsd.edu"],
    ["users", { email: "u@ucsd.edu" }, "u@ucsd.edu"],
    ["rooms", { _id: "r1", building: "Center", capacity: 30 }, "building: Center · capacity: 30"],
    ["settings", { _id: "global", nested: { a: 1 } }, "global"],
  ])("titles a %s record", (collection, display, title) => {
    expect(recordTitle(collection, display)).toBe(title);
  });

  test.each([
    ["", 2],
    ["ADA ucsd", 1],
    ["8585550100", 1],
    ["deleted", 1],
    ["6b022a9346483201b54ab86e", 1],
    ["nobody", 0],
  ])("search %p finds %p", (query, count) => {
    expect(searchRecords(records, query)).toHaveLength(count);
  });

  test("filters by status, with statuses taken from the records themselves", () => {
    expect(distinctValues(records, "status")).toEqual(["Case Night - Yes", "Rejected"]);
    expect(searchRecords(records, "", { status: "Rejected" }).map((r) => r.display.fullName)).toEqual(["Grace Hopper"]);
  });
});

describe("diffFields", () => {
  test("marks changed fields and fields only on one side", () => {
    const live = { ...appJson, status: "Rejected", note: "added later" };
    const diff = Object.fromEntries(diffFields(appJson, live).map((d) => [d.path, d]));
    expect(diff._id).toBeUndefined();
    expect(diff.status).toMatchObject({ backup: "Case Night - Yes", live: "Rejected", changed: true, depth: 0 });
    expect(diff.email).toMatchObject({ changed: false });
    expect(diff.note).toMatchObject({ backup: undefined, live: "added later", changed: true });
    expect(diff.__v).toMatchObject({ changed: false });
  });

  test("looks inside nested documents that differ", () => {
    const backup = { _id: oid("1".repeat(24)), permissions: { canGrade: true, canChangeStatus: true, deep: { level: 2 } } };
    const live = { _id: oid("1".repeat(24)), permissions: { canGrade: false, canChangeStatus: true, deep: { level: 2 }, extra: true } };
    const rows = diffFields(backup, live);
    expect(rows.map((r) => [r.path, r.depth, r.changed])).toEqual([
      ["permissions", 0, true],
      ["permissions.canChangeStatus", 1, false],
      ["permissions.canGrade", 1, true],
      ["permissions.deep", 1, false],
      ["permissions.extra", 1, true],
    ]);
    expect(rows[0]).toMatchObject({ isDocument: true });
    expect(rows[2]).toMatchObject({ parent: "permissions", backup: true, live: false });
  });

  test("dates and ids are values, not nested documents", () => {
    const rows = diffFields({ _id: oid("1".repeat(24)), at: date(1) }, { _id: oid("1".repeat(24)), at: date(2) });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ path: "at", isDocument: false });
  });

  test("everything counts as changed when the record was deleted", () => {
    expect(diffFields(appJson, null).every((d) => d.changed && d.live === undefined)).toBe(true);
  });
});

describe("listItemChanges", () => {
  test("finds missing and changed items in any list with ids, at any depth", () => {
    const backup = {
      _id: oid("1".repeat(24)),
      comments: appJson.comments,
      round: { scores: [{ _id: "s1", score: 4 }, { _id: "s2", score: 5 }] },
      tags: ["a", "b"],
    };
    const live = {
      _id: oid("1".repeat(24)),
      comments: [appJson.comments[0]],
      round: { scores: [{ _id: "s1", score: 1 }] },
      tags: [],
    };
    expect(listItemChanges(backup, live)).toEqual({
      comments: [{ id: "bbbbbbbbbbbbbbbbbbbbbbbb", status: "missing", item: expect.objectContaining({ comment: "deleted" }), liveItem: undefined }],
      "round.scores": [
        { id: '"s1"', status: "changed", item: { _id: "s1", score: 4 }, liveItem: { _id: "s1", score: 1 } },
        { id: '"s2"', status: "missing", item: { _id: "s2", score: 5 }, liveItem: undefined },
      ],
    });
    expect(listItemChanges(backup, backup)).toEqual({});
    expect(listItemChanges(backup, null)).toEqual({});
  });

  test("itemSummary shows an item's simple fields", () => {
    expect(itemSummary({ _id: "x", comment: "Strong", adminName: "Officer", meta: { a: 1 } })).toBe("comment: Strong · adminName: Officer");
  });
});

describe("findLinks", () => {
  const roomId = "a".repeat(24);
  const groupId = "b".repeat(24);
  const appId = "c".repeat(24);
  const linked = {
    version: 1,
    collections: {
      rooms: [JSON.stringify({ _id: oid(roomId), name: "Center 101" })],
      groups: [JSON.stringify({ _id: oid(groupId), roomId: oid(roomId), members: [{ _id: oid("d".repeat(24)), applicationId: oid(appId) }] })],
      applications: [JSON.stringify({ _id: oid(appId), fullName: "Ada" })],
      evaluations: [JSON.stringify({ _id: oid("e".repeat(24)), applicationId: oid(appId), score: 4 })],
    },
  };

  test("finds records a record points to, at any depth, and records pointing to it", () => {
    const [group] = getRecords(linked, "groups");
    const links = findLinks(linked, "groups", group);
    expect(links.outgoing.map((l) => l.collection).sort()).toEqual(["applications", "rooms"]);
    expect(links.incoming).toEqual([]);

    const [app] = getRecords(linked, "applications");
    const appLinks = findLinks(linked, "applications", app);
    expect(appLinks.outgoing).toEqual([]);
    expect(appLinks.incoming.map((l) => l.collection).sort()).toEqual(["evaluations", "groups"]);
  });

  test("ignores ids of a record's own list items and ids outside the backup", () => {
    const [group] = getRecords(linked, "groups");
    const ids = findLinks(linked, "groups", group).outgoing.map((l) => l.record.id);
    expect(ids).not.toContain("d".repeat(24));
  });
});

describe("readIdentity", () => {
  test("finds the private key in a key file or pasted text", () => {
    expect(readIdentity("# created: today\n# public key: age1abc\nAGE-SECRET-KEY-1XYZ\n")).toBe("AGE-SECRET-KEY-1XYZ");
    expect(readIdentity("# created: today# public key: age1abcAGE-SECRET-KEY-1XYZ")).toBe("AGE-SECRET-KEY-1XYZ");
  });

  test("explains when the text isn't a private key", () => {
    expect(() => readIdentity("age1publickey")).toThrow(/AGE-SECRET-KEY-/);
  });
});
