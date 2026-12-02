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
    <h1>{group.name}</h1>
    <p>{group.time} · {group.room?.location || "Room unassigned"}</p>
    {group.room?.notes && <p>Room notes: {group.room.notes}</p>}
    <p>Casers: {group.room?.casers?.join(", ") || "None assigned"}</p>
    <h2>Members</h2>
    {/* graded is omitted for admins who may not see grades (not a super admin or this room's caser) */}
    {group.graded === undefined ? <p>Grades are visible to super admins and this room's casers.</p> : <p>{group.graded} of {group.members.length} graded</p>}
    <ul className="room-members">{group.members.map(member => <li key={member.applicationId || member.name}>
      {member.applicationId ? <a href={'/associate?cycle=' + encodeURIComponent(group.cycle) + '&application=' + encodeURIComponent(member.applicationId)}>{member.name}</a> : member.name}
      <span>{[member.year, member.track].filter(Boolean).join(" · ")}</span>{group.graded !== undefined && <strong>{member.grade || "Not graded"}</strong>}
    </li>)}</ul>
    <h2>Group notes</h2>
    {group.canEdit ? <form onSubmit={save}><label>Notes<textarea maxLength={2000} value={notes} onChange={e => setNotes(e.target.value)} /></label>
      <button disabled={saving}>Save notes</button><span role="status">{message}</span></form> : <p>{group.notes || "No notes yet."}</p>}
  </>;
}
