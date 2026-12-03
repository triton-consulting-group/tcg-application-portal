import React, { useState } from "react";
import axios from "axios";
import API_BASE_URL from "../../config/api";
import { getAdminAuthHeaders } from "../../config/adminAuth";
import { getErrorMessage } from "../../utils/caseGroups";

const EXPORTS = [
  { name: "rooms", label: "Export rooms" },
  { name: "groups", label: "Export groups" },
  { name: "schedule", label: "Export schedule" },
  { name: "results", label: "Export results" }
];

// CSV downloads for one round (G-16). Results are super-admin only; the server enforces it.
export default function RoundExports({ round }) {
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState("");
  const download = async (name) => {
    setBusy(name); setError("");
    try {
      const headers = await getAdminAuthHeaders();
      const response = await axios.get(API_BASE_URL + "/api/rounds/" + round._id + "/exports/" + name, { responseType: "blob", headers });

      // Create download link
      const url = window.URL.createObjectURL(new Blob([response.data]));
      const link = document.createElement("a");
      link.href = url;
      link.setAttribute("download", name + "-" + round.cycle + "-" + round.kind + ".csv");
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
    } catch (err) {
      setError(name === "results" && err.response?.status === 403
        ? "Only super admins can export results."
        : await getErrorMessage(err, "Unable to export. Please try again."));
    } finally { setBusy(null); }
  };
  return <section aria-label="Export this round" className="room-exports">
    <div><h2>Export</h2><p className="room-muted">Download this round as CSV files.</p></div>
    <div className="room-actions">{EXPORTS.map(({ name, label }) =>
      <button key={name} className="room-btn room-btn--secondary" disabled={busy !== null} onClick={() => download(name)}>{busy === name ? "Exporting..." : label}</button>)}
    </div>
    {error && <p role="alert" className="room-alert">{error}</p>}
  </section>;
}
