import React, { useState } from "react";
import { displayError, roomRequest } from "./roomApi";

const groupUrl = (roundId, id) => "/associate/rounds/" + roundId + "/groups/" + id;

function RoomForm({ room, slots, onSave, busy, onCancel }) {
  const [location, setLocation] = useState(room?.location || "");
  const [timeSlot, setSlot] = useState(room?.timeSlot || Object.keys(slots)[0] || "");
  const [capacity, setCapacity] = useState(room?.capacity || 1);
  const [notes, setNotes] = useState(room?.notes || "");
  return <form className="room-form" onSubmit={event => {
    event.preventDefault();
    onSave({ location, timeSlot, capacity: Number(capacity), notes });
  }}>
    <label>Location<input autoFocus required maxLength={200} value={location} onChange={e => setLocation(e.target.value)} /></label>
    <label>Time slot<select required value={timeSlot} onChange={e => setSlot(e.target.value)}>{Object.entries(slots).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
    <label>Group capacity<input required type="number" min="1" step="1" value={capacity} onChange={e => setCapacity(e.target.value)} /></label>
    <label>Room notes<textarea value={notes} maxLength={2000} onChange={e => setNotes(e.target.value)} /></label>
    <div><button disabled={busy || !timeSlot}>Save room</button> <button type="button" onClick={onCancel}>Cancel</button></div>
  </form>;
}

function CaserPicker({ room, rooms, admins, onSave, busy }) {
  const [selected, setSelected] = useState(room.casers);
  const [search, setSearch] = useState("");
  return <form onSubmit={e => { e.preventDefault(); onSave(selected); }}>
    <label>Find casers<input type="search" value={search} onChange={e => setSearch(e.target.value)} /></label>
    <div className="caser-list">{room.casers.filter(email => !admins.some(admin => admin.email === email)).map(email =>
      <label key={email}><input type="checkbox" checked={selected.includes(email)} onChange={e =>
        setSelected(prev => e.target.checked ? [...prev, email] : prev.filter(item => item !== email))} />
        {email} (no longer an active admin)</label>)}
      {admins.filter(a => (a.name + " " + a.email).toLowerCase().includes(search.trim().toLowerCase())).map(admin => {
      const booked = rooms.filter(r => r._id !== room._id && r.timeSlot === room.timeSlot && r.casers.includes(admin.email));
      return <label key={admin.email}><input type="checkbox" checked={selected.includes(admin.email)} onChange={e =>
        setSelected(prev => e.target.checked ? [...prev, admin.email] : prev.filter(email => email !== admin.email))} />
        {admin.name} ({admin.email}){booked.length > 0 && " · Also in " + booked.map(r => r.location).join(", ")}</label>;
    })}</div>
    <button disabled={busy}>Save casers</button>
  </form>;
}

export default function RoundRooms({ data, reload }) {
  const { round, rooms, groups, slots, admins, canEdit } = data;
  const base = "/" + round._id;
  const [form, setForm] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [warning, setWarning] = useState(null);
  const [preview, setPreview] = useState(null);
  const request = async (method, path, body, after) => {
    setError(""); setWarning(null); setBusy(true);
    try {
      await roomRequest(method, base + path, body);
      setForm(null); setPreview(null);
      await reload();
      after?.();
    } catch (err) {
      const messages = err.response?.data?.warnings;
      if (messages?.length) setWarning({ messages, method, path, body, after });
      else setError(displayError(err));
    } finally { setBusy(false); }
  };
  const move = (group, roomId) => request("put", "/groups/" + group._id + "/room", { roomId });
  const dropTarget = (id, slot) => !canEdit || busy ? {} : {
    onDragOver: event => event.preventDefault(),
    onDrop: event => {
      event.preventDefault();
      const group = groups.find(g => g._id === event.dataTransfer.getData("text/plain"));
      if (!group) return;
      if (group.timeSlot !== slot) { setError("Choose a room in the group's time slot."); return; }
      if (group.roomId !== id) move(group, id);
    }
  };
  const groupItem = group => <li key={group._id} draggable={canEdit && !busy} onDragStart={e => e.dataTransfer.setData("text/plain", group._id)}>
    <a href={groupUrl(round._id, group._id)}>{group.groupId}</a>
    {canEdit && <select aria-label={"Room for " + group.groupId} value={group.roomId || ""} disabled={busy}
      onChange={e => move(group, e.target.value || null)}><option value="">Unplaced</option>
      {rooms.filter(r => r.timeSlot === group.timeSlot).map(r => <option value={r._id} key={r._id}>{r.location}</option>)}</select>}
  </li>;
  const previewPlacement = async () => {
    setBusy(true); setError(""); setPreview(null);
    try { setPreview(await roomRequest("get", base + "/auto-placement")); }
    catch (err) { setError(displayError(err)); }
    finally { setBusy(false); }
  };
  return <>
    <h1>{round.name} rooms</h1><p>{round.cycle} · {round.status}</p>
    {canEdit && <div className="room-actions"><button disabled={busy || !Object.keys(slots).length} onClick={() => setForm("new")}>Create room</button>
      <button disabled={busy || !groups.some(g => !g.roomId)} onClick={previewPlacement}>Preview auto-placement</button></div>}
    {form === "new" && <RoomForm slots={slots} busy={busy} onCancel={() => setForm(null)} onSave={body => request("post", "/rooms", body)} />}
    {error && <p role="alert">{error}</p>}
    {warning && <section role="alert"><h2>Confirm scheduling change</h2><ul>{warning.messages.map(m => <li key={m.message}>{m.message}</li>)}</ul>
      <button disabled={busy} onClick={() => request(warning.method, warning.path, { ...warning.body, confirmWarnings: true }, warning.after)}>Save anyway</button>
      <button onClick={() => setWarning(null)}>Cancel</button></section>}
    {preview && <section aria-label="Auto-placement preview"><h2>Auto-placement preview</h2>
      <ul>{preview.placements.map(p => <li key={p.groupId}>{p.group} → {p.location} ({slots[p.timeSlot]})</li>)}</ul>
      <p>Still unplaced: {preview.remaining.join(", ") || "None"}</p>
      <button disabled={busy || !preview.placements.length} onClick={() => request("post", "/auto-placement", { fingerprint: preview.fingerprint })}>Confirm placement</button>
      <button onClick={() => setPreview(null)}>Cancel</button></section>}
    {!Object.keys(slots).length && <p>No time slots have been scheduled for this round.</p>}
    {Object.entries(slots).map(([slot, label]) => <section className="room-slot" key={slot}><h2>{label}</h2>
      <div className="room-grid">
        {rooms.filter(room => room.timeSlot === slot).map(room => {
          const placed = groups.filter(g => g.roomId === room._id);
          const path = "/rooms/" + room._id;
          return <article key={room._id} {...dropTarget(room._id, slot)}><h3>{room.location || room.name}</h3><p>{placed.length} / {room.capacity} groups</p>
            {room.notes && <p>{room.notes}</p>}<p>Casers: {room.casers.join(", ") || "None assigned"}</p>
            <ul>{placed.map(groupItem)}</ul>
            {canEdit && <div className="room-actions"><button disabled={busy} onClick={() => setForm(room._id)}>Edit room</button>
              <button disabled={busy} onClick={() => setForm("casers-" + room._id)}>Assign casers</button>
              <button disabled={busy} onClick={() => { if (window.confirm("Delete " + room.location + " from this slot?")) request("delete", path); }}>Delete</button></div>}
            {form === room._id && <RoomForm room={room} slots={slots} busy={busy} onCancel={() => setForm(null)} onSave={body => request("patch", path, body)} />}
            {form === "casers-" + room._id && <CaserPicker room={room} rooms={rooms} admins={admins} busy={busy} onSave={casers => request("put", path + "/casers", { casers })} />}
          </article>;
        })}
        <article {...dropTarget(null, slot)}><h3>Unplaced groups</h3><ul>{groups.filter(g => g.timeSlot === slot && !g.roomId).map(groupItem)}</ul></article>
      </div></section>)}
  </>;
}
