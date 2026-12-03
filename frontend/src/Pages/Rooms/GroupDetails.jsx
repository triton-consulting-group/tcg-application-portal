import React, { useState } from "react";
import { displayError } from "./roomApi";

export default function GroupDetails({ group, saveNotes }) {
  const [notes, setNotes] = useState(group.notes);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const save = async event => {
    event.preventDefault();
    setSaving(true);
    setMessage("");
    try { const saved = await saveNotes(notes); setNotes(saved.notes); setMessage("Notes saved."); }
    catch (err) { setMessage(displayError(err)); }
    finally { setSaving(false); }
  };
  return <>
    <header className="room-header">
      <div>
        <h1>{group.name}</h1>
        <p className="room-meta"><span>{group.time} · {group.room?.location || "Room unassigned"}</span></p>
      </div>
    </header>
    <div className="group-layout">
      <section className="room-panel group-info" aria-label="Room">
        <h2 className="room-panel-title">Room</h2>
        {group.room?.notes && <p className="room-notes">Room notes: {group.room.notes}</p>}
        <p className="room-casers"><span className="room-label">Casers</span>{group.room?.casers?.join(", ") || "None assigned"}</p>
      </section>
      <section className="room-panel" aria-label="Members">
        <div className="room-card-head"><h2 className="room-panel-title">Members</h2>
          {/* graded is omitted for admins who may not see grades (not a super admin or this room's caser) */}
          {group.graded !== undefined && <span className="room-count">{group.graded} of {group.members.length} graded</span>}</div>
        {group.graded === undefined && <p className="room-muted">Grades are visible to super admins and this room's casers.</p>}
        <ul className="room-members">{group.members.map(member => <li key={member.applicationId || member.name}>
          <div className="member-main">{member.applicationId ? <a href={'/associate?cycle=' + encodeURIComponent(group.cycle) + '&application=' + encodeURIComponent(member.applicationId)}>{member.name}</a> : member.name}
            <span className="room-muted">{[member.year, member.track].filter(Boolean).join(" · ")}</span></div>
          {group.graded !== undefined && <strong className={"room-tag" + (member.grade ? " room-tag--graded" : "")}>{member.grade || "Not graded"}</strong>}
        </li>)}</ul>
      </section>
      <section className="room-panel" aria-label="Group notes">
        <h2 className="room-panel-title">Group notes</h2>
        {group.canEdit ? <form onSubmit={save}><label className="room-field">Notes<textarea rows={4} maxLength={2000} value={notes} onChange={e => setNotes(e.target.value)} /></label>
          <div className="room-form-actions"><span role="status" className="room-muted">{message}</span><button className="room-btn room-btn--primary" disabled={saving}>Save notes</button></div></form>
          : <p>{group.notes || "No notes yet."}</p>}
      </section>
    </div>
  </>;
}
