import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import ActivityTab from "./ActivityTab";
import { backupsApi } from "./backupsApi";
import { decryptText } from "../../utils/backupCrypto";

jest.mock("./backupsApi", () => ({
  backupsApi: { activity: jest.fn(), previous: jest.fn(), undo: jest.fn() },
  errorText: (err, fallback) => err?.response?.data?.error || fallback,
}));
jest.mock("../../utils/backupCrypto", () => ({ decryptText: jest.fn() }));

const restoreEntry = {
  _id: "act1",
  action: "restore",
  by: "boss@ucsd.edu",
  at: "2026-11-21T18:00:00.000Z",
  details: { collection: "applications", recordId: "aaa", reason: "Status changed by mistake", mode: "partial", fields: ["status"], items: { comments: 1 } },
  previousHash: "hash",
};
const recreateEntry = {
  _id: "act2",
  action: "restore",
  by: "boss@ucsd.edu",
  at: "2026-11-21T18:05:00.000Z",
  details: { collection: "applications", recordId: "bbb", reason: "Deleted by accident", mode: "record", recreated: true },
  previousHash: null,
};
const unlocked = { identity: "AGE-SECRET-KEY-1TEST" };

beforeEach(() => {
  jest.resetAllMocks();
  window.confirm = jest.fn(() => true);
});

test("describes each kind of activity", async () => {
  backupsApi.activity.mockResolvedValue([
    restoreEntry,
    { _id: "a3", action: "settings-changed", by: "boss@ucsd.edu", at: "2026-11-21T17:00:00.000Z", details: { enabled: false } },
    { _id: "a4", action: "backup-requested", by: "boss@ucsd.edu", at: "2026-11-21T16:00:00.000Z", details: { kind: "manual" } },
    { _id: "a5", action: "restore-undone", by: "boss@ucsd.edu", at: "2026-11-21T19:00:00.000Z", details: { collection: "users", recordId: "ccc" } },
  ]);
  render(<ActivityTab unlocked={null} />);
  expect(await screen.findByText("Restored Applications aaa (fields: status; 1 item in comments)")).toBeInTheDocument();
  expect(screen.getByText("Status changed by mistake")).toBeInTheDocument();
  expect(screen.getByText("Schedule: turned nightly backups off")).toBeInTheDocument();
  expect(screen.getByText("Started a backup")).toBeInTheDocument();
  expect(screen.getByText("Undid a restore of Users ccc")).toBeInTheDocument();
});

test("undo needs an unlocked key", async () => {
  backupsApi.activity.mockResolvedValue([restoreEntry]);
  render(<ActivityTab unlocked={null} />);
  expect(await screen.findByRole("button", { name: "Undo" })).toBeDisabled();
  expect(screen.getByText(/first unlock any backup/)).toBeInTheDocument();
});

test("undo decrypts the replaced version in the browser and sends it back", async () => {
  backupsApi.activity.mockResolvedValue([restoreEntry]);
  backupsApi.previous.mockResolvedValue({ records: [{ collection: "applications", recordId: "aaa", previous: btoa("ENCRYPTED") }] });
  decryptText.mockResolvedValue('{"_id":{"$oid":"aaa"},"status":"Rejected"}');
  backupsApi.undo.mockResolvedValue({ undone: true });
  render(<ActivityTab unlocked={unlocked} />);
  fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
  await screen.findByText("Restore undone.");
  expect(String.fromCharCode(...decryptText.mock.calls[0][0])).toBe("ENCRYPTED"); // base64 decoded to bytes
  expect(decryptText.mock.calls[0][1]).toBe("AGE-SECRET-KEY-1TEST");
  expect(backupsApi.undo).toHaveBeenCalledWith("act1", ['{"_id":{"$oid":"aaa"},"status":"Rejected"}']);
});

test("undoing a re-created record deletes it without decrypting anything", async () => {
  backupsApi.activity.mockResolvedValue([recreateEntry]);
  backupsApi.previous.mockResolvedValue({ records: [{ collection: "applications", recordId: "bbb", previous: null }] });
  backupsApi.undo.mockResolvedValue({ undone: true, deleted: 1 });
  render(<ActivityTab unlocked={unlocked} />);
  fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
  await waitFor(() => expect(backupsApi.undo).toHaveBeenCalledWith("act2", [null]));
  expect(window.confirm).toHaveBeenCalledWith(expect.stringMatching(/deleted again/));
  expect(decryptText).not.toHaveBeenCalled();
});

test("a restore of several records is described and undone as one", async () => {
  const multi = {
    _id: "act3",
    action: "restore",
    by: "boss@ucsd.edu",
    at: "2026-11-22T18:00:00.000Z",
    details: {
      reason: "Group deleted by accident",
      records: [
        { collection: "groups", recordId: "g1", mode: "record", recreated: true },
        { collection: "rooms", recordId: "r1", mode: "partial", fields: ["name"], items: {} },
      ],
    },
  };
  backupsApi.activity.mockResolvedValue([multi]);
  backupsApi.previous.mockResolvedValue({ records: [{ previous: null }, { previous: btoa("OLD-ROOM") }] });
  decryptText.mockResolvedValue('{"_id":"r1","name":"Old"}');
  backupsApi.undo.mockResolvedValue({ undone: true, deleted: 1 });
  render(<ActivityTab unlocked={unlocked} />);
  expect(await screen.findByText("Restored groups g1 (re-created), rooms r1 (fields: name)")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  await waitFor(() => expect(backupsApi.undo).toHaveBeenCalledWith("act3", [null, '{"_id":"r1","name":"Old"}']));
  expect(window.confirm).toHaveBeenCalledWith(expect.stringMatching(/2 records/));
});

test("nothing happens if the confirmation is declined", async () => {
  window.confirm = jest.fn(() => false);
  backupsApi.activity.mockResolvedValue([restoreEntry]);
  render(<ActivityTab unlocked={unlocked} />);
  fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
  expect(backupsApi.undo).not.toHaveBeenCalled();
});

test("shows when a restore was already undone, and server refusals", async () => {
  backupsApi.activity.mockResolvedValue([{ ...restoreEntry, undoneAt: "2026-11-21T19:00:00.000Z", undoneBy: "reg@ucsd.edu" }, { ...recreateEntry }]);
  backupsApi.previous.mockResolvedValue({ records: [{ previous: null }] });
  backupsApi.undo.mockRejectedValue({ response: { data: { error: "❌ This record changed after the restore, so it can't be undone safely." } } });
  render(<ActivityTab unlocked={unlocked} />);
  expect(await screen.findByText(/Undone by reg@ucsd.edu/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  expect(await screen.findByText(/can't be undone safely/)).toBeInTheDocument();
});
