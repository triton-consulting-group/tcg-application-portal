import React, { useState, useMemo, useEffect, useCallback, useRef } from "react";
import "./associatePage.css";
import { onAuthStateChanged } from "firebase/auth";
import { auth } from "./Home/firebaseConfig";
import dashboardApi from "./AssociateDashboard/api";
import TableView from "./AssociateDashboard/TableView";
import PhasesView from "./AssociateDashboard/PhasesView";
import ApplicationDetail from "./AssociateDashboard/ApplicationDetail";
import { replaceSummary, toApplicationSummary } from "./AssociateDashboard/summary";
import useApplicationDetail from "./AssociateDashboard/useApplicationDetail";
import { getErrorMessage } from "../utils/caseGroups";
import BuildCaseGroupsModal from "./ApplicationComponents/BuildCaseGroupsModal";
import ModalErrorBoundary from "./ApplicationComponents/ModalErrorBoundary";
import CaseGroupsModal from "./ApplicationComponents/CaseGroupsModal";

const AssociatePage = () => {
  const [applications, setApplications] = useState([]);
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
  const { selection, open: openDetail, close: closeDetail, replace: replaceDetail, updateComments } = useApplicationDetail(onDetailLoaded);
  const [searchTerm, setSearchTerm] = useState("");
  const [sortConfig, setSortConfig] = useState({
    key: null,
    direction: "ascending",
  });
  const [selectedImage, setSelectedImage] = useState(null);
  const [currentUser, setCurrentUser] = useState(null);
  const [adminInfo, setAdminInfo] = useState(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [applicationsPerPage] = useState(30);
  const [exporting, setExporting] = useState(false);
  const [showBuildCaseGroups, setShowBuildCaseGroups] = useState(false);
  const [showCaseGroups, setShowCaseGroups] = useState(false);
  const [caseNightConfig, setCaseNightConfig] = useState(null);

  const fetchApplications = useCallback(async () => {
    closeDetail(); // Refresh deliberately closes details rather than retaining a stale record.
    const epoch = session.current;
    const version = ++listVersion.current;
    setLoading(true);
    setError(null);
    try {
      const response = await dashboardApi.getApplications();
      if (epoch !== session.current || version !== listVersion.current) return;
      setApplications((response.data || []).map(toApplicationSummary));
    } catch (failure) {
      if (epoch !== session.current || version !== listVersion.current) return;
      setApplications([]);
      setError("Failed to fetch applications.");
    } finally {
      if (epoch === session.current && version === listVersion.current) setLoading(false);
    }
  }, [closeDetail]);

  const checkAdminStatus = useCallback(async (email, epoch) => {
    try {
      const response = await dashboardApi.checkAdmin(email);
      if (epoch !== session.current) return;
      if (!response.data.isAdmin) throw new Error("Access denied");
      setIsAdmin(true);
      setAdminInfo(response.data.admin);
      localStorage.setItem("adminEmail", email);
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
      setApplications([]); setAdminInfo(null); setError(null);
      setSelectedImage(null); setShowBuildCaseGroups(false); setShowCaseGroups(false);
      setCurrentUser(user); setIsAdmin(false); setLoading(!!user);
      if (user) checkAdminStatus(user.email, epoch);
    });
    return () => { epochRef.current++; closeDetail(); unsubscribe(); };
  }, [checkAdminStatus, closeDetail]);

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
      ["fullName", "major", "email"].some((key) =>
        app[key]?.toLowerCase().includes(lowerSearchTerm)
      )
    );
  }, [searchTerm, sortedApplications]);

  // Pagination logic
  const indexOfLastApplication = currentPage * applicationsPerPage;
  const indexOfFirstApplication = indexOfLastApplication - applicationsPerPage;
  const currentApplications = filteredApplications.slice(indexOfFirstApplication, indexOfLastApplication);
  const totalPages = Math.max(1, Math.ceil(filteredApplications.length / applicationsPerPage));

  // Reset to first page when search term changes
  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm]);

  const handlePageChange = (pageNumber) => {
    setCurrentPage(pageNumber);
  };

  const handleExportCaseGroups = async () => {
    setExporting(true);
    try {
      const response = await dashboardApi.exportCaseGroups();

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

  const updateStatus = async (applicationId, newStatus, notes = "") => {
    if (!(adminInfo?.role === "super_admin" || adminInfo?.permissions?.canChangeStatus)) {
      alert("❌ You don't have permission to change application status.");
      return false;
    }
    if (pendingStatuses.current.has(applicationId)) return false;
    pendingStatuses.current.add(applicationId);
    const epoch = session.current;
    try {
      const { data } = await dashboardApi.updateApplication(applicationId, { status: newStatus, notes });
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

  if (loading) return <p>Loading applications...</p>;
  if (error) return <p style={{ color: "red" }}>{error}</p>;
  if (!isAdmin) return <p style={{ color: "red" }}>Access denied. Admin privileges required.</p>;

  return (
    <div className="associate-page">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "20px" }}>
        <h1>Triton Consulting Group - Associate Portal</h1>
        <div style={{ textAlign: "right" }}>
          <p style={{ margin: "0", fontSize: "14px" }}>
            Welcome, {adminInfo?.name || currentUser?.displayName} ({adminInfo?.role || "Admin"})
          </p>
          <div style={{ display: "flex", gap: "8px", marginTop: "5px" }}>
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
              </>
            )}
            <button
              onClick={() => fetchApplications()}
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
            {adminInfo?.permissions?.canManageAdmins && (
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
          />
        ) : (
          <PhasesView
            applications={applications}
            setSelectedApplication={application => openDetail(application._id)}
            updateStatus={updateStatus}
            searchTerm={searchTerm}
            setSearchTerm={setSearchTerm}
            adminInfo={adminInfo}
          />
        )}
      </div>

      {selection && (selection.application ? (
        <ApplicationDetail
          key={selection.id}
          application={selection.application}
          onClose={closeDetail}
          updateStatus={updateStatus}
          onCommentsChange={handleCommentsChange}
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
            onClose={() => setShowBuildCaseGroups(false)}
            onBuilt={(created) => {
              setShowBuildCaseGroups(false);
              alert(`Built ${created} case group assignments. You can export them now.`);
            }}
          />
        </ModalErrorBoundary>
      )}

      {showCaseGroups && (
        <ModalErrorBoundary onClose={() => setShowCaseGroups(false)}>
          <CaseGroupsModal caseNightConfig={caseNightConfig} onClose={() => setShowCaseGroups(false)} />
        </ModalErrorBoundary>
      )}
    </div>
  );
};

// 🟢 **Image Modal Component**
const ImageModal = ({ imageUrl, onClose }) => (
  <div className="modal-overlay">
    <div className="modal-content">
      <button className="close-button" onClick={onClose}>
        ×
      </button>
      <img
        src={imageUrl}
        alt="Enlarged Profile"
        style={{ width: "100%", height: "auto" }}
      />
    </div>
  </div>
);

export default AssociatePage;
