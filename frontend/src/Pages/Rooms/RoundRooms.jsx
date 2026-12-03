import React, { useState } from "react";
import { displayError, roomRequest } from "./roomApi";

const groupUrl = (roundId, id) => "/associate/rounds/" + roundId + "/groups/" + id;

function RoomForm({ room, slots, onSave, busy, onCancel }) {
  const [location, setLocation] = useState(room?.location || "");
  const [timeSlot, setSlot] = useState(room?.timeSlot || Object.keys(slots)[0] || "");
  const [capacity, setCapacity] = useState(room?.capacity || 1);
  const [notes, setNotes] = useState(room?.notes || "");
  return <form className="room-form room-panel" onSubmit={event => {
    event.preventDefault();
    onSave({ location, timeSlot, capacity: Number(capacity), notes });
  }}>
    <h3 className="room-panel-title">{room ? "Edit room" : "New room"}</h3>
    <div className="room-form-grid">
      <label className="room-field">Location<input autoFocus required maxLength={200} placeholder="e.g. Geisel 2nd floor, Room 201" value={location} onChange={e => setLocation(e.target.value)} /></label>
      <label className="room-field">Time slot<select required value={timeSlot} onChange={e => setSlot(e.target.value)}>{Object.entries(slots).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
      <label className="room-field">Group capacity<input required type="number" min="1" step="1" value={capacity} onChange={e => setCapacity(e.target.value)} /></label>
      <label className="room-field room-field--full">Room notes<textarea rows={3} placeholder="Optional: directions, equipment, access codes" value={notes} maxLength={2000} onChange={e => setNotes(e.target.value)} /></label>
    </div>
    <div className="room-form-actions">
      <button type="button" className="room-btn room-btn--secondary" onClick={onCancel}>Cancel</button>
      <button className="room-btn room-btn--primary" disabled={busy || !timeSlot}>Save room</button>
    </div>
  </form>;
}

function CaserPicker({ room, rooms, admins, onSave, busy }) {
  const [selected, setSelected] = useState(room.casers);
  const [search, setSearch] = useState("");
  return <form className="room-panel room-panel--inline" onSubmit={e => { e.preventDefault(); onSave(selected); }}>
    <label className="room-field">Find casers<input type="search" placeholder="Search by name or email" value={search} onChange={e => setSearch(e.target.value)} /></label>
    <div className="caser-list">{admins.filter(a => (a.name + " " + a.email).toLowerCase().includes(search.trim().toLowerCase())).map(admin => {
      const booked = rooms.filter(r => r._id !== room._id && r.timeSlot === room.timeSlot && r.casers.includes(admin.email));
      return <label key={admin.email} className="caser-option"><input type="checkbox" checked={selected.includes(admin.email)} onChange={e =>
        setSelected(prev => e.target.checked ? [...prev, admin.email] : prev.filter(email => email !== admin.email))} />
        <span className="caser-name">{admin.name}<small>{admin.email}</small></span>
        {booked.length > 0 && <span className="room-tag room-tag--warn">{"Also in " + booked.map(r => r.location).join(", ")}</span>}</label>;
    })}</div>
    <div className="room-form-actions"><button className="room-btn room-btn--primary" disabled={busy}>Save casers</button></div>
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
  const groupItem = group => <li key={group._id} className={"room-group" + (canEdit ? " room-group--draggable" : "")} draggable={canEdit && !busy} onDragStart={e => e.dataTransfer.setData("text/plain", group._id)}>
    {canEdit && <span className="room-grip" aria-hidden="true">⋮⋮</span>}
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
  const slotEntries = Object.entries(slots);
  return <>
    <header className="room-header">
      <div>
        <h1>{round.name} rooms</h1>
        <p className="room-meta"><span className="room-tag">{round.cycle}</span><span className={"room-tag room-tag--" + round.status}>{round.status}</span>
          <span>{rooms.length} {rooms.length === 1 ? "room" : "rooms"} · {groups.filter(g => g.roomId).length} of {groups.length} groups placed</span></p>
      </div>
      {canEdit && <div className="room-actions">
        <button className="room-btn room-btn--secondary" disabled={busy || !groups.some(g => !g.roomId)} onClick={previewPlacement}>Preview auto-placement</button>
        <button className="room-btn room-btn--primary" disabled={busy || !slotEntries.length} onClick={() => setForm("new")}>+ Create room</button>
      </div>}
    </header>
    {form === "new" && <RoomForm slots={slots} busy={busy} onCancel={() => setForm(null)} onSave={body => request("post", "/rooms", body)} />}
    {error && <p role="alert" className="room-alert">{error}</p>}
    {warning && <section role="alert" className="room-panel room-panel--warn"><h2 className="room-panel-title">Confirm scheduling change</h2><ul>{warning.messages.map(m => <li key={m.message}>{m.message}</li>)}</ul>
      <div className="room-form-actions"><button className="room-btn room-btn--secondary" onClick={() => setWarning(null)}>Cancel</button>
      <button className="room-btn room-btn--primary" disabled={busy} onClick={() => request(warning.method, warning.path, { ...warning.body, confirmWarnings: true }, warning.after)}>Save anyway</button></div></section>}
    {preview && <section aria-label="Auto-placement preview" className="room-panel"><h2 className="room-panel-title">Auto-placement preview</h2>
      <ul className="room-preview-list">{preview.placements.map(p => <li key={p.groupId}>{p.group} → {p.location} ({slots[p.timeSlot]})</li>)}</ul>
      <p className="room-muted">Still unplaced: {preview.remaining.join(", ") || "None"}</p>
      <div className="room-form-actions"><button className="room-btn room-btn--secondary" onClick={() => setPreview(null)}>Cancel</button>
      <button className="room-btn room-btn--primary" disabled={busy || !preview.placements.length} onClick={() => request("post", "/auto-placement", { fingerprint: preview.fingerprint })}>Confirm placement</button></div></section>}
    {!slotEntries.length && <div className="room-empty">No time slots have been scheduled for this round yet. Set them from the Schedule step on the dashboard.</div>}
    {slotEntries.map(([slot, label]) => {
      const slotRooms = rooms.filter(room => room.timeSlot === slot);
      const unplaced = groups.filter(g => g.timeSlot === slot && !g.roomId);
      return <section className="room-slot" key={slot}>
        <div className="room-slot-head"><h2>{label}</h2><span className="room-muted">{slotRooms.length} {slotRooms.length === 1 ? "room" : "rooms"}</span></div>
        <div className="room-grid">
          {slotRooms.map(room => {
            const placed = groups.filter(g => g.roomId === room._id);
            const path = "/rooms/" + room._id;
            const full = placed.length >= room.capacity;
            return <article key={room._id} className="room-card" {...dropTarget(room._id, slot)}>
              <div className="room-card-head"><h3>{room.location || room.name}</h3>
                <span className={"room-count" + (full ? " room-count--full" : "")}>{placed.length} / {room.capacity} groups</span></div>
              <div className="room-meter" aria-hidden="true"><span style={{ width: Math.min(100, room.capacity ? placed.length / room.capacity * 100 : 0) + "%" }} className={full ? "room-meter--full" : ""} /></div>
              {room.notes && <p className="room-notes">{room.notes}</p>}
              <p className="room-casers"><span className="room-label">Casers</span>{room.casers.length ? room.casers.join(", ") : <span className="room-muted">None assigned</span>}</p>
              {placed.length > 0 ? <ul className="room-group-list">{placed.map(groupItem)}</ul> : <p className="room-muted room-drop-hint">{canEdit ? "Drag groups here" : "No groups yet"}</p>}
              {canEdit && <div className="room-card-actions">
                <button className="room-btn room-btn--small" disabled={busy} onClick={() => setForm(form === room._id ? null : room._id)} aria-label={"Edit " + (room.location || room.name)}>Edit</button>
                <button className="room-btn room-btn--small" disabled={busy} onClick={() => setForm(form === "casers-" + room._id ? null : "casers-" + room._id)} aria-label={"Assign casers to " + (room.location || room.name)}>Assign casers</button>
                <button className="room-btn room-btn--small room-btn--danger" disabled={busy} onClick={() => { if (window.confirm("Delete " + room.location + " from this slot?")) request("delete", path); }} aria-label={"Delete " + (room.location || room.name)}>Delete</button></div>}
              {form === room._id && <RoomForm room={room} slots={slots} busy={busy} onCancel={() => setForm(null)} onSave={body => request("patch", path, body)} />}
              {form === "casers-" + room._id && <CaserPicker room={room} rooms={rooms} admins={admins} busy={busy} onSave={casers => request("put", path + "/casers", { casers })} />}
            </article>;
          })}
          <article className="room-card room-card--unplaced" {...dropTarget(null, slot)}>
            <div className="room-card-head"><h3>Unplaced groups</h3><span className="room-count">{unplaced.length}</span></div>
            {unplaced.length ? <ul className="room-group-list">{unplaced.map(groupItem)}</ul> : <p className="room-muted">Every group in this slot has a room.</p>}
          </article>
        </div>
      </section>;
    })}
  </>;
}
