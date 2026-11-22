import React from "react";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import ScheduleTab from "./ScheduleTab";
import { backupsApi } from "./backupsApi";

jest.mock("./backupsApi", () => ({
  backupsApi: {
    status: jest.fn(),
    jobs: jest.fn(),
    updateSettings: jest.fn(),
    requestBackup: jest.fn(),
    cancelJob: jest.fn(),
  },
  errorText: (err, fallback) => err?.response?.data?.error || fallback,
}));

const status = (overrides = {}) => ({
  configured: true,
  schedulerRunning: true,
  settings: { enabled: true, timeOfDay: "02:00", timeZone: "America/Los_Angeles" },
  nextRun: "2026-11-22T10:00:00.000Z",
  lastBackup: { createdAt: "2026-11-21T10:00:00.000Z" },
  runningJob: null,
  stale: false,
  retentionDays: 30,
  ...overrides,
});

beforeEach(() => {
  jest.resetAllMocks();
  backupsApi.status.mockResolvedValue(status());
  backupsApi.jobs.mockResolvedValue([]);
});

test("stops nightly backups", async () => {
  backupsApi.updateSettings.mockResolvedValue({});
  render(<ScheduleTab />);
  fireEvent.click(await screen.findByRole("button", { name: "Stop nightly backups" }));
  await screen.findByText("Nightly backups stopped.");
  expect(backupsApi.updateSettings).toHaveBeenCalledWith({ enabled: false });
});

test("changes the nightly time", async () => {
  backupsApi.updateSettings.mockResolvedValue({});
  render(<ScheduleTab />);
  const save = await screen.findByRole("button", { name: "Save time" });
  expect(save).toBeDisabled();
  fireEvent.change(screen.getByLabelText("Run every night at"), { target: { value: "03:30" } });
  fireEvent.click(save);
  await waitFor(() => expect(backupsApi.updateSettings).toHaveBeenCalledWith({ timeOfDay: "03:30" }));
});

test("backs up now with a note", async () => {
  backupsApi.requestBackup.mockResolvedValue({});
  render(<ScheduleTab />);
  fireEvent.change(await screen.findByLabelText("Note for this backup"), { target: { value: "before rebuild" } });
  fireEvent.click(screen.getByRole("button", { name: "Back up now" }));
  await screen.findByText(/Backup started/);
  expect(backupsApi.requestBackup).toHaveBeenCalledWith({ note: "before rebuild" });
});

test("schedules a one-off backup at the chosen local time", async () => {
  backupsApi.requestBackup.mockResolvedValue({});
  render(<ScheduleTab />);
  fireEvent.change(await screen.findByLabelText("When to back up"), { target: { value: "2026-11-25T18:30" } });
  fireEvent.click(screen.getByRole("button", { name: "Schedule" }));
  await screen.findByText("Backup scheduled.");
  expect(backupsApi.requestBackup).toHaveBeenCalledWith({ runAt: new Date("2026-11-25T18:30").toISOString(), note: "" });
});

test("lists jobs and cancels a pending one", async () => {
  backupsApi.jobs.mockResolvedValue([
    { _id: "j1", kind: "scheduled", runAt: "2026-11-30T10:00:00.000Z", status: "pending", requestedBy: "boss@ucsd.edu", note: "later" },
    { _id: "j2", kind: "nightly", runAt: "2026-11-21T10:00:00.000Z", status: "failed", error: "Atlas unreachable" },
  ]);
  backupsApi.cancelJob.mockResolvedValue({});
  render(<ScheduleTab />);
  const table = within(await screen.findByRole("region", { name: "Recent backup jobs" }));
  expect(table.getByText("Atlas unreachable")).toBeInTheDocument();
  expect(table.getAllByRole("button", { name: "Cancel" })).toHaveLength(1);
  fireEvent.click(table.getByRole("button", { name: "Cancel" }));
  await screen.findByText("Backup canceled.");
  expect(backupsApi.cancelJob).toHaveBeenCalledWith("j1");
});

test("warns when backups are missed or not configured", async () => {
  backupsApi.status.mockResolvedValue(status({ stale: true, configured: false }));
  render(<ScheduleTab />);
  expect(await screen.findByText(/No backup in the last 26 hours/)).toBeInTheDocument();
  expect(screen.getByText(/aren't set up on the server/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Back up now" })).toBeDisabled();
});

test("shows the server's error message", async () => {
  backupsApi.requestBackup.mockRejectedValue({ response: { data: { error: "❌ Backups aren't set up" } } });
  render(<ScheduleTab />);
  fireEvent.click(await screen.findByRole("button", { name: "Back up now" }));
  expect(await screen.findByText("❌ Backups aren't set up")).toBeInTheDocument();
});
