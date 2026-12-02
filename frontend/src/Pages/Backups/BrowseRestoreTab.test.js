import React from "react";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import BrowseRestoreTab from "./BrowseRestoreTab";
import { backupsApi } from "./backupsApi";
import { decryptBackup } from "../../utils/backupCrypto";

jest.mock("./backupsApi", () => ({
  backupsApi: { download: jest.fn(), live: jest.fn(), restore: jest.fn() },
  errorText: (err, fallback) => err?.response?.data?.error || fallback,
}));
jest.mock("../../utils/backupCrypto", () => ({
  ...jest.requireActual("../../utils/backupCrypto"),
  decryptBackup: jest.fn(),
}));

const backup = { _id: "b1", createdAt: "2026-11-21T10:00:00.000Z" };
const date = (iso) => ({ $date: { $numberLong: String(Date.parse(iso)) } });
const deletedComment = { _id: { $oid: "cccccccccccccccccccccccc" }, comment: "Strong case", adminName: "Officer", commentedAt: date("2026-10-01T00:00:00Z") };
const adaJson = {
  _id: { $oid: "aaaaaaaaaaaaaaaaaaaaaaaa" },
  fullName: "Ada Lovelace",
  email: "ada@ucsd.edu",
  status: "Case Night - Yes",
  comments: [deletedComment],
};
const graceJson = { _id: { $oid: "bbbbbbbbbbbbbbbbbbbbbbbb" }, fullName: "Grace Hopper", email: "grace@ucsd.edu", status: "Rejected", comments: [] };
const payload = {
  version: 1,
  meta: {},
  collections: { applications: [JSON.stringify(adaJson), JSON.stringify(graceJson)], users: [], casegroupassignments: [] },
};
const KEY = "AGE-SECRET-KEY-1TESTTESTTEST";

beforeEach(() => jest.resetAllMocks());

