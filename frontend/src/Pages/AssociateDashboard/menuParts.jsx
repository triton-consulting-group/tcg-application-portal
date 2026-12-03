import React, { useEffect } from "react";

// Shared pieces for the dashboard's dropdown menus (header menus, cycle picker, Rooms launcher).

export function ChevronIcon({ open }) {
  return (
    <svg className={"dash-chevron" + (open ? " dash-chevron--open" : "")} width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const ITEMS = '[role="menuitem"]:not(:disabled), [role="menuitemradio"]:not(:disabled), a[href], button:not(:disabled)';
const focusables = (list) => (list ? Array.from(list.querySelectorAll(ITEMS)) : []);

// While a popup is open: close it on an outside click or Escape (returning focus to its trigger),
// move focus into it when it opens, and let the arrow keys, Home and End move between its items.
export function useMenu(open, setOpen, rootRef, triggerRef, listRef) {
  useEffect(() => {
    if (!open) return undefined;
    const items = focusables(listRef.current);
    const selected = listRef.current?.querySelector('[aria-checked="true"]');
    (selected || items[0])?.focus();

    const onClick = (event) => { if (rootRef.current && !rootRef.current.contains(event.target)) setOpen(false); };
    const onKey = (event) => {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
        return;
      }
      if (!listRef.current?.contains(document.activeElement)) return;
      const all = focusables(listRef.current);
      const index = all.indexOf(document.activeElement);
      const next = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: all.length - 1 }[event.key];
      if (next === undefined || !all.length) return;
      event.preventDefault();
      all[(next + all.length) % all.length].focus();
    };
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, setOpen, rootRef, triggerRef, listRef]);
}
