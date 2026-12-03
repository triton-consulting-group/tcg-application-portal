import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import BackupListTab from "./BackupListTab";
import { backupsApi } from "./backupsApi";

jest.mock("./backupsApi", () => ({
  backupsApi: { list: jest.fn(), download: jest.fn() },
  errorText: (err, fallback) => err?.response?.data?.error || fallback,
}));

const backup = {
  _id: "b1",
  createdAt: "2026-11-21T10:00:00.000Z",
  expiresAt: "2026-12-21T10:00:00.000Z",
  trigger: "manual",
  requestedBy: "boss@ucsd.edu",
  note: "before rebuild",
  sizeBytes: 166709,
  counts: { applications: 400, users: 2 },
};

beforeEach(() => {
  jest.resetAllMocks();
  global.URL.createObjectURL = jest.fn(() => "blob:x");
  global.URL.revokeObjectURL = jest.fn();
  // jsdom can't follow download links; the file save itself isn't under test
  jest.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
});

afterEach(() => jest.restoreAllMocks());

test("lists backups with their details", async () => {
  backupsApi.list.mockResolvedValue([backup]);
  render(<BackupListTab onOpen={() => {}} />);
  expect(await screen.findByText("before rebuild")).toBeInTheDocument();
  expect(screen.getByText("Manual")).toBeInTheDocument();
  expect(screen.getByText("163 KB")).toBeInTheDocument();
  expect(screen.getByText("402")).toBeInTheDocument();
});

test("Open hands the backup to the page", async () => {
  backupsApi.list.mockResolvedValue([backup]);
  const onOpen = jest.fn();
  render(<BackupListTab onOpen={onOpen} />);
  fireEvent.click(await screen.findByRole("button", { name: "Open" }));
  expect(onOpen).toHaveBeenCalledWith(backup);
});

test("downloads the encrypted file", async () => {
  backupsApi.list.mockResolvedValue([backup]);
  backupsApi.download.mockResolvedValue(new ArrayBuffer(4));
  render(<BackupListTab onOpen={() => {}} />);
  fireEvent.click(await screen.findByRole("button", { name: "Download encrypted" }));
  await waitFor(() => expect(URL.createObjectURL).toHaveBeenCalled());
  expect(backupsApi.download).toHaveBeenCalledWith("b1");
});

test("explains when there are no backups", async () => {
  backupsApi.list.mockResolvedValue([]);
  render(<BackupListTab onOpen={() => {}} />);
  expect(await screen.findByText(/No backups yet/)).toBeInTheDocument();
});
