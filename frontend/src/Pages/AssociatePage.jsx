import React, { useState, useMemo, useEffect, useCallback, useRef } from "react";
import "./associatePage.css";
import { onAuthStateChanged } from "firebase/auth";
import { auth, getSignInErrorMessage } from "./Home/firebaseConfig";
import { startGoogleSignIn } from "./Home/googleSignIn";
import { replaceApplication } from "../utils/applications";
import dashboardApi from "./AssociateDashboard/api";
import { replaceSummary, toApplicationSummary } from "./AssociateDashboard/summary";
import useApplicationDetail from "./AssociateDashboard/useApplicationDetail";
import { getErrorMessage } from "../utils/caseGroups";
import BuildCaseGroupsModal from "./ApplicationComponents/BuildCaseGroupsModal";
import ModalErrorBoundary from "./ApplicationComponents/ModalErrorBoundary";
import ScheduleBoard from "./ApplicationComponents/ScheduleBoard";
import RoundFinalizationModal from "./ApplicationComponents/RoundFinalizationModal";
import RoomsLauncher from "./Rooms/RoomsLauncher";
import CaseGroupsModal from "./ApplicationComponents/CaseGroupsModal";
import ProgressBoard from "./ApplicationComponents/ProgressBoard";
import TableView from "./AssociateDashboard/TableView";
import PhasesView from "./AssociateDashboard/PhasesView";
import ApplicationDetail from "./AssociateDashboard/ApplicationDetail";
import ImageModal from "./AssociateDashboard/ImageModal";
import { ALL_STATUSES } from "./AssociateDashboard/constants";

