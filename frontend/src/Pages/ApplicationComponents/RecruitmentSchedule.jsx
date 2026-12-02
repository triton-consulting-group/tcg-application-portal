import React, { useEffect, useState } from "react";
import axios from "axios";
import API_BASE_URL from "../../config/api";

export default function RecruitmentSchedule({ user }) {
  const [result, setResult] = useState(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    if (!user?.email) return;
    setResult(null);
    async function load() {
      try {
        const token = await user.getIdToken();
        const { data } = await axios.get(
          API_BASE_URL + "/api/applications/email/" + encodeURIComponent(user.email) + "/schedule",
          { headers: { Authorization: "Bearer " + token } }
        );
        if (active) setResult({ email: user.email, schedules: data.schedules });
      } catch {
        if (active) setResult({ email: user.email, error: true });
      }
    }
    load();
    return () => { active = false; };
  }, [user, attempt]);
  if (!user?.email) return null;
  return (
    <section aria-label="Your recruitment schedule">
      <h2>Your recruitment schedule</h2>
      {result?.email !== user.email && <p role="status">Loading schedule…</p>}
      {result?.email === user.email && (result.error
        ? <p role="alert">Your schedule could not be loaded. <button onClick={() => setAttempt(value => value + 1)}>Retry</button></p>
        : result.schedules?.length ? result.schedules.map(item => (
          <div key={item.kind}>
            <h3>{item.kind === "case-night" ? "Case Night" : "Final interview"}</h3>
            <p>{item.when} · {item.room}{item.location && " · " + item.location}{item.group && " · Group " + item.group}</p>
          </div>
        )) : <p>You have no published schedule for this recruitment cycle.</p>)}
    </section>
  );
}
