import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import DashboardHeader, { MenuButton, MenuItem } from "./DashboardHeader";
import RoomsLauncher from "../Rooms/RoomsLauncher";
import { roomRequest } from "../Rooms/roomApi";

jest.mock("../Rooms/roomApi", () => ({
  roomRequest: jest.fn(),
  displayError: (err) => err.message,
}));
jest.mock("../ApplicationComponents/ScheduleBoard", () => () => null);

const header = (adminInfo, selectedCycle = "2026-fall") => render(
  <DashboardHeader adminInfo={adminInfo} userName="Test" cycles={["2026-fall"]} selectedCycle={selectedCycle}
    onCycleChange={jest.fn()} onRefresh={jest.fn()} onExportCaseGroups={jest.fn()} onExportAll={jest.fn()}
    onBuildGroups={jest.fn()} onViewGroups={jest.fn()} onFinalize={jest.fn()} />
);

test("menus move focus with the arrow keys, run the item, and return focus to their button", () => {
  const first = jest.fn();
  const second = jest.fn();
  render(<MenuButton label="Export"><MenuItem onClick={first}>One</MenuItem><MenuItem onClick={second}>Two</MenuItem></MenuButton>);
  const trigger = screen.getByRole("button", { name: "Export" });
  fireEvent.click(trigger);
  expect(screen.getByRole("menuitem", { name: "One" })).toHaveFocus();
  fireEvent.keyDown(document, { key: "ArrowDown" });
  expect(screen.getByRole("menuitem", { name: "Two" })).toHaveFocus();
  fireEvent.keyDown(document, { key: "ArrowDown" });
  expect(screen.getByRole("menuitem", { name: "One" })).toHaveFocus();
  fireEvent.click(screen.getByRole("menuitem", { name: "One" }));
  expect(first).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
});

test("Escape and outside clicks close a menu", () => {
  render(<MenuButton label="Admin"><MenuItem onClick={jest.fn()}>Settings</MenuItem></MenuButton>);
  fireEvent.click(screen.getByRole("button", { name: "Admin" }));
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Admin" }));
  fireEvent.mouseDown(document.body);
  expect(screen.queryByRole("menu")).not.toBeInTheDocument();
});

test("the Rooms dropdown closes on Escape or an outside click, like the other menus", async () => {
  roomRequest.mockResolvedValue([{ _id: "r1", name: "Case Night", kind: "case-night" }]);
  render(<RoomsLauncher cycle="2026-fall" canCreate />);
  fireEvent.click(screen.getByRole("button", { name: "Rooms" }));
  expect(await screen.findByRole("link", { name: "Case Night rooms" })).toBeInTheDocument();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByRole("link", { name: "Case Night rooms" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Rooms" }));
  await screen.findByRole("link", { name: "Case Night rooms" });
  fireEvent.mouseDown(document.body);
  await waitFor(() => expect(screen.queryByRole("link", { name: "Case Night rooms" })).not.toBeInTheDocument());
});

test("step cards are numbered in order for what each admin can see", () => {
  const { unmount } = header({ role: "super_admin" });
  expect(screen.getAllByText(/^[1-4]$/).map((n) => n.textContent)).toEqual(["1", "2", "3", "4"]);
  unmount();
  header({ role: "admin", permissions: {} });
  expect(screen.getAllByText(/^[1-4]$/).map((n) => n.textContent)).toEqual(["1"]);
  expect(screen.queryByRole("button", { name: "Admin" })).not.toBeInTheDocument();
});
