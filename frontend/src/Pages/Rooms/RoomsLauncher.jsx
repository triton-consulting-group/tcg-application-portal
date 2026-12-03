import React, { useRef, useState } from "react";
import { displayError, roomRequest } from "./roomApi";
import { ChevronIcon, useMenu } from "../AssociateDashboard/menuParts";

export default function RoomsLauncher({ cycle, canCreate, label = "Rooms" }) {
  const [open, setOpen] = useState(false);
  const [rounds, setRounds] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const rootRef = useRef(null);
  const triggerRef = useRef(null);
  const listRef = useRef(null);
  useMenu(open, setOpen, rootRef, triggerRef, listRef);
  const query = "?cycle=" + encodeURIComponent(cycle);
  const show = async () => {
    setOpen(!open); setError("");
    if (open || busy) return; // closing, or a load is already running
    setBusy(true);
    try { setRounds(await roomRequest("get", "/" + query)); }
    catch (err) { setError(displayError(err)); }
    finally { setBusy(false); }
  };
  const create = async () => {
    setBusy(true); setError("");
    try {
      const round = await roomRequest("post", "/case-night" + query);
      window.location.assign("/associate/rounds/" + round._id + "/rooms");
    } catch (err) { setError(displayError(err)); }
    finally { setBusy(false); }
  };
  return <div className="rooms-launcher" ref={rootRef}>
    <button ref={triggerRef} type="button" className="dash-btn dash-btn--primary" aria-expanded={open} onClick={show}>
      {label}<ChevronIcon open={open} />
    </button>
    {open && <div ref={listRef} className="dash-menu-list dash-menu-list--left rooms-launcher-menu">
      {busy && <p role="status">Loading...</p>}
      {error && <p role="alert">{error}</p>}
      {rounds?.map(round => <a key={round._id} className="dash-menu-item" href={'/associate/rounds/' + round._id + '/rooms'}>{round.name} rooms</a>)}
      {rounds && !rounds.some(round => round.kind === "case-night") && (canCreate ?
        <button type="button" className="dash-btn dash-btn--primary" disabled={busy} onClick={create}>Start Case Night room setup</button> : <p>Case Night has not been set up.</p>)}
    </div>}
  </div>;
}
