import React, { useEffect, useRef, useState } from "react";
import ScheduleBoard from "../ApplicationComponents/ScheduleBoard";
import RoomsLauncher from "../Rooms/RoomsLauncher";

export function ChevronIcon({ open }) {
  return (
    <svg className={"dash-chevron" + (open ? " dash-chevron--open" : "")} width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function RefreshIcon() {
  return (
    <svg className="dash-refresh" width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M20 11a8 8 0 1 0-2.34 5.66M20 4v7h-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

// Closes a popup on outside click or Escape.
function useDismiss(open, setOpen, ref) {
  useEffect(() => {
    if (!open) return undefined;
    const onClick = (event) => { if (ref.current && !ref.current.contains(event.target)) setOpen(false); };
    const onKey = (event) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", onClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onClick);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, setOpen, ref]);
}

// A button that opens a small dropdown menu. Closes on outside click, Escape, or picking an item.
export function MenuButton({ label, children, align = "right" }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useDismiss(open, setOpen, ref);
  return (
    <div className="dash-menu" ref={ref}>
      <button type="button" className="dash-btn dash-btn--ghost" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        {label}<ChevronIcon open={open} />
      </button>
      {open && (
        <div className={"dash-menu-list dash-menu-list--" + align} role="menu" onClick={() => setOpen(false)}>
          {children}
        </div>
      )}
    </div>
  );
}

// Styled replacement for a native <select>, so the popup matches the other menus.
export function CyclePicker({ cycles, value, onChange }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useDismiss(open, setOpen, ref);
  return (
    <div className="dash-menu" ref={ref}>
      <button type="button" className="dash-btn dash-btn--ghost dash-cycle-btn" aria-haspopup="listbox" aria-expanded={open}
        aria-label={"Recruitment cycle: " + (value || "none")} onClick={() => setOpen(!open)}>
        <span className="dash-cycle-label">Cycle</span>
        <span className="dash-cycle-value">{value || "—"}</span>
        <ChevronIcon open={open} />
      </button>
      {open && (
        <ul className="dash-menu-list dash-menu-list--right" role="listbox" aria-label="Recruitment cycle">
          {cycles.map((cycle) => (
            <li key={cycle} role="option" aria-selected={cycle === value}>
              <button type="button" className={"dash-menu-item dash-option" + (cycle === value ? " dash-option--selected" : "")}
                onClick={() => { setOpen(false); if (cycle !== value) onChange(cycle); }}>
                <span>{cycle}</span>{cycle === value && <CheckIcon />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function MenuItem({ onClick, disabled, children }) {
  return <button type="button" role="menuitem" className="dash-menu-item" onClick={onClick} disabled={disabled}>{children}</button>;
}

function StepCard({ step, title, description, children }) {
  return (
    <article className="dash-step">
      <div className="dash-step-head">
        <span className="dash-step-num" aria-hidden="true">{step}</span>
        <h3>{title}</h3>
      </div>
      <p>{description}</p>
      <div className="dash-step-actions">{children}</div>
    </article>
  );
}

export default function DashboardHeader({
  adminInfo, userName, cycles, selectedCycle, onCycleChange, onRefresh,
  onExportCaseGroups, exporting, onExportAll, exportingAll,
  onBuildGroups, onViewGroups, onFinalize,
}) {
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const isSuper = adminInfo?.role === "super_admin";
  const canManageAdmins = isSuper || adminInfo?.permissions?.canManageAdmins;
  const go = (path) => () => { window.location.href = path; };

  return (
    <header className="dash-header">
      <div className="dash-topbar">
        <div>
          <h1 className="dash-title">Associate Portal</h1>
          <p className="dash-welcome">Welcome, {userName} <span className="dash-role">{adminInfo?.role === "super_admin" ? "Super admin" : "Admin"}</span></p>
        </div>
        <div className="dash-toolbar">
          <CyclePicker cycles={cycles} value={selectedCycle} onChange={onCycleChange} />
          <button type="button" className="dash-btn dash-btn--ghost dash-btn--icon" onClick={onRefresh} aria-label="Refresh data" title="Refresh data">
            <RefreshIcon />
          </button>
          <MenuButton label="Export">
            <MenuItem onClick={onExportAll} disabled={exportingAll}>{exportingAll ? "Exporting..." : "All applicants (CSV)"}</MenuItem>
            <MenuItem onClick={onExportCaseGroups} disabled={exporting}>{exporting ? "Exporting..." : "Case groups (CSV)"}</MenuItem>
          </MenuButton>
          {(isSuper || canManageAdmins) && (
            <MenuButton label="Admin">
              {isSuper && <MenuItem onClick={go("/admin/settings")}>Portal settings</MenuItem>}
              {canManageAdmins && <MenuItem onClick={go("/admin")}>Manage admins</MenuItem>}
              {isSuper && <MenuItem onClick={go("/admin/backups")}>Backups</MenuItem>}
            </MenuButton>
          )}
        </div>
      </div>

      <section aria-label="Case Night" className="dash-flow">
        <h2 className="dash-section-label">Case Night</h2>
        <div className="dash-steps">
          {isSuper && (
            <StepCard step={1} title="Groups" description="Build case groups from applicants, or review the current groups.">
              <button type="button" className="dash-btn dash-btn--primary" onClick={onBuildGroups}>Build</button>
              <button type="button" className="dash-btn dash-btn--secondary" onClick={onViewGroups}>View</button>
            </StepCard>
          )}
          {isSuper && selectedCycle && (
            <StepCard step={2} title="Schedule" description="Set time slots for each group and publish them to applicants.">
              <button type="button" className="dash-btn dash-btn--primary" aria-expanded={scheduleOpen} onClick={() => setScheduleOpen(!scheduleOpen)}>
                {scheduleOpen ? "Close" : "Open"}
              </button>
            </StepCard>
          )}
          {selectedCycle && (
            <StepCard step={isSuper ? 3 : 1} title="Rooms" description="Create rooms, assign casers and place groups.">
              <RoomsLauncher key={selectedCycle} cycle={selectedCycle} canCreate={isSuper} label="Open" />
            </StepCard>
          )}
          {isSuper && (
            <StepCard step={4} title="Finalize" description="Preview the results, then lock in each applicant's decision.">
              <button type="button" className="dash-btn dash-btn--warn" onClick={onFinalize}>Review</button>
            </StepCard>
          )}
        </div>
        {isSuper && selectedCycle && scheduleOpen && (
          <div className="dash-panel">
            <ScheduleBoard key={selectedCycle} cycle={selectedCycle} open hideToggle />
          </div>
        )}
      </section>
    </header>
  );
}
