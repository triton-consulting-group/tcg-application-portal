import React from "react";
import { useParams } from "react-router-dom";
import { roomRequest, useBoardData } from "./roomApi";
import "./rooms.css";

import GroupDetails from "./GroupDetails";

export default function GroupPage() {
  const { roundId, groupId } = useParams();
  const path = "/" + roundId + "/groups/" + groupId;
  const { data, error } = useBoardData(path);
  return <main className="room-board room-board--narrow"><a className="room-back" href={'/associate/rounds/' + roundId + '/rooms'}>← Rooms</a>
    {error ? <p role="alert">{error}</p> : data ? <GroupDetails key={data.id} group={data} saveNotes={notes => roomRequest("patch", path, { notes })} /> : <p>Loading group…</p>}
  </main>;
}