describe("unlocking", () => {
  test("asks to open a backup first", () => {
    render(<BrowseRestoreTab backup={null} unlocked={null} onUnlocked={() => {}} />);
    expect(screen.getByText(/Open a backup from the Backups tab first/)).toBeInTheDocument();
  });

  test("decrypts with a pasted key and hands the result to the page", async () => {
    backupsApi.download.mockResolvedValue(new ArrayBuffer(8));
    decryptBackup.mockResolvedValue(payload);
    const onUnlocked = jest.fn();
    render(<BrowseRestoreTab backup={backup} unlocked={null} onUnlocked={onUnlocked} />);
    fireEvent.change(screen.getByLabelText("Private key"), { target: { value: `# comment\n${KEY}` } });
    fireEvent.click(screen.getByRole("button", { name: "Decrypt" }));
    await waitFor(() => expect(onUnlocked).toHaveBeenCalledWith({ backup, identity: KEY, payload }));
    expect(decryptBackup).toHaveBeenCalledWith(expect.any(ArrayBuffer), KEY);
  });

  test("explains a bad key without sending anything", async () => {
    render(<BrowseRestoreTab backup={backup} unlocked={null} onUnlocked={() => {}} />);
    fireEvent.change(screen.getByLabelText("Private key"), { target: { value: "age1publickey" } });
    fireEvent.click(screen.getByRole("button", { name: "Decrypt" }));
    expect(await screen.findByText(/doesn't contain an age private key/)).toBeInTheDocument();
    expect(backupsApi.download).not.toHaveBeenCalled();
  });

  test("shows decryption failures", async () => {
    backupsApi.download.mockResolvedValue(new ArrayBuffer(8));
    decryptBackup.mockRejectedValue(new Error("Couldn't decrypt: wrong key, or the file is damaged."));
    render(<BrowseRestoreTab backup={backup} unlocked={null} onUnlocked={() => {}} />);
    fireEvent.change(screen.getByLabelText("Private key"), { target: { value: KEY } });
    fireEvent.click(screen.getByRole("button", { name: "Decrypt" }));
    expect(await screen.findByText(/wrong key/)).toBeInTheDocument();
  });
});

describe("search and restore", () => {
  const unlocked = { backup, identity: KEY, payload };
  const renderUnlocked = () => render(<BrowseRestoreTab backup={backup} unlocked={unlocked} onUnlocked={() => {}} />);

  test("searches records and filters by status", () => {
    renderUnlocked();
    const list = () => within(screen.getByRole("list", { name: "Matching records" }));
    expect(list().getAllByRole("button")).toHaveLength(2);
    fireEvent.change(screen.getByLabelText("Search records"), { target: { value: "grace" } });
    expect(list().getAllByRole("button").map((b) => b.textContent)).toEqual([expect.stringContaining("Grace Hopper")]);
    fireEvent.change(screen.getByLabelText("Search records"), { target: { value: "" } });
    fireEvent.change(screen.getByLabelText("Status filter"), { target: { value: "Case Night - Yes" } });
    expect(list().getAllByRole("button").map((b) => b.textContent)).toEqual([expect.stringContaining("Ada Lovelace")]);
  });

  test("restores one field and one deleted comment with a reason", async () => {
    const liveJson = { ...adaJson, status: "Rejected", comments: [] };
    backupsApi.live.mockResolvedValue({ record: JSON.stringify(liveJson), hash: "live-hash" });
    backupsApi.restore.mockResolvedValue({ activityId: "act1" });
    renderUnlocked();
    fireEvent.click(screen.getByRole("button", { name: /Ada Lovelace/ }));

    fireEvent.click(await screen.findByLabelText("Restore status"));
    fireEvent.click(screen.getByRole("checkbox", { name: /Strong case/ }));
    fireEvent.click(screen.getByRole("button", { name: "Restore selected" }));

    const confirm = screen.getByRole("alertdialog", { name: "Confirm restore" });
    const confirmButton = within(confirm).getByRole("button", { name: "Confirm restore" });
    expect(confirmButton).toBeDisabled();
    fireEvent.change(within(confirm).getByLabelText(/Reason/), { target: { value: "Status changed by mistake" } });
    fireEvent.click(confirmButton);

    await screen.findByText(/Restored \(1 field: status and 1 item\)/);
    expect(backupsApi.restore).toHaveBeenCalledWith({
      backupId: "b1",
      reason: "Status changed by mistake",
      allowNewCollections: false,
      records: [
        {
          collection: "applications",
          id: "aaaaaaaaaaaaaaaaaaaaaaaa",
          record: JSON.stringify(adaJson),
          expectedLiveHash: "live-hash",
          mode: "partial",
          fields: ["status"],
          items: { comments: ["cccccccccccccccccccccccc"] },
        },
      ],
    });
  });

  test("offers to re-create a deleted record", async () => {
    backupsApi.live.mockResolvedValue({ record: null, hash: null });
    backupsApi.restore.mockResolvedValue({ activityId: "act2" });
    renderUnlocked();
    fireEvent.click(screen.getByRole("button", { name: /Grace Hopper/ }));
    expect(await screen.findByText(/no longer exists in the live database/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Restore selected" })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Re-create record" }));
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: "Deleted by accident" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm restore" }));
    await waitFor(() =>
      expect(backupsApi.restore).toHaveBeenCalledWith(
        expect.objectContaining({ records: [expect.objectContaining({ mode: "record", id: "bbbbbbbbbbbbbbbbbbbbbbbb", expectedLiveHash: null })] })
      )
    );
  });

  test("a record changed since the preview shows the server's message and reloads", async () => {
    backupsApi.live
      .mockResolvedValueOnce({ record: JSON.stringify({ ...adaJson, status: "Rejected" }), hash: "h1" })
      .mockResolvedValueOnce({ record: JSON.stringify({ ...adaJson, status: "Accepted" }), hash: "h2" });
    backupsApi.restore.mockRejectedValue({ response: { status: 409, data: { error: "❌ This record changed since you previewed it." } } });
    renderUnlocked();
    fireEvent.click(screen.getByRole("button", { name: /Ada Lovelace/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Restore whole record" }));
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: "Undo bad edit" } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm restore" }));
    expect(await screen.findByText(/changed since you previewed it/)).toBeInTheDocument();
    await waitFor(() => expect(backupsApi.live).toHaveBeenCalledTimes(2));
    const compare = screen.getByRole("region", { name: "Compare and restore" });
    expect(await within(compare).findByText("Accepted")).toBeInTheDocument();
  });
});

test("warns that a whole-record restore removes fields added since the backup", async () => {
  backupsApi.live.mockResolvedValue({ record: JSON.stringify({ ...adaJson, status: "Rejected", cycle: "2026-fall" }), hash: "h" });
  render(<BrowseRestoreTab backup={backup} unlocked={{ backup, identity: KEY, payload }} onUnlocked={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: /Ada Lovelace/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Restore whole record" }));
  expect(screen.getByRole("alertdialog")).toHaveTextContent("Fields added since this backup will be removed: cycle.");
});

test("hides record types the backup doesn't contain", () => {
  const { casegroupassignments, ...rest } = payload.collections;
  const older = { ...payload, collections: rest };
  render(<BrowseRestoreTab backup={backup} unlocked={{ backup, identity: KEY, payload: older }} onUnlocked={() => {}} />);
  expect(within(screen.getByLabelText("Record type")).getAllByRole("option").map((o) => o.value)).toEqual(["applications", "users"]);
});

describe("any kind of record", () => {
  const oid = (hex) => ({ $oid: hex });
  const roomId = "a".repeat(24);
  const groupId = "b".repeat(24);
  const room = { _id: oid(roomId), name: "Center 101" };
  const group = {
    _id: oid(groupId),
    number: 3,
    roomId: oid(roomId),
    settings: { visible: true, color: "blue" },
    scores: [{ _id: "s1", judge: "A", score: 4 }, { _id: "s2", judge: "B", score: 5 }],
  };
  const linkedPayload = {
    version: 1,
    meta: {},
    collections: { groups: [JSON.stringify(group)], rooms: [JSON.stringify(room)], admins: [] },
  };
  const open = () => {
    render(<BrowseRestoreTab backup={backup} unlocked={{ backup, identity: KEY, payload: linkedPayload }} onUnlocked={() => {}} />);
    fireEvent.change(screen.getByLabelText("Record type"), { target: { value: "groups" } });
    fireEvent.click(screen.getByRole("button", { name: /number: 3/ }));
  };
  const confirmWith = async (reasonText) => {
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: reasonText } });
    fireEvent.click(screen.getByRole("button", { name: "Confirm restore" }));
  };

  test("lists every collection in the backup", () => {
    render(<BrowseRestoreTab backup={backup} unlocked={{ backup, identity: KEY, payload: linkedPayload }} onUnlocked={() => {}} />);
    expect(within(screen.getByLabelText("Record type")).getAllByRole("option").map((o) => o.textContent)).toEqual([
      "Admins (0)",
      "groups (1)",
      "rooms (1)",
    ]);
  });

  test("restores one nested value and one changed list item", async () => {
    const liveGroup = { ...group, settings: { visible: false, color: "blue" }, scores: [{ _id: "s1", judge: "A", score: 1 }, group.scores[1]] };
    backupsApi.live.mockImplementation(async (collection) =>
      collection === "groups" ? { record: JSON.stringify(liveGroup), hash: "g-hash" } : { record: JSON.stringify(room), hash: "r-hash" }
    );
    backupsApi.restore.mockResolvedValue({ activityId: "a1" });
    open();
    fireEvent.click(await screen.findByLabelText("Restore settings.visible"));
    fireEvent.click(screen.getByRole("checkbox", { name: /changed.*judge: A/ }));
    fireEvent.click(screen.getByRole("button", { name: "Restore selected" }));
    await confirmWith("Wrong settings saved");
    await waitFor(() =>
      expect(backupsApi.restore).toHaveBeenCalledWith(
        expect.objectContaining({
          records: [expect.objectContaining({ collection: "groups", mode: "partial", fields: ["settings.visible"], items: { scores: ['"s1"'] } })],
        })
      )
    );
  });

  test("choosing a nested document covers everything inside it", async () => {
    const liveGroup = { ...group, settings: { visible: false, color: "red" } };
    backupsApi.live.mockImplementation(async (collection) =>
      collection === "groups" ? { record: JSON.stringify(liveGroup), hash: "g" } : { record: JSON.stringify(room), hash: "r" }
    );
    open();
    fireEvent.click(await screen.findByLabelText("Restore settings.color"));
    fireEvent.click(screen.getByLabelText("Restore settings"));
    expect(screen.getByLabelText("Restore settings.color")).toBeDisabled();
    expect(screen.getByLabelText("Restore settings.color")).toBeChecked();
  });

  test("offers linked records missing from the live database and restores them together", async () => {
    backupsApi.live.mockImplementation(async (collection) =>
      collection === "groups" ? { record: null, hash: null } : { record: null, hash: null }
    );
    backupsApi.restore.mockResolvedValue({ activityId: "a2" });
    open();
    const linkedBox = await screen.findByRole("group", { name: "Linked records" });
    const roomBox = within(linkedBox).getByRole("checkbox", { name: /rooms: Center 101/ });
    expect(roomBox).toBeChecked(); // records it points to start ticked
    fireEvent.click(screen.getByRole("button", { name: "Re-create record" }));
    expect(screen.getByRole("alertdialog")).toHaveTextContent("Also re-create 1 linked record");
    await confirmWith("Group deleted by accident");
    await waitFor(() =>
      expect(backupsApi.restore).toHaveBeenCalledWith(
        expect.objectContaining({
          records: [
            expect.objectContaining({ collection: "groups", mode: "record" }),
            { collection: "rooms", id: roomId, record: JSON.stringify(room), expectedLiveHash: null, mode: "record" },
          ],
        })
      )
    );
    expect(await screen.findByText(/and 1 linked record/)).toBeInTheDocument();
  });

  test("shows what doesn't fit the app's current rules and can restore anyway", async () => {
    backupsApi.live.mockResolvedValue({ record: null, hash: null });
    backupsApi.restore
      .mockRejectedValueOnce({
        response: { status: 409, data: { error: "❌ rules", code: "schema-mismatch", details: [{ collection: "groups", id: groupId, problems: ["cycle is required by the app but missing"] }] } },
      })
      .mockResolvedValueOnce({ activityId: "a4" });
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Re-create record" }));
    await confirmWith("Bring the group back");
    expect(await screen.findByText(/cycle is required by the app but missing/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Restore anyway" }));
    await waitFor(() =>
      expect(backupsApi.restore).toHaveBeenLastCalledWith(expect.objectContaining({ allowSchemaMismatch: true, allowNewCollections: false }))
    );
  });

  test("both confirmations can be needed, one after the other", async () => {
    backupsApi.live.mockResolvedValue({ record: null, hash: null });
    backupsApi.restore
      .mockRejectedValueOnce({ response: { status: 409, data: { error: "❌", code: "collection-missing", collection: "groups" } } })
      .mockRejectedValueOnce({ response: { status: 409, data: { error: "❌", code: "schema-mismatch", details: [{ collection: "groups", id: groupId, problems: ["x"] }] } } })
      .mockResolvedValueOnce({ activityId: "a5" });
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Re-create record" }));
    await confirmWith("Bring it back");
    fireEvent.click(await screen.findByRole("button", { name: "Restore anyway" }));
    await screen.findByText(/don't fit the app's current data rules/);
    fireEvent.click(screen.getByRole("button", { name: "Restore anyway" }));
    await waitFor(() =>
      expect(backupsApi.restore).toHaveBeenLastCalledWith(expect.objectContaining({ allowNewCollections: true, allowSchemaMismatch: true }))
    );
  });

  test("follows a chain of deleted records: evaluation -> group -> room", async () => {
    const evalId = "c".repeat(24);
    const evaluation = { _id: oid(evalId), groupId: oid(groupId), evaluator: "e@ucsd.edu", result: "Pass" };
    const chain = { ...linkedPayload, collections: { ...linkedPayload.collections, evaluations: [JSON.stringify(evaluation)] } };
    backupsApi.live.mockResolvedValue({ record: null, hash: null }); // all three deleted
    backupsApi.restore.mockResolvedValue({ activityId: "a6" });
    render(<BrowseRestoreTab backup={backup} unlocked={{ backup, identity: KEY, payload: chain }} onUnlocked={() => {}} />);
    fireEvent.change(screen.getByLabelText("Record type"), { target: { value: "evaluations" } });
    fireEvent.click(screen.getByRole("button", { name: /evaluator: e@ucsd.edu/ }));
    const linkedBox = await screen.findByRole("group", { name: "Linked records" });
    expect(within(linkedBox).getByRole("checkbox", { name: /groups: number: 3/ })).toBeChecked();
    expect(within(linkedBox).getByRole("checkbox", { name: /rooms: Center 101/ })).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Re-create record" }));
    await confirmWith("Whole case night group deleted");
    await waitFor(() =>
      expect(backupsApi.restore.mock.calls[0][0].records.map((r) => r.collection)).toEqual(["evaluations", "groups", "rooms"])
    );
  });

  test("asks before re-creating a collection the app no longer has", async () => {
    backupsApi.live.mockResolvedValue({ record: null, hash: null });
    backupsApi.restore
      .mockRejectedValueOnce({ response: { status: 409, data: { error: "❌ no longer stores", code: "collection-missing", collection: "groups" } } })
      .mockResolvedValueOnce({ activityId: "a3" });
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Re-create record" }));
    await confirmWith("Bring the old groups back");
    fireEvent.click(await screen.findByRole("button", { name: "Restore anyway" }));
    await waitFor(() => expect(backupsApi.restore).toHaveBeenLastCalledWith(expect.objectContaining({ allowNewCollections: true })));
  });
});
