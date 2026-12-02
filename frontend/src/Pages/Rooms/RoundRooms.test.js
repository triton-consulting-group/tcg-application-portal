import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import RoundRooms from "./RoundRooms";
import { roomRequest } from "./roomApi";
jest.mock("./roomApi", () => ({ roomRequest: jest.fn(), displayError: err => err.message }));
const data = {
  round: { _id: "round", cycle: "test", name: "Case Night", status: "draft" }, canEdit: true,
  slots: { A: "6 pm", B: "7 pm" }, admins: [{ name: "Casey", email: "casey@example.test" }],
  rooms: [{ _id: "r", location: "Hall", notes: "Front door", capacity: 2, timeSlot: "A", casers: [] }],
  groups: [{ _id: "g", groupId: "Tech-A-1", timeSlot: "A", roomId: null }]
};
beforeEach(() => roomRequest.mockReset());
test("board previews auto-placement, lists remaining groups and commits the returned preview", async () => {
  roomRequest.mockResolvedValueOnce({ placements: [{ groupId: "g", group: "Tech-A-1", roomId: "r", location: "Hall", timeSlot: "A" }],
    remaining: ["Tech-B-1"], fingerprint: "reviewed" }).mockResolvedValueOnce({});
  const reload = jest.fn();
  render(<RoundRooms data={data} reload={reload} />);
  expect(screen.getByRole("link", { name: "Tech-A-1" })).toHaveAttribute("href", "/associate/rounds/round/groups/g");
  fireEvent.click(screen.getByRole("button", { name: "Preview auto-placement" }));
  expect(await screen.findByText("Still unplaced: Tech-B-1")).toBeInTheDocument();
  expect(roomRequest).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "Confirm placement" }));
  await waitFor(() => expect(reload).toHaveBeenCalled());
  expect(roomRequest).toHaveBeenLastCalledWith("post", "/round/auto-placement", { fingerprint: "reviewed" });
});
test("manual placement shows capacity warnings and retries only with explicit confirmation", async () => {
  roomRequest.mockRejectedValueOnce({ response: { data: { warnings: [{ code: "room-full", message: "Hall is full." }] } } }).mockResolvedValueOnce({});
  render(<RoundRooms data={data} reload={async () => {}} />);
  fireEvent.change(screen.getByRole("combobox", { name: "Room for Tech-A-1" }), { target: { value: "r" } });
  expect(await screen.findByText("Hall is full.")).toBeInTheDocument();
  expect(roomRequest).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "Save anyway" }));
  await waitFor(() => expect(roomRequest).toHaveBeenLastCalledWith("put", "/round/groups/g/room", { roomId: "r", confirmWarnings: true }));
});
test("read-only board shows details without editing controls", () => {
  render(<RoundRooms data={{ ...data, canEdit: false }} />);
  expect(screen.getByText("Hall")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Tech-A-1" })).toBeInTheDocument();
  expect(screen.queryByRole("button")).not.toBeInTheDocument();
});
test("a caser who is no longer an active admin can still be unchecked and removed", async () => {
  roomRequest.mockResolvedValueOnce({});
  const rooms = [{ ...data.rooms[0], casers: ["gone@example.test"] }];
  render(<RoundRooms data={{ ...data, rooms }} reload={async () => {}} />);
  fireEvent.click(screen.getByRole("button", { name: "Assign casers" }));
  const gone = screen.getByRole("checkbox", { name: /gone@example.test \(no longer an active admin\)/ });
  expect(gone).toBeChecked();
  fireEvent.click(gone);
  fireEvent.click(screen.getByRole("button", { name: "Save casers" }));
  await waitFor(() => expect(roomRequest).toHaveBeenLastCalledWith("put", "/round/rooms/r/casers", { casers: [] }));
});
