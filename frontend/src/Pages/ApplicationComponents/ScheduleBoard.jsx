import React, { useCallback, useEffect, useState } from "react";
import axios from "axios";
import API_BASE_URL from "../../config/api";
import { getAdminAuthHeaders } from "../../config/adminAuth";

const API = API_BASE_URL + "/api/case-groups/round";

function RoundSchedule({ cycle, kind }) {
  const [data, setData] = useState(null);
  const [edits, setEdits] = useState({});
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const load = useCallback(async () => {
    const headers = await getAdminAuthHeaders();
    const response = await axios.get(API + "/schedule", { headers, params: { cycle, kind } });
    return response.data;
  }, [cycle, kind]);

  useEffect(() => {
    let active = true;
    setData(null);
    setError("");
    load().then(latest => { if (active) setData(latest); }).catch(() => {
      if (active) setError("The schedule could not be loaded.");
    });
    return () => { active = false; };
  }, [load, attempt]);

  const entries = (data?.applicants || []).filter(person => edits[person.id] !== undefined && edits[person.id] !== (person.slot || ""))
    .map(person => ({ id: person.id, slot: edits[person.id], previousSlot: person.slot }));
  async function save(publish) {
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const headers = await getAdminAuthHeaders();
      const options = { headers, params: { cycle, kind } };
      if (publish) {
        await axios.post(API + "/publish-schedule", {}, options);
      } else {
        await axios.put(API + "/interview-slots", { entries }, options);
      }
      setEdits({});
      setData(await load());
      setNotice(publish ? "Schedule published to applicants." : "Interview times saved. Assign a room to each group.");
    } catch (err) {
      setError(err.response?.data?.error || "Could not save the schedule.");
    } finally {
      setSaving(false);
    }
  }
  const draft = !data?.round || data.round.status === "draft";
  return (
    <>
      {error && <p role="alert" className="sched-alert">{error} <button className="dash-btn dash-btn--secondary dash-btn--sm" disabled={saving} onClick={() => { setEdits({}); setAttempt(val => val + 1); }}>Reload schedule</button></p>}
      {notice && <p role="status" className="sched-notice">{notice}</p>}
      {!data && !error && <p role="status" className="sched-muted">Loading schedule…</p>}
      {data && <>
        {data.round && <p className={"sched-status sched-status--" + data.round.status}>Round status: {data.round.status}</p>}
        {kind === "final-interview" && <>
          {!data.applicants.length && draft && <p className="sched-empty">No eligible applicants yet. Finalize Case Night to schedule applicants who passed.</p>}
          {data.applicants.length > 0 && <div className="sched-list">
            {data.applicants.map(person => (
              <label key={person.id} className="sched-row">
                <span className="sched-name">{person.name} · Interview time (Pacific)</span>
                <input type="datetime-local" disabled={!draft || saving} value={edits[person.id] ?? person.slot ?? ""}
                  onChange={event => setEdits({ ...edits, [person.id]: event.target.value })}/>
              </label>
            ))}
          </div>}
        </>}
        {kind === "case-night" && !data.round && <p className="sched-empty">Build Case Night groups before publishing the schedule.</p>}
        <div className="sched-actions">
          {data.round && <a className="dash-btn dash-btn--secondary" href={"/associate/rounds/" + data.round.id + "/rooms"}>Manage rooms and groups</a>}
          {kind === "final-interview" && draft && data.applicants.length > 0 && <button className="dash-btn dash-btn--secondary" disabled={!entries.length || entries.some(entry => !entry.slot) || saving} onClick={() => save(false)}>Save interview times</button>}
          {draft && data.round && <button className="dash-btn dash-btn--primary" disabled={saving || !!entries.length} onClick={() => save(true)}>Publish schedule to applicants</button>}
        </div>
      </>}
    </>
  );
}

// `open` and `hideToggle` let a parent control the panel (the dashboard's Schedule card does).
export default function ScheduleBoard({ cycle, open: openProp, hideToggle = false }) {
  const [openState, setOpen] = useState(false);
  const open = openProp ?? openState;
  const [kind, setKind] = useState("case-night");
  return <section aria-label="Round scheduling" className="schedule-board">
    {!hideToggle && <button className="dash-btn dash-btn--secondary" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Close scheduling" : "Schedule recruitment rounds"}</button>}
    {open && <>
      <div className="sched-head">
        <div>
          <h3 className="sched-title">Schedule</h3>
          <p className="sched-muted">Pick a round, check its status, then publish times to applicants.</p>
        </div>
        <label className="sched-kind"><span>Schedule for</span><select className="dash-select" value={kind} onChange={event => setKind(event.target.value)}>
          <option value="case-night">Case Night</option><option value="final-interview">Final interviews</option>
        </select></label>
      </div>
      <div className="sched-body"><RoundSchedule key={cycle + kind} cycle={cycle} kind={kind}/></div>
    </>}
  </section>;
}
