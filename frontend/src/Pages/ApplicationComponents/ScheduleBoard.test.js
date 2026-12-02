import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import axios from "axios";
import ScheduleBoard from "./ScheduleBoard";
jest.mock("axios", () => ({ get: jest.fn(), post: jest.fn(), put: jest.fn() }));
jest.mock("../../config/adminAuth", () => ({ getAdminAuthHeaders: async () => ({ Authorization: "Bearer fixture" }) }));

test("the board schedules an individual interview, opens its rooms, and publishes", async () => {
  let slot = null, published = false;
  axios.get.mockImplementation(async (url, { params }) => ({ data: params.kind === "case-night"
    ? { round: null, applicants: [] }
    : { round: slot ? { id: "round-id", status: published ? "published" : "draft" } : null, applicants: [{ id: "person", name: "Taylor", slot }] }
  }));
  axios.put.mockImplementation(async (url, { entries }) => { slot = entries[0].slot; });
  axios.post.mockImplementation(async () => { published = true; });
  render(<ScheduleBoard cycle="2030-spring"/>);
  fireEvent.click(screen.getByText("Schedule recruitment rounds"));
  await screen.findByText(/Build Case Night groups/);
  fireEvent.change(screen.getByLabelText("Schedule for"), { target: { value: "final-interview" } });
  const input = await screen.findByLabelText(/Taylor/);
  fireEvent.change(input, { target: { value: "2030-05-15T09:15" } });
  fireEvent.click(screen.getByText("Save interview times"));
  const rooms = await screen.findByText("Manage rooms and groups");
  expect(rooms).toHaveAttribute("href", "/associate/rounds/round-id/rooms");
  expect(axios.put).toHaveBeenCalledWith(expect.stringContaining("interview-slots"), { entries: [{ id: "person", slot: "2030-05-15T09:15", previousSlot: null }] }, expect.objectContaining({ params: { cycle: "2030-spring", kind: "final-interview" } }));
  fireEvent.click(screen.getByText("Publish schedule to applicants"));
  await waitFor(() => expect(screen.getByText("Round status: published")).toBeInTheDocument());
  expect(screen.getByLabelText(/Taylor/)).toBeDisabled();
});
