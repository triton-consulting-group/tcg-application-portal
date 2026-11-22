import {
  idKey,
  toDisplay,
  formatValue,
  getRecords,
  recordTitle,
  searchRecords,
  diffFields,
  missingItems,
} from "./backupRecords";
import { readIdentity } from "./backupCrypto";

const appJson = {
  _id: { $oid: "6b022a9346483201b54ab86d" },
  fullName: "Ada Lovelace",
  email: "ada@ucsd.edu",
  phoneNumber: "+18585550100",
  status: "Case Night - Yes",
  createdAt: { $date: { $numberLong: "1790000000000" } },
  comments: [
    { _id: { $oid: "aaaaaaaaaaaaaaaaaaaaaaaa" }, comment: "kept", commentedAt: { $date: { $numberLong: "1790000000000" } } },
    { _id: { $oid: "bbbbbbbbbbbbbbbbbbbbbbbb" }, comment: "deleted", commentedAt: { $date: { $numberLong: "1780000000000" } } },
  ],
  __v: { $numberInt: "0" },
};
const otherJson = { _id: { $oid: "6b022a9346483201b54ab86e" }, fullName: "Grace Hopper", email: "grace@ucsd.edu", status: "Rejected" };
const payload = { version: 1, collections: { applications: [JSON.stringify(appJson), JSON.stringify(otherJson)] } };

describe("ids and display", () => {
  test("idKey matches the server's format", () => {
    expect(idKey({ $oid: "abc" })).toBe("abc");
    expect(idKey("custom")).toBe('"custom"');
  });

  test("toDisplay turns Extended JSON into plain values", () => {
    const display = toDisplay(appJson);
    expect(display._id).toBe("6b022a9346483201b54ab86d");
    expect(display.createdAt).toBe(new Date(1790000000000).toISOString());
    expect(display.__v).toBe(0);
    expect(display.comments[1]).toEqual({ _id: "bbbbbbbbbbbbbbbbbbbbbbbb", comment: "deleted", commentedAt: new Date(1780000000000).toISOString() });
  });

  test("formatValue labels missing and empty values", () => {
    expect(formatValue(undefined)).toBe("(not set)");
    expect(formatValue(null)).toBe("(empty)");
    expect(formatValue("Rejected")).toBe("Rejected");
    expect(formatValue(3)).toBe("3");
  });
});

describe("records and search", () => {
  const records = getRecords(payload, "applications");

  test("keeps each record's exact text next to its readable form", () => {
    expect(records).toHaveLength(2);
    expect(records[0].text).toBe(JSON.stringify(appJson));
    expect(records[0].id).toBe("6b022a9346483201b54ab86d");
    expect(recordTitle("applications", records[0].display)).toBe("Ada Lovelace · ada@ucsd.edu");
    expect(getRecords(payload, "users")).toEqual([]);
  });

  test.each([
    ["", 2],
    ["ada", 1],
    ["ADA ucsd", 1],
    ["8585550100", 1],
    ["deleted", 1], // inside a comment
    ["6b022a9346483201b54ab86e", 1], // by id
    ["nobody", 0],
  ])("search %p finds %p", (query, count) => {
    expect(searchRecords(records, query)).toHaveLength(count);
  });

  test("filters by status", () => {
    expect(searchRecords(records, "", { status: "Rejected" }).map((r) => r.display.fullName)).toEqual(["Grace Hopper"]);
  });
});

describe("diffFields and missingItems", () => {
  const live = { ...appJson, status: "Rejected", comments: [appJson.comments[0]], note: "added later" };

  test("marks changed fields and fields only on one side", () => {
    const diff = Object.fromEntries(diffFields(appJson, live).map((d) => [d.field, d]));
    expect(diff._id).toBeUndefined();
    expect(diff.status).toMatchObject({ backup: "Case Night - Yes", live: "Rejected", changed: true });
    expect(diff.email).toMatchObject({ changed: false });
    expect(diff.note).toMatchObject({ backup: undefined, live: "added later", changed: true });
    expect(diff.__v).toMatchObject({ protected: true });
  });

  test("everything counts as changed when the record was deleted", () => {
    expect(diffFields(appJson, null).every((d) => d.changed && d.live === undefined)).toBe(true);
  });

  test("finds comments that exist only in the backup", () => {
    expect(missingItems("applications", appJson, live)).toEqual({
      comments: [{ id: "bbbbbbbbbbbbbbbbbbbbbbbb", date: new Date(1780000000000).toISOString(), item: expect.objectContaining({ comment: "deleted" }) }],
    });
    expect(missingItems("applications", appJson, appJson)).toEqual({});
    expect(missingItems("users", appJson, live)).toEqual({});
  });
});

describe("readIdentity", () => {
  test("finds the private key in a key file or pasted text", () => {
    expect(readIdentity("# created: today\n# public key: age1abc\nAGE-SECRET-KEY-1XYZ\n")).toBe("AGE-SECRET-KEY-1XYZ");
    expect(readIdentity("  AGE-SECRET-KEY-1XYZ  ")).toBe("AGE-SECRET-KEY-1XYZ");
    // a whole key file pasted into a one-line box loses its line breaks
    expect(readIdentity("# created: today# public key: age1abcAGE-SECRET-KEY-1XYZ")).toBe("AGE-SECRET-KEY-1XYZ");
  });

  test("explains when the text isn't a private key", () => {
    expect(() => readIdentity("age1publickey")).toThrow(/AGE-SECRET-KEY-/);
  });
});
