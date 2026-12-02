import React from "react";
import { render, screen } from "@testing-library/react";
import axios from "axios";
import RecruitmentSchedule from "./RecruitmentSchedule";
jest.mock("axios", () => ({ get: jest.fn() }));
const user = { email: "passer@example.test", getIdToken: async () => "synthetic" };

test("shows the verified applicant's Case Night group and final interview details", async () => {
  axios.get.mockResolvedValue({ data: { schedules: [
    { kind: "case-night", when: "6 PM Pacific", room: "Blue", location: "Hall", group: "T-A-1" },
    { kind: "final-interview", when: "2030-12-01 at 09:00 Pacific", room: "Green", location: "Level 2" }
  ] } });
  render(<RecruitmentSchedule user={user}/>);
  expect(await screen.findByText(/6 PM Pacific · Blue · Hall · Group T-A-1/)).toBeInTheDocument();
  expect(screen.getByText(/2030-12-01 at 09:00 Pacific · Green · Level 2/)).toBeInTheDocument();
  expect(axios.get).toHaveBeenCalledWith(expect.stringContaining("/email/passer%40example.test/schedule"), { headers: { Authorization: "Bearer synthetic" } });
});
test("explains when there is nothing published", async () => {
  axios.get.mockResolvedValue({ data: { schedules: [] } });
  render(<RecruitmentSchedule user={user}/>);
  expect(await screen.findByText(/no published schedule/i)).toBeInTheDocument();
});
