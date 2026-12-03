import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import axios from "axios";
import API_BASE_URL from "../../config/api";
import { getAdminAuthHeaders } from "../../config/adminAuth";
import { TRACKS, getErrorMessage, boardFromPlan, searchMatches } from "../../utils/caseGroups";
import CaseGroupBoard, { TrackTabs, busiestTrack } from "./CaseGroupBoard";
import { modalStyles as styles } from "./caseGroupModalStyles";

// Slot labels ("6:00 PM – 7:00 PM") from the plan
const labelsFromPlan = (plan) =>
  Object.fromEntries(
    TRACKS.flatMap((t) => Object.entries(plan.tracks[t]?.slots || {}).map(([slot, { label }]) => [slot, label]))
  );

// Preview of automatic case groups on the same board as the Case Groups window, read-only,
// with a button to build them (super admins only)
const BuildCaseGroupsModal = ({ cycle, onClose, onBuilt }) => {
  const [preview, setPreview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [building, setBuilding] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [track, setTrack] = useState(TRACKS[0]);
  const [query, setQuery] = useState("");
  const [groupByYear, setGroupByYear] = useState(true);
  const requestId = useRef(0);

  const loadPreview = useCallback(async () => {
    const id = ++requestId.current;
    setLoading(true);
    setError("");
    setPreview(null);
    try {
      const headers = await getAdminAuthHeaders();
      const response = await axios.post(`${API_BASE_URL}/api/case-groups/preview`, { groupByYear }, { headers, params: { cycle } });
      if (id !== requestId.current) return;
      setPreview(response.data);
      setTrack(busiestTrack(boardFromPlan(response.data.plan)));
    } catch (err) {
      if (id === requestId.current) setError(await getErrorMessage(err, "Failed to preview case groups."));
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, [groupByYear, cycle]);

  useEffect(() => {
    setNotice("");
    loadPreview();
    return () => { requestId.current += 1; };
  }, [loadPreview]);

  const build = async () => {
    setBuilding(true);
    setError("");
    try {
      const headers = await getAdminAuthHeaders();
      const response = await axios.post(
        `${API_BASE_URL}/api/case-groups/build`,
        { fingerprint: preview.fingerprint, groupByYear },
        { headers, params: { cycle } }
      );
      onBuilt(response.data.created);
    } catch (err) {
      if (err.response?.status === 409) {
        setNotice("Applicants changed since this preview. Here's the updated preview — check it and confirm again.");
        await loadPreview();
      } else {
        setError(await getErrorMessage(err, "Failed to build case groups."));
      }
    } finally {
      setBuilding(false);
    }
  };

  const { plan, existing } = preview || {};
  const board = useMemo(() => (plan ? boardFromPlan(plan) : null), [plan]);
  const slotLabels = useMemo(() => (plan ? labelsFromPlan(plan) : {}), [plan]);
  const matches = useMemo(() => (board ? searchMatches(board, query) : []), [board, query]);
  const matchIds = query.trim() ? new Set(matches.map((m) => m.id)) : null;
  const trackPlan = plan?.tracks[track];

  const empty = plan && plan.summary.eligible === 0;

  return (
    <div style={styles.overlay} className="bcg-overlay">
      <div className="bcg-modal" role="dialog" aria-label="Build Case Groups">
        <header className="bcg-head">
          <div>
            <h2 className="bcg-title">Build case groups</h2>
            <p className="bcg-sub">
              A preview of how applicants marked <strong>Case Night - Yes</strong> would be split into groups of 3–4 across the time slots.
              Nothing is saved until you confirm.
            </p>
          </div>
          <button type="button" className="bcg-close" aria-label="Close" onClick={onClose} disabled={building}>
            <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
          </button>
        </header>

        {!loading && plan && (
          <div className="bcg-stats">
            <div className="bcg-stat"><span className="bcg-stat-num">{plan.summary.eligible}</span><span className="bcg-stat-label">Ready for Case Night</span></div>
            <div className="bcg-stat bcg-stat--good" role="group" aria-label={plan.summary.placed + " placed"}><span className="bcg-stat-num">{plan.summary.placed}</span><span className="bcg-stat-label">Placed in a group</span></div>
            <div className={"bcg-stat" + (plan.summary.excluded > 0 ? " bcg-stat--warn" : "")}><span className="bcg-stat-num">{plan.summary.excluded}</span><span className="bcg-stat-label">Not placed</span></div>
            <div className="bcg-stat" role="group" aria-label={plan.summary.mixedYearGroups + (plan.summary.mixedYearGroups === 1 ? " group mixes" : " groups mix") + " years"}><span className="bcg-stat-num">{plan.summary.mixedYearGroups}</span><span className="bcg-stat-label">{plan.summary.mixedYearGroups === 1 ? "Group mixes" : "Groups mix"} years</span></div>
          </div>
        )}

        {!empty && (
          <div className="bcg-toolbar">
            {board && <TrackTabs board={board} track={track} onChange={setTrack} />}
            {board && (
              <label className="dash-search bcg-search">
                <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
                  <circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" strokeWidth="2" />
                  <path d="M20 20l-3.5-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                </svg>
                <input type="search" aria-label="Search by name" placeholder="Search by name…" value={query} onChange={(e) => setQuery(e.target.value)} />
              </label>
            )}
            {query.trim() && <span className="bcg-muted">{matches.length} {matches.length === 1 ? "match" : "matches"}</span>}
            {trackPlan && <span className="bcg-muted">{track}: {trackPlan.groupsOf4} groups of 4, {trackPlan.groupsOf3} groups of 3</span>}
            <label className="bcg-toggle">
              <input type="checkbox" checked={groupByYear} disabled={loading || building} onChange={(e) => setGroupByYear(e.target.checked)} />
              <span className="bcg-switch" aria-hidden="true" />
              Keep years together in each time slot
            </label>
          </div>
        )}

        {notice && <div className="bcg-banner bcg-banner--info">{notice}</div>}
        {error && <div className="bcg-banner bcg-banner--error">{error}</div>}
        {loading && <div className="bcg-loading"><span className="bcg-spinner" aria-hidden="true" />Loading preview…</div>}

        {!loading && plan && empty && (
          <div className="bcg-empty">
            <h3>No applicants are ready for Case Night yet</h3>
            <p>Groups are built from applicants whose status is <strong>Case Night - Yes</strong>. Move applicants to that column on the
              <strong> Application Phases</strong> tab, then come back here to build groups.</p>
          </div>
        )}

        {!loading && plan && !empty && (
          <>
            {existing.count > 0 && (
              <div className={"bcg-banner " + (existing.emailsSent > 0 ? "bcg-banner--error" : "bcg-banner--warn")}>
                This replaces the {existing.count} current assignments (they're backed up first).
                {existing.emailsSent > 0 && <strong> {existing.emailsSent} of them were already emailed.</strong>}
                {existing.handEditsSinceBuild > 0 && ` ${existing.handEditsSinceBuild} hand edits since the last build will be discarded.`}
              </div>
            )}
            <div className="bcg-board">
              <CaseGroupBoard board={board} track={track} slotLabels={slotLabels} matchIds={matchIds} trayTitle="Not placed" />
            </div>
          </>
        )}

        <footer className="bcg-foot">
          <span className="bcg-muted">{plan && !empty ? "Confirming saves these groups. You can still move people afterwards in Case Groups." : ""}</span>
          <div className="bcg-actions">
            <button onClick={onClose} className="dash-btn dash-btn--secondary" disabled={building}>Cancel</button>
            <button onClick={build} className="dash-btn dash-btn--primary" disabled={loading || building || !plan || plan.summary.placed === 0}>
              {building ? "Building…" : "Confirm and build"}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
};

export default BuildCaseGroupsModal;
