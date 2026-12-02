import React from "react";
import { render, screen, fireEvent, within, act } from "@testing-library/react";
import Navbar from "./Navbar";

// Chakra v3 and react-router v7 can't load under this Jest setup (see App.test.js), so stand in for them.
const mockNavigate = jest.fn();
let mockPathname = "/";
let mockDesktop = false;
jest.mock("react-router-dom", () => ({
  Link: ({ children }) => children,
  useNavigate: () => mockNavigate,
  useLocation: () => ({ pathname: mockPathname })
}), { virtual: true });

jest.mock("@chakra-ui/react", () => {
  const React = require("react");
  const passthrough = (tag) =>
    React.forwardRef(({ children, as, to, onClick, id, src, alt, ...rest }, ref) =>
      React.createElement(
        as && typeof as !== "string" ? as : tag,
        { ref, to, onClick, id, src, alt, "aria-label": rest["aria-label"], "aria-expanded": rest["aria-expanded"], "aria-controls": rest["aria-controls"], disabled: rest.disabled },
        children
      )
    );
  return { Flex: passthrough("div"), Box: passthrough("div"), Link: passthrough("a"), Button: passthrough("button"), Image: passthrough("img"), Portal: React.Fragment, useBreakpointValue: () => mockDesktop };
});

jest.mock("./drawer", () => {
  const React = require("react");
  const State = React.createContext(null);
  return {
    DrawerRoot: ({ children, open, onOpenChange }) => <State.Provider value={{ open, onOpenChange }}>{children}</State.Provider>,
    DrawerTrigger: ({ children }) => {
      const { onOpenChange } = React.useContext(State);
      return React.cloneElement(children, { onClick: () => onOpenChange({ open: true }) });
    },
    DrawerContent: ({ children }) => React.useContext(State).open ? <div role="dialog">{children}</div> : null,
    DrawerCloseTrigger: (props) => {
      const { onOpenChange } = React.useContext(State);
      return <button {...props} onClick={() => onOpenChange({ open: false })} />;
    },
    DrawerBackdrop: () => null,
    DrawerHeader: React.Fragment,
    DrawerBody: React.Fragment,
    DrawerTitle: "h2"
  };
});

let mockAuthCallback;
jest.mock("firebase/auth", () => ({
  onAuthStateChanged: (_auth, cb) => {
    mockAuthCallback = cb;
    return () => {};
  },
  signInWithPopup: jest.fn(),
  signOut: async () => {}
}));
jest.mock("../../Pages/Home/firebaseConfig", () => ({ auth: {}, provider: {}, getSignInErrorMessage: () => "" }));
jest.mock("axios", () => ({
  post: async () => ({}),
  get: async () => ({ data: { role: "associate" } })
}));

const renderNavbar = () => render(<Navbar />);

const signIn = async () => {
  await act(async () => {
    await mockAuthCallback({ email: "member@ucsd.edu", displayName: "Member", getIdToken: async () => "t" });
  });
};

test("the menu button opens and closes the mobile menu", () => {
  renderNavbar();
  expect(screen.queryByRole("dialog")).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
  expect(within(screen.getByRole("dialog")).getByRole("heading", { name: "Navigation" })).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Close menu" }));
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("signed out, the mobile menu shows View My Application and Sign in", () => {
  renderNavbar();
  fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
  const menu = within(screen.getByRole("dialog"));
  expect(menu.getByText("View My Application")).toBeInTheDocument();
  expect(menu.getByText("Sign in")).toBeInTheDocument();
  expect(menu.queryByText("Logout")).toBeNull();
  expect(menu.queryByText("Associate View")).toBeNull();
});

test("signed in as an associate, the mobile menu shows Associate View and Logout", async () => {
  renderNavbar();
  await signIn();
  fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
  const menu = within(screen.getByRole("dialog"));
  expect(menu.getByText("Associate View")).toBeInTheDocument();
  expect(menu.getByText("Logout")).toBeInTheDocument();
  expect(menu.queryByText("Sign in")).toBeNull();
});

test("picking an action closes the mobile menu", async () => {
  renderNavbar();
  await signIn();
  fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
  fireEvent.click(within(screen.getByRole("dialog")).getByText("Logout"));
  expect(screen.queryByRole("dialog")).toBeNull();
});

test.each(["route", "desktop breakpoint"])("the drawer closes on a %s change", (change) => {
  const { rerender } = renderNavbar();
  fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
  expect(screen.getByRole("dialog")).toBeInTheDocument();
  if (change === "route") mockPathname = "/associate";
  else mockDesktop = true;
  rerender(<Navbar />);
  expect(screen.queryByRole("dialog")).toBeNull();
  mockPathname = "/";
  mockDesktop = false;
});