const AssociatePage = () => {
  const [applications, setApplications] = useState([]);
  const [selectedCycle, setSelectedCycle] = useState("");
  const selectedCycleRef = useRef("");
  const [cycles, setCycles] = useState([]);
  const initialLink = useRef(new URLSearchParams(window.location.search));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [selectedTab, setSelectedTab] = useState(0);
  const session = useRef(0);
  const listVersion = useRef(0);
  const pendingStatuses = useRef(new Set());
  const onDetailLoaded = useCallback(application => {
    listVersion.current++; // Older list reads must not overwrite fresh detail/mutation data.
    setApplications(previous => replaceSummary(previous, application));
    setLoading(false);
  }, []);
  const { selection, open: openDetail, close: closeDetail, replace: replaceDetail, updateComments } = useApplicationDetail(onDetailLoaded, selectedCycleRef);
  const [searchTerm, setSearchTerm] = useState("");
  const [techFilter, setTechFilter] = useState("all");
  const [sortConfig, setSortConfig] = useState({
    key: null,
    direction: "ascending",
  });
  const [selectedImage, setSelectedImage] = useState(null);
  const [currentUser, setCurrentUser] = useState(null);
  const [adminInfo, setAdminInfo] = useState(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [signInError, setSignInError] = useState(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [applicationsPerPage] = useState(30);
  const [exporting, setExporting] = useState(false);
  const [exportingAll, setExportingAll] = useState(false);
  const [showBuildCaseGroups, setShowBuildCaseGroups] = useState(false);
  const [showCaseGroups, setShowCaseGroups] = useState(false);
  const [showFinalization, setShowFinalization] = useState(false);
  const [caseNightConfig, setCaseNightConfig] = useState(null);
  const [gradeVersion, setGradeVersion] = useState(0); // bumped on each saved grade so the board refreshes

  const fetchApplications = useCallback(async (requestedCycle) => {
    closeDetail(); // Refresh deliberately closes details rather than retaining a stale record.
    const epoch = session.current;
    const version = ++listVersion.current;
    setLoading(true);
    setError(null);
    try {
      let cycle = requestedCycle || selectedCycleRef.current;
      if (!cycle) {
        const { data } = await dashboardApi.getCycles();
        if (epoch !== session.current || version !== listVersion.current) return;
        setCycles(data.cycles);
        const linkedCycle = initialLink.current.get("cycle");
        cycle = data.cycles.includes(linkedCycle) ? linkedCycle : data.activeCycle;
      }
      const response = await dashboardApi.getApplications(cycle);
      if (epoch !== session.current || version !== listVersion.current) return;
      selectedCycleRef.current = cycle;
      setSelectedCycle(cycle);
      setApplications((response.data || []).map(toApplicationSummary));
      const linkedId = initialLink.current.get("application");
      if (linkedId) {
        initialLink.current.delete("application");
        openDetail(linkedId);
      }
    } catch (failure) {
      if (epoch !== session.current || version !== listVersion.current) return;
      setApplications([]);
      setError("Failed to fetch applications.");
    } finally {
      if (epoch === session.current && version === listVersion.current) setLoading(false);
    }
  }, [closeDetail, openDetail]);

  const checkAdminStatus = useCallback(async (email, epoch) => {
    try {
      const response = await dashboardApi.checkAdmin(email);
      if (epoch !== session.current) return;
      if (!response.data.isAdmin) throw new Error("Access denied");
      setIsAdmin(true);
      setAdminInfo(response.data.admin);
      // Clear the value older versions stored; nothing reads it
      localStorage.removeItem("adminEmail");
      await fetchApplications();
    } catch (failure) {
      if (epoch !== session.current) return;
      setIsAdmin(false);
      setError("Access denied. Admin privileges required.");
      setLoading(false);
    }
  }, [fetchApplications]);

  useEffect(() => {
    const epochRef = session;
    const unsubscribe = onAuthStateChanged(auth, user => {
      const epoch = ++epochRef.current;
      listVersion.current++;
      closeDetail();
      selectedCycleRef.current = "";
      setSelectedCycle(""); setCycles([]); setShowFinalization(false);
      setApplications([]); setAdminInfo(null); setError(null);
      setSelectedImage(null); setShowBuildCaseGroups(false); setShowCaseGroups(false);
      setCurrentUser(user); setIsAdmin(false); setLoading(!!user);
      if (user) checkAdminStatus(user.email, epoch);
    });
    return () => { epochRef.current++; closeDetail(); unsubscribe(); };
  }, [checkAdminStatus, closeDetail]);

  const handleAssociateSignIn = async () => {
    if (isSigningIn) return;
    setIsSigningIn(true);
    setSignInError(null);
    try {
      // The auth listener above checks permissions before showing the dashboard.
      await startGoogleSignIn("associate");
    } catch (error) {
      setSignInError(getSignInErrorMessage(error));
    } finally {
      setIsSigningIn(false);
    }
  };

  // Fetch case night configuration
  useEffect(() => {
    const fetchCaseNightConfig = async () => {
      try {
        const response = await dashboardApi.getCaseNightConfig();
        setCaseNightConfig(response.data);
      } catch (error) {
        console.error("Error fetching case night config:", error);
      }
    };
    fetchCaseNightConfig();
  }, []);

  const changeCycle = (cycle) => {
    session.current++;
    closeDetail();
    selectedCycleRef.current = cycle;
    setSelectedCycle(cycle);
    setSelectedImage(null);
    setShowBuildCaseGroups(false);
    setShowCaseGroups(false);
    setShowFinalization(false);
    setApplications([]);
    setCurrentPage(1);
    fetchApplications(cycle);
  };

  const requestSort = (key) => {
    let direction = "ascending";
    if (sortConfig.key === key && sortConfig.direction === "ascending") {
      direction = "descending";
    }
    setSortConfig({ key, direction });
  };

  const sortedApplications = useMemo(() => {
    let sortableItems = [...applications];
    if (sortConfig.key !== null) {
      sortableItems.sort((a, b) => {
        if (a[sortConfig.key] < b[sortConfig.key])
          return sortConfig.direction === "ascending" ? -1 : 1;
        if (a[sortConfig.key] > b[sortConfig.key])
          return sortConfig.direction === "ascending" ? 1 : -1;
        return 0;
      });
    }
    return sortableItems;
  }, [applications, sortConfig]);

  const filteredApplications = useMemo(() => {
    const lowerSearchTerm = searchTerm.toLowerCase();
    return sortedApplications.filter((app) =>
      (techFilter === "all" || app.candidateType === (techFilter === "tech" ? "Tech" : "Non-Tech")) &&
      ["fullName", "major", "email"].some((key) =>
        app[key]?.toLowerCase().includes(lowerSearchTerm)
      )
    );
  }, [searchTerm, sortedApplications, techFilter]);

  // Pagination logic
  const indexOfLastApplication = currentPage * applicationsPerPage;
  const indexOfFirstApplication = indexOfLastApplication - applicationsPerPage;
  const currentApplications = filteredApplications.slice(indexOfFirstApplication, indexOfLastApplication);
  const totalPages = Math.max(1, Math.ceil(filteredApplications.length / applicationsPerPage));

  // Reset to first page when search term changes
  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, techFilter]);

  const handlePageChange = (pageNumber) => {
    setCurrentPage(pageNumber);
  };

  const handleExportCaseGroups = async () => {
    setExporting(true);
    try {
      const response = await dashboardApi.exportCaseGroups(selectedCycle);

      // Create download link
      const url = window.URL.createObjectURL(new Blob([response.data]));
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', `case-group-assignments-${new Date().toISOString().split('T')[0]}.csv`);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);

      alert("Case group assignments exported successfully!");
    } catch (error) {
      console.error("Error exporting case groups:", error);
      alert(await getErrorMessage(error, "Failed to export case groups. Please try again."));
    } finally {
      setExporting(false);
    }
  };

  const handleExportAll = async () => {
    setExportingAll(true);
    try {
      const response = await dashboardApi.exportPhase(ALL_STATUSES.join(','), selectedCycle);

      // Create download link
      const url = window.URL.createObjectURL(new Blob([response.data]));
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', `applicants-all-${new Date().toISOString().split('T')[0]}.csv`);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);

      alert("All applicants exported successfully!");
    } catch (error) {
      console.error("Error exporting all applicants:", error);
      alert(await getErrorMessage(error, "Failed to export applicants. Please try again."));
    } finally {
      setExportingAll(false);
    }
  };

  const updateStatus = async (applicationId, newStatus, notes = "") => {
    if (!(adminInfo?.role === "super_admin" || adminInfo?.permissions?.canChangeStatus)) {
      alert("❌ You don't have permission to change application status.");
      return false;
    }
    if (pendingStatuses.current.has(applicationId)) return false;
    pendingStatuses.current.add(applicationId);
    const epoch = session.current;
    try {
      const { data } = await dashboardApi.updateApplication(applicationId, { status: newStatus, notes }, selectedCycle);
      if (epoch !== session.current) return false;
      listVersion.current++;
      setLoading(false);
      // Only status fields belong to this write. A concurrent comment must not be lost.
      setApplications(previous => previous.map(app => app._id === applicationId
        ? { ...app, status: data.status, updatedAt: data.updatedAt } : app));
      replaceDetail(data);
      return true;
    } catch (failure) {
      if (epoch === session.current) alert(failure.response?.data?.error
        ? `❌ Failed to update status: ${failure.response.data.error}`
        : "❌ Failed to update application status. Please try again.");
      return false;
    } finally { pendingStatuses.current.delete(applicationId); }
  };

  // Capture the signed-in session so a late comment callback cannot repopulate
  // state after account switching. The detail hook derives the badge count.
  const commentEpoch = session.current;
  const commentView = selection?.viewId;
  const handleCommentsChange = (applicationId, updater, commentCount) => {
    if (commentEpoch !== session.current) return;
    if (!updateComments(applicationId, updater, commentView)) return;
    listVersion.current++;
    setLoading(false);
    setApplications(previous => previous.map(app => app._id === applicationId ? { ...app, commentCount } : app));
  };

  // Keeps the list and the open modal in sync after an admin corrects a phone number
  const handlePhoneChange = (applicationId, phoneNumber) => {
    if (commentEpoch !== session.current) return;
    setApplications((prev) => replaceApplication(prev, { _id: applicationId, phoneNumber }));
    replaceDetail({ _id: applicationId, phoneNumber });
  };

  // Removes a deleted application from the list and closes its popup
  const handleApplicationDeleted = (applicationId) => {
    if (commentEpoch !== session.current) return;
    listVersion.current++;
    setApplications((prev) => prev.filter((app) => app._id !== applicationId));
    closeDetail();
  };

  // The progress board only has ids. Fetch the applicant fresh: this page's copy can be hours old,
  // and a stale status would show grade buttons for the wrong round.
  const openApplicantById = openDetail;

  if (loading) return <p>Loading applications...</p>;
  if (!isAdmin) {
    return (
      <main className="associate-access" aria-labelledby="associate-access-title">
        <section className="associate-access-card">
          <h1 id="associate-access-title">Associate Login</h1>
          <p>Sign in with an authorized account to access the Associate Portal.</p>
          {currentUser && <p>This account has not been granted associate access. Try an authorized account.</p>}
          {signInError && <p role="alert">{signInError}</p>}
          <button type="button" className="associate-access-sign-in" onClick={handleAssociateSignIn} disabled={isSigningIn}>
            {isSigningIn ? "Signing in..." : "Sign in with Google"}
          </button>
          <a className="associate-access-home" href="/">Return to home</a>
        </section>
      </main>
    );
  }
  if (error) return <p style={{ color: "red" }}>{error}</p>;

  return (
    <div className="associate-page">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", flexWrap: "wrap", gap: "16px", marginBottom: "20px" }}>
        <h1>Triton Consulting Group - Associate Portal</h1>
        <div style={{ textAlign: "right" }}>
          <p style={{ margin: "0", fontSize: "14px" }}>
            Welcome, {adminInfo?.name || currentUser?.displayName} ({adminInfo?.role || "Admin"})
          </p>
          <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "flex-end", alignItems: "stretch", gap: "8px", marginTop: "8px" }}>
            <RoomsLauncher key={selectedCycle} cycle={selectedCycle} canCreate={adminInfo?.role === "super_admin"} />
            <button
              onClick={handleExportCaseGroups}
              disabled={exporting}
              style={{
                backgroundColor: "#28a745",
                color: "white",
                border: "none",
                padding: "8px 16px",
                borderRadius: "4px",
                cursor: exporting ? "not-allowed" : "pointer",
                fontSize: "14px",
                opacity: exporting ? 0.6 : 1
              }}
            >
              {exporting ? "Exporting..." : "Export Case Groups"}
            </button>
            <button
              onClick={handleExportAll}
              disabled={exportingAll}
              style={{
                backgroundColor: "#28a745",
                color: "white",
                border: "none",
                padding: "8px 16px",
                borderRadius: "4px",
                cursor: exportingAll ? "not-allowed" : "pointer",
                fontSize: "14px",
                opacity: exportingAll ? 0.6 : 1
              }}
            >
              {exportingAll ? "Exporting..." : "Export All Applicants"}
            </button>
            {adminInfo?.role === "super_admin" && (
              <>
                <button
                  onClick={() => setShowBuildCaseGroups(true)}
                  style={{
                    backgroundColor: "#6f42c1",
                    color: "white",
                    border: "none",
                    padding: "8px 16px",
                    borderRadius: "4px",
                    cursor: "pointer",
                    fontSize: "14px"
                  }}
                >
                  Build Case Groups
                </button>
                <button
                  onClick={() => setShowCaseGroups(true)}
                  style={{
                    backgroundColor: "#17a2b8",
                    color: "white",
                    border: "none",
                    padding: "8px 16px",
                    borderRadius: "4px",
                    cursor: "pointer",
                    fontSize: "14px"
                  }}
                >
                  Case Groups
                </button>
                <button
                  onClick={() => (window.location.href = "/admin/backups")}
                  style={{
                    backgroundColor: "#343a40",
                    color: "white",
                    border: "none",
                    padding: "8px 16px",
                    borderRadius: "4px",
                    cursor: "pointer",
                    fontSize: "14px"
                  }}
                >
                  Backups
                </button>
              </>
            )}
            {adminInfo?.role === "super_admin" && (
              <button className="portal-btn portal-btn--finalize" onClick={() => setShowFinalization(true)}>Finalize round</button>
            )}
            <button
              onClick={() => fetchApplications(selectedCycle)}
              style={{
                backgroundColor: "#007bff",
                color: "white",
                border: "none",
                padding: "8px 16px",
                borderRadius: "4px",
                cursor: "pointer",
                fontSize: "14px"
              }}
            >
              Refresh Data
            </button>
            {adminInfo?.role === "super_admin" && <button onClick={() => window.location.href = "/admin/settings"} className="portal-btn" style={{ backgroundColor: "#3182ce" }}>Portal Settings</button>}
            {(adminInfo?.role === "super_admin" || adminInfo?.permissions?.canManageAdmins) && (
              <button
                onClick={() => window.location.href = "/admin"}
                style={{
                  backgroundColor: "#28a745",
                  color: "white",
                  border: "none",
                  padding: "8px 16px",
                  borderRadius: "4px",
                  cursor: "pointer",
                  fontSize: "14px"
                }}
              >
                Manage Admins
              </button>
            )}
          </div>
        </div>
      </div>

      <label>
        Recruitment cycle{" "}
        <select value={selectedCycle} onChange={(event) => changeCycle(event.target.value)}>
          {cycles.map((cycle) => <option key={cycle} value={cycle}>{cycle}</option>)}
        </select>
      </label>

      {adminInfo?.role === "super_admin" && selectedCycle && <ScheduleBoard key={selectedCycle} cycle={selectedCycle} />}

      <div className="tab-container">
        <div className="tabs">
          <button
            className={selectedTab === 0 ? "active" : ""}
            onClick={() => setSelectedTab(0)}
          >
            All Applications
          </button>
          <button
            className={selectedTab === 1 ? "active" : ""}
            onClick={() => setSelectedTab(1)}
          >
            Application Phases
          </button>
          <button
            className={selectedTab === 2 ? "active" : ""}
            onClick={() => setSelectedTab(2)}
          >
            Progress Board
          </button>
        </div>

        {selectedTab === 0 ? (
          <TableView
            applications={currentApplications}
            setSelectedApplication={application => openDetail(application._id)}
            requestSort={requestSort}
            sortConfig={sortConfig}
            updateStatus={updateStatus}
            setSearchTerm={setSearchTerm}
            setSelectedImage={image => { if (commentEpoch === session.current) setSelectedImage(image); }}
            currentPage={currentPage}
            totalPages={totalPages}
            totalApplications={filteredApplications.length}
            applicationsPerPage={applicationsPerPage}
            onPageChange={handlePageChange}
            adminInfo={adminInfo}
            techFilter={techFilter}
            setTechFilter={setTechFilter}
          />
        ) : selectedTab === 1 ? (
          <PhasesView
            cycle={selectedCycle}
            applications={applications}
            setSelectedApplication={application => openDetail(application._id)}
            updateStatus={updateStatus}
            searchTerm={searchTerm}
            setSearchTerm={setSearchTerm}
            techFilter={techFilter}
            setTechFilter={setTechFilter}
            adminInfo={adminInfo}
          />
        ) : (
          <ProgressBoard key={selectedCycle} cycle={selectedCycle} onOpenApplicant={openApplicantById} reloadSignal={gradeVersion} />
        )}
      </div>

      {selection && (selection.application ? (
        <ApplicationDetail
          key={selection.id}
          application={selection.application}
          onClose={closeDetail}
          cycle={selectedCycle}
          updateStatus={updateStatus}
          onCommentsChange={handleCommentsChange}
          onPhoneChange={handlePhoneChange}
          onDeleted={handleApplicationDeleted}
          onGraded={() => setGradeVersion((v) => v + 1)}
          caseNightConfig={caseNightConfig}
          adminInfo={adminInfo}
        />
      ) : (
        <div className="modal-overlay">
          <div className="modal-content" role="dialog" aria-modal="true" aria-label="Application details">
            <button className="close-button" aria-label="Close application" onClick={closeDetail}>×</button>
            {selection.loading ? <p role="status">Loading application…</p> : <>
              <p role="alert">{selection.error}</p>
              <button className="view-button" onClick={() => openDetail(selection.id)}>Retry</button>
            </>}
          </div>
        </div>
      ))}

      {selectedImage && (
        <ImageModal
          imageUrl={selectedImage}
          onClose={() => setSelectedImage(null)}
        />
      )}

      {showBuildCaseGroups && (
        <ModalErrorBoundary onClose={() => setShowBuildCaseGroups(false)}>
          <BuildCaseGroupsModal
            cycle={selectedCycle}
            onClose={() => setShowBuildCaseGroups(false)}
            onBuilt={(created) => {
              setShowBuildCaseGroups(false);
              alert(`Built ${created} case group assignments. You can export them now.`);
            }}
          />
        </ModalErrorBoundary>
      )}

      {showFinalization && (
        <ModalErrorBoundary onClose={() => setShowFinalization(false)}>
          <RoundFinalizationModal cycle={selectedCycle} onClose={() => setShowFinalization(false)} onFinalized={() => fetchApplications(selectedCycle)} />
        </ModalErrorBoundary>
      )}

      {showCaseGroups && (
        <ModalErrorBoundary onClose={() => setShowCaseGroups(false)}>
          <CaseGroupsModal cycle={selectedCycle} caseNightConfig={caseNightConfig} onClose={() => setShowCaseGroups(false)} />
        </ModalErrorBoundary>
      )}
    </div>
  );
};

export default AssociatePage;
