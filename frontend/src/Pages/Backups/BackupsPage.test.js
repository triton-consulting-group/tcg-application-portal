import React from "react";
import { render, screen } from "@testing-library/react";
import axios from "axios";
import BackupsPage from "./BackupsPage";

// CRA's Jest can't load axios's ES module build, so replace it entirely
jest.mock("axios", () => {
  const axios = jest.fn();
  axios.get = jest.fn();
  axios.post = jest.fn();
  return { __esModule: true, default: axios };
});
jest.mock("../../config/adminAuth", () => ({ getAdminAuthHeaders: async () => ({ Authorization: "Bearer t" }) }));
jest.mock("../Home/firebaseConfig", () => ({ auth: {} }));
let mockUser = { email: "boss@ucsd.edu" };
jest.mock("firebase/auth", () => ({
  onAuthStateChanged: (auth, callback) => {
    callback(mockUser);
    return () => {};
  },
}));

beforeEach(() => {
  jest.resetAllMocks();
  mockUser = { email: "boss@ucsd.edu" };
});

test("super admins see the backup tabs", async () => {
  axios.post.mockResolvedValueOnce({ data: { isAdmin: true, admin: { role: "super_admin" } } });
  render(<BackupsPage />);
  expect(await screen.findByRole("heading", { name: "Database Backups" })).toBeInTheDocument();
  expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Schedule", "Backups", "Browse & restore", "Activity"]);
});

test("regular admins are turned away", async () => {
  axios.post.mockResolvedValueOnce({ data: { isAdmin: true, admin: { role: "admin" } } });
  render(<BackupsPage />);
  expect(await screen.findByText(/Only super admins can manage backups/)).toBeInTheDocument();
  expect(screen.queryByRole("tab")).not.toBeInTheDocument();
});

test("failed checks are treated as no access", async () => {
  axios.post.mockRejectedValueOnce(new Error("network"));
  render(<BackupsPage />);
  expect(await screen.findByText(/Access denied/)).toBeInTheDocument();
});

test("signed-out visitors are asked to sign in", async () => {
  mockUser = null;
  render(<BackupsPage />);
  expect(await screen.findByText(/Please sign in/)).toBeInTheDocument();
  expect(axios.post).not.toHaveBeenCalled();
});
