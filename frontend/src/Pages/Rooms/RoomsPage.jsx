import React from "react";
import { useParams } from "react-router-dom";
import { useBoardData } from "./roomApi";
import RoundRooms from "./RoundRooms";
import RoundExports from "./RoundExports";
import "./rooms.css";

export default function RoomsPage() {
  const { roundId } = useParams();
  const { data, error, load } = useBoardData("/" + roundId + "/rooms");
  return <main className="room-board"><a className="room-back" href="/associate">← Associate portal</a>
    {error && <p role="alert" className="room-alert">{error}</p>}
    {data ? <RoundRooms key={data.round._id} data={data} reload={load} /> : !error && <p className="room-muted">Loading rooms…</p>}
    {data && <RoundExports round={data.round} />}
  </main>;
}
