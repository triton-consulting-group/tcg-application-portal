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
test("says grades are hidden instead of showing everyone as ungraded when the server omits them", () => {
  const { graded, ...hidden } = group;
  render(<GroupDetails group={{ ...hidden, members: [{ applicationId: "a", name: "Avery", year: "1st", track: "Tech" }] }} />);
  expect(screen.getByText(/Grades are visible to super admins/)).toBeInTheDocument();
  expect(screen.queryByText(/graded$/)).not.toBeInTheDocument();
  expect(screen.queryByText("Not graded")).not.toBeInTheDocument();
});
