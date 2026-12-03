jest.mock("../PortalSettings/usePortalSettings", () => ({ __esModule: true, default: () => ({ settings: { wording: {}, caseNight: { slots: {} } }, error: "" }) }));
import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import axios from "axios";
import { getAuth, onAuthStateChanged } from "firebase/auth";
import ApplicationViewEdit from "./ApplicationViewEdit";

jest.mock("axios", () => ({ get: jest.fn(), put: jest.fn() }));
jest.mock("firebase/auth", () => ({ getAuth: jest.fn(), onAuthStateChanged: jest.fn() }));
jest.mock("@chakra-ui/react", () => ({ Box: "div" }));

const mockNavigate = jest.fn();
jest.mock("react-router-dom", () => ({
  useNavigate: () => mockNavigate,
  useSearchParams: () => [new URLSearchParams()],
  useParams: () => ({})
}), { virtual: true });

const user = { email: "applicant@example.test", getIdToken: async () => "test-token" };
const auth = { currentUser: user };

async function openApplication(phoneNumber) {
  getAuth.mockReturnValue(auth);
  onAuthStateChanged.mockImplementation((_auth, cb) => { cb(user); return () => {}; });
  const record = { email: user.email, fullName: "Test Applicant", phoneNumber };
  axios.get.mockImplementation(async (url) => ({
    data: url.endsWith("/case-night-config") ? { slots: {} } : record
  }));
  render(<ApplicationViewEdit />);
  return screen.findByRole("button", { name: "Edit Application" });
}

afterEach(() => { jest.restoreAllMocks(); jest.clearAllMocks(); });

test("a legacy application can be updated while its phone number is still missing", async () => {
  const edit = await openApplication();
  expect(screen.getByText("Not provided")).toBeInTheDocument();
  fireEvent.click(edit);
  const phone = screen.getByLabelText("Phone Number");
  expect(phone).not.toBeRequired();
  axios.put.mockResolvedValue({ status: 200 });
  fireEvent.submit(phone.form);
  await waitFor(() => expect(axios.put).toHaveBeenCalledTimes(1));
  expect(axios.put.mock.calls[0][1].has("phoneNumber")).toBe(false);
  await screen.findByRole("button", { name: "Edit Application" });
});

test("an applicant sees the phone validation error returned by the server", async () => {
  const edit = await openApplication("+18585550123");
  expect(screen.getByText("(858) 555-0123")).toBeInTheDocument();
  fireEvent.click(edit);
  const phone = screen.getByLabelText(/Phone Number/);
  expect(phone).toBeRequired();
  fireEvent.change(phone, { target: { value: "123" } });
  const alert = jest.spyOn(window, "alert").mockImplementation(() => {});
  jest.spyOn(console, "error").mockImplementation(() => {});
  axios.put.mockRejectedValue({ response: { data: { error: "Please enter a valid phone number." } } });
  fireEvent.submit(phone.form);
  await waitFor(() => expect(alert).toHaveBeenCalledWith("Error updating application: Please enter a valid phone number."));
  expect(axios.put.mock.calls[0][1].get("phoneNumber")).toBe("123");
});
