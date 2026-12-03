import React, { useState } from "react";
import { displayError, roomRequest } from "./roomApi";
import { ChevronIcon } from "../AssociateDashboard/DashboardHeader";

export default function RoomsLauncher({ cycle, canCreate, label = "Rooms" }) {
  const [open, setOpen] = useState(false);
  const [rounds, setRounds] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const query = "?cycle=" + encodeURIComponent(cycle);
  const show = async () => {
    setOpen(!open); setError("");
    if (open) return;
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
  return <div className="rooms-launcher">
    <button type="button" className="dash-btn dash-btn--primary" disabled={busy && !open} aria-expanded={open} onClick={show}>
      {label}<ChevronIcon open={open} />
    </button>
    {open && <div className="dash-menu-list dash-menu-list--left rooms-launcher-menu">
      {busy && !rounds && <p>Loading...</p>}
      {error && <p role="alert">{error}</p>}
      {rounds?.map(round => <a key={round._id} className="dash-menu-item" href={'/associate/rounds/' + round._id + '/rooms'}>{round.name} rooms</a>)}
      {rounds && !rounds.some(round => round.kind === "case-night") && (canCreate ?
        <button type="button" className="dash-btn dash-btn--primary" disabled={busy} onClick={create}>Start Case Night room setup</button> : <p>Case Night has not been set up.</p>)}
    </div>}
  </div>;
}
