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
  expect(await screen.findByText("Restored application aaa (fields: status; 1 comments)")).toBeInTheDocument();
  expect(screen.getByText("Status changed by mistake")).toBeInTheDocument();
  expect(screen.getByText("Schedule: turned nightly backups off")).toBeInTheDocument();
  expect(screen.getByText("Started a backup")).toBeInTheDocument();
  expect(screen.getByText("Undid a restore of user ccc")).toBeInTheDocument();
});

test("undo needs an unlocked key", async () => {
  backupsApi.activity.mockResolvedValue([restoreEntry]);
  render(<ActivityTab unlocked={null} />);
  expect(await screen.findByRole("button", { name: "Undo" })).toBeDisabled();
  expect(screen.getByText(/first unlock any backup/)).toBeInTheDocument();
});

test("undo decrypts the replaced version in the browser and sends it back", async () => {
  backupsApi.activity.mockResolvedValue([restoreEntry]);
  backupsApi.previous.mockResolvedValue(new ArrayBuffer(4));
  decryptText.mockResolvedValue('{"_id":{"$oid":"aaa"},"status":"Rejected"}');
  backupsApi.undo.mockResolvedValue({ undone: true });
  render(<ActivityTab unlocked={unlocked} />);
  fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
  await screen.findByText("Restore undone.");
  expect(decryptText).toHaveBeenCalledWith(expect.any(ArrayBuffer), "AGE-SECRET-KEY-1TEST");
  expect(backupsApi.undo).toHaveBeenCalledWith("act1", '{"_id":{"$oid":"aaa"},"status":"Rejected"}');
});

test("undoing a re-created record deletes it without decrypting anything", async () => {
  backupsApi.activity.mockResolvedValue([recreateEntry]);
  backupsApi.undo.mockResolvedValue({ undone: true, deleted: true });
  render(<ActivityTab unlocked={unlocked} />);
  fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
  await waitFor(() => expect(backupsApi.undo).toHaveBeenCalledWith("act2", null));
  expect(window.confirm).toHaveBeenCalledWith(expect.stringMatching(/deleted again/));
  expect(backupsApi.previous).not.toHaveBeenCalled();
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
  backupsApi.undo.mockRejectedValue({ response: { data: { error: "❌ This record changed after the restore, so it can't be undone safely." } } });
  render(<ActivityTab unlocked={unlocked} />);
  expect(await screen.findByText(/Undone by reg@ucsd.edu/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Undo" }));
  expect(await screen.findByText(/can't be undone safely/)).toBeInTheDocument();
});
