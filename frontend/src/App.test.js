import { render, screen } from "@testing-library/react";
import App from "./App";

// CRA's Jest resolver predates package exports. In v7 these DOM router APIs
// are re-exported from react-router, whose CommonJS entry it can resolve.
jest.mock("react-router-dom", () => {
  global.TextEncoder = require("util").TextEncoder;
  return jest.requireActual("react-router");
}, { virtual: true });

jest.mock("./components/ui/provider", () => ({ Provider: ({ children }) => children }));
jest.mock("./components/ui/Navbar", () => () => null);
jest.mock("./components/ui/Footer", () => () => null);
jest.mock("./Pages/Home/GoogleRedirectReturn", () => () => null);
jest.mock("./Pages/Home/Homepage", () => () => null);
jest.mock("./Pages/ApplicationPage", () => () => null);
jest.mock("./Pages/AssociatePage", () => () => null);
jest.mock("./Pages/AdminLoginPage", () => () => null);
jest.mock("./Pages/AdminManagementPage", () => () => null);
jest.mock("./Pages/PortalSettings/PortalSettingsPage", () => () => null);
jest.mock("./Pages/Backups/BackupsPage", () => () => null);
jest.mock("./Pages/ApplicationComponents/ApplicationSubmitted", () => () => null);

function mockScreen(name) {
  return function RouteScreen() {
    const { useParams, useSearchParams } = require("react-router-dom");
    const { roundId, groupId } = useParams();
    const [query] = useSearchParams();
    const identifiers = [roundId, groupId, query.get("email")].filter(Boolean);
    return <output aria-label={name}>{identifiers.join(" / ")}</output>;
  };
}

jest.mock("./Pages/Rooms/RoomsPage", () => mockScreen("Rooms"));
jest.mock("./Pages/Rooms/GroupPage", () => mockScreen("Group"));
jest.mock("./Pages/ApplicationComponents/ApplicationViewEdit", () => mockScreen("My application"));

afterEach(() => { window.history.replaceState(null, "", "/"); });

test.each([
  ["/associate/rounds/round-42/rooms", "Rooms", "round-42"],
  ["/associate/rounds/round-42/groups/group-7", "Group", "round-42 / group-7"],
  ["/application/view?email=student%2Bclub%40example.org", "My application", "student+club@example.org"],
])("a fresh load of %s opens the correct screen with its parameters", async (url, name, identifiers) => {
  window.history.replaceState(null, "", url);
  render(<App />);
  expect(await screen.findByLabelText(name)).toHaveTextContent(identifiers);
});
