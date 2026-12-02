import React from "react";
import { render, screen } from "@testing-library/react";
import GroupDetails from "./GroupDetails";
jest.mock("./roomApi", () => ({}));
const group = { id: "g", name: "Tech-A-1", cycle: "test-cycle", notes: "", graded: 0, time: "Six",
  members: [{ applicationId: "a", name: "Avery", year: "1st", track: "Tech", grade: null }] };
test("shows unassigned room, ungraded members and an application detail link", () => {
  render(<GroupDetails group={group} />);
  expect(screen.getByText(/Room unassigned/)).toBeInTheDocument();
  expect(screen.getByText("0 of 1 graded")).toBeInTheDocument();
  expect(screen.getByText("Not graded")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Avery" })).toHaveAttribute("href", "/associate?cycle=test-cycle&application=a");
});
test("shows the assigned room, caser, notes and grading progress", () => {
  render(<GroupDetails group={{ ...group, graded: 1, room: { location: "Hall", notes: "Side door", casers: ["caser@example.test"] },
    members: [{ ...group.members[0], grade: "Split decision" }] }} />);
  expect(screen.getByText(/Six · Hall/)).toBeInTheDocument();
  expect(screen.getByText(/Side door/)).toBeInTheDocument();
  expect(screen.getByText(/caser@example.test/)).toBeInTheDocument();
  expect(screen.getByText("1 of 1 graded")).toBeInTheDocument();
  expect(screen.getByText("Split decision")).toBeInTheDocument();
});
test("hides grades and progress from admins who can't see them, and marks cancelled members", () => {
  render(<GroupDetails group={{ ...group, gradesVisible: false, graded: null, total: 1,
    members: [{ applicationId: "a", name: "Avery" }, { applicationId: "b", name: "Blake", cancelled: true }] }} />);
  expect(screen.queryByText(/graded/)).not.toBeInTheDocument();
  expect(screen.getByText("Cancelled")).toBeInTheDocument();
});
test("counts only active members in grading progress", () => {
  render(<GroupDetails group={{ ...group, gradesVisible: true, graded: 1, total: 1,
    members: [{ applicationId: "a", name: "Avery", grade: "Pass" }, { applicationId: "b", name: "Blake", cancelled: true, grade: "Fail" }] }} />);
  expect(screen.getByText("1 of 1 graded")).toBeInTheDocument();
});
test("saving notes on a group without any sends an empty string", async () => {
  const saveNotes = jest.fn().mockResolvedValue({ notes: "" });
  const { notes: _omit, ...legacy } = group;
  render(<GroupDetails group={{ ...legacy, canEdit: true }} saveNotes={saveNotes} />);
  screen.getByRole("button", { name: "Save notes" }).click();
  expect(saveNotes).toHaveBeenCalledWith("");
  expect(await screen.findByText("Notes saved.")).toBeInTheDocument();
});
test("a grader who hasn't voted sees that a member is graded but not the result", () => {
  render(<GroupDetails group={{ ...group, gradesVisible: true, graded: 1, total: 1,
    members: [{ applicationId: "a", name: "Avery", graded: true, grade: null }] }} />);
  expect(screen.getByText("Graded")).toBeInTheDocument();
  expect(screen.queryByText(/Pass|Fail/)).not.toBeInTheDocument();
});
