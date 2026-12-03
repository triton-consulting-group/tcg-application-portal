import React, { useCallback, useEffect, useState } from "react";
import axios from "axios";
import API_BASE_URL from "../../config/api";
import { getAdminAuthHeaders } from "../../config/adminAuth";

// Mirrors backend/services/gradeProgress.js: only these statuses are graded, one round each
const ROUND_BY_STATUS = { "Case Night - Yes": "case-night", "Final Interview - Yes": "final-interview" };
export const ROUND_LABELS = { "case-night": "Case Night", "final-interview": "Final Interview" };
export const roundForStatus = (status) => ROUND_BY_STATUS[status] || null;

export const POLL_MS = 20000;

// Only super admins resolve splits, so only they get the Split filter, total and badge.
// A regular admin's split count would only cover the few applicants they graded, which misleads.
const filtersFor = (canSeeAll) => [
  ["all", "All"],
  ["ungraded", "Ungraded"],
  ...(canSeeAll ? [["split", "Split"]] : []),
  ["mine", "Not graded by me"]
];

const matchesFilter = (applicant, filter) => {
  if (filter === "ungraded") return applicant.ungraded;
  if (filter === "split") return applicant.split === true;
  if (filter === "mine") return !applicant.myDecision;
  return true;
};

// Rows that need someone's attention come first: splits (super admins only), then applicants
// waiting on one more grade, then ones nobody has graded, then finished ones. The server's
// alphabetical order is kept within each group.
const attentionRank = (applicant, canSeeAll) => {
  if (canSeeAll && applicant.split) return 0;
  if (applicant.ungraded && applicant.gradeCount > 0) return 1;
  if (applicant.ungraded) return 2;
  return 3;
};

const ungradedLabel = (applicant, required) =>
  applicant.gradeCount === 0 ? "Not started" : `Needs ${required - applicant.gradeCount} more`;

const badge = (text, color) => (
  <span style={{ backgroundColor: color, color: "white", padding: "2px 8px", borderRadius: "4px", fontSize: "12px", marginRight: "6px" }}>
    {text}
  </span>
);

// Live grading progress for the two graded rounds. The server redacts the breakdown and split flag
// for applicants the viewer hasn't graded yet, so this component only renders what it's given.
const ProgressBoard = ({ cycle, onOpenApplicant, reloadSignal }) => {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [round, setRound] = useState("case-night");
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");

  const load = useCallback(async () => {
    try {
      const headers = await getAdminAuthHeaders();
      const response = await axios.get(`${API_BASE_URL}/api/grades/progress`, { headers, ...(cycle ? { params: { cycle } } : {}) });
      setData(response.data);
      setError(null);
    } catch (err) {
      setError(err.response?.data?.error || "Failed to load grading progress.");
    }
  }, [cycle]);

  // Load now, and again whenever a grade is saved elsewhere on the page
  useEffect(() => {
    load();
  }, [load, reloadSignal]);

  // Poll while the tab is visible; refresh as soon as it becomes visible again
  useEffect(() => {
    const isVisible = () => document.visibilityState !== "hidden";
    const interval = setInterval(() => {
      if (isVisible()) load();
    }, POLL_MS);
    const onVisibilityChange = () => {
      if (isVisible()) load();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [load]);

  if (!data) {
    return <p style={{ padding: "16px" }}>{error || "Loading grading progress..."}</p>;
  }

  const totals = data.rounds[round];
  const query = search.trim().toLowerCase();
  const rows = data.applicants
    .filter((a) => a.round === round && matchesFilter(a, filter))
    .filter((a) => !query || (a.fullName || "").toLowerCase().includes(query))
    .sort((a, b) => attentionRank(a, data.canSeeAll) - attentionRank(b, data.canSeeAll));

  return (
    <div style={{ padding: "16px 0" }}>
      <div className="tabs">
        {Object.entries(ROUND_LABELS).map(([key, label]) => (
          <button key={key} className={round === key ? "active" : ""} onClick={() => setRound(key)}>
            {label} ({data.rounds[key].total})
          </button>
        ))}
      </div>

      <div style={{ display: "flex", gap: "24px", flexWrap: "wrap", margin: "16px 0" }}>
        <span><strong>{totals.graded}/{totals.total}</strong> fully graded</span>
        <span style={{ color: "#c21807" }}><strong>{totals.ungraded}</strong> ungraded</span>
        {data.canSeeAll && <span style={{ color: "#b7791f" }}><strong>{totals.split}</strong> split</span>}
        <span style={{ color: "#666", fontSize: "13px" }}>
          Graded = at least {data.requiredGrades} grades. Updates every {POLL_MS / 1000}s.
          {" "}Last updated {new Date(data.generatedAt).toLocaleTimeString()}.
        </span>
      </div>
      {!data.canSeeAll && (
        <p style={{ color: "#666", fontSize: "13px", margin: "0 0 12px 0" }}>
          Other reviewers' grades appear only after you grade an applicant.
        </p>
      )}
      {error && <p style={{ color: "#c21807", margin: "0 0 12px 0" }}>{error} Showing the last loaded data.</p>}

      <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center", marginBottom: "12px" }}>
        <input
          type="search"
          aria-label="Search by name"
          placeholder="Search by name"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{ padding: "6px 10px", borderRadius: "4px", border: "1px solid #ccc", minWidth: "200px" }}
        />
        {filtersFor(data.canSeeAll).map(([key, label]) => (
          <button
            key={key}
            aria-pressed={filter === key}
            onClick={() => setFilter(key)}
            style={{
              padding: "6px 12px",
              borderRadius: "16px",
              border: "1px solid #20354a",
              backgroundColor: filter === key ? "#20354a" : "white",
              color: filter === key ? "white" : "#20354a",
              cursor: "pointer"
            }}
          >
            {label}
          </button>
        ))}
      </div>

      <table>
        <thead>
          <tr>
            <th>Name</th>
            <th>Track</th>
            <th>Grades</th>
            <th>Your Grade</th>
            <th>Breakdown</th>
            <th>Flags</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((a) => (
            <tr key={a.applicationId} className="clickable-row" onClick={() => onOpenApplicant(a.applicationId)}>
              <td>{a.fullName}</td>
              <td>{a.candidateType}</td>
              <td>{a.gradeCount}/{data.requiredGrades}</td>
              <td>{a.myDecision || "—"}</td>
              <td>
                {a.counts
                  ? `Pass ${a.counts.Pass} · Fail ${a.counts.Fail}`
                  : <span style={{ color: "#999" }}>Hidden until you grade</span>}
              </td>
              <td>
                {a.ungraded && badge(ungradedLabel(a, data.requiredGrades), "#c21807")}
                {data.canSeeAll && a.split && badge("Split", "#b7791f")}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length === 0 && <p style={{ padding: "16px", color: "#666" }}>No applicants match this filter.</p>}
    </div>
  );
};

export default ProgressBoard;
