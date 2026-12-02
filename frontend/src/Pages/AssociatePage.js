import React, { useState, useMemo, useEffect, useCallback, useRef } from "react";
import axios from "axios";
import "./associatePage.css";
import { onAuthStateChanged, signInWithPopup } from "firebase/auth";
import { auth, provider, getSignInErrorMessage } from "./Home/firebaseConfig";
import API_BASE_URL from "../config/api";
import { getAdminAuthHeaders } from "../config/adminAuth";
import { formatPhone, replaceApplication } from "../utils/applications";
import { getErrorMessage } from "../utils/caseGroups";
import BuildCaseGroupsModal from "./ApplicationComponents/BuildCaseGroupsModal";
import ModalErrorBoundary from "./ApplicationComponents/ModalErrorBoundary";
import ScheduleBoard from "./ApplicationComponents/ScheduleBoard";
import RoundFinalizationModal from "./ApplicationComponents/RoundFinalizationModal";
import RoomsLauncher from "./Rooms/RoomsLauncher";
import CaseGroupsModal from "./ApplicationComponents/CaseGroupsModal";
import ProgressBoard, { ROUND_LABELS, roundForStatus } from "./ApplicationComponents/ProgressBoard";

// Feature flag: if true, show an inline status <select> in the "View Applicant" modal
// Set to false to revert to the original display (plain status badge/span).
const ENABLE_INLINE_STATUS_IN_MODAL = true;

// Every application status (keep in sync with backend/models/Application.js)
const ALL_STATUSES = ["Under Review", "Case Night - Yes", "Case Night - No", "Final Interview - Yes",
  "Final Interview - No", "Final Interview - Maybe", "Accepted", "Rejected"];

// Helper function to get signed URL for file access (admin-only view)
const getFileUrl = async (filePath) => {
  if (!filePath) return "";

  try {
    const headers = await getAdminAuthHeaders();
    const response = await axios.get(`${API_BASE_URL}/api/applications/file-url/${encodeURIComponent(filePath)}`, { headers });
    return response.data.url;
  } catch (error) {
    console.error("Error getting file URL:", error);
    return filePath; // Fallback to original path
  }
};

const AssociatePage = () => {
  const [applications, setApplications] = useState([]);
  const [selectedCycle, setSelectedCycle] = useState("");
  const [cycles, setCycles] = useState([]);
  const loadSequence = useRef(0);
  const initialLink = useRef(new URLSearchParams(window.location.search));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [selectedTab, setSelectedTab] = useState(0);
  const [selectedApplication, setSelectedApplication] = useState(null);
  const [searchTerm, setSearchTerm] = useState("");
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

  const checkAdminStatus = useCallback(async (email) => {
    try {
      const headers = await getAdminAuthHeaders();
      const response = await axios.post(`${API_BASE_URL}/api/admin/check`, { email }, { headers });
      if (response.data.isAdmin) {
        setIsAdmin(true);
        setAdminInfo(response.data.admin);
        localStorage.setItem("adminEmail", email);
        fetchApplications();
      } else {
        setIsAdmin(false);
        setError("Access denied. Admin privileges required.");
        setLoading(false);
      }
    } catch (error) {
      console.error("Error checking admin status:", error);
      setIsAdmin(false);
      setError("Access denied. Admin privileges required.");
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // Check authentication state
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setCurrentUser(user);
      setError(null);
      setIsAdmin(false);
      if (user) {
        setLoading(true);
        checkAdminStatus(user.email);
      } else {
        setIsAdmin(false);
        setLoading(false);
      }
    });

    return () => unsubscribe();
  }, [checkAdminStatus]);

  const handleAssociateSignIn = async () => {
    if (isSigningIn) return;
    setIsSigningIn(true);
    setSignInError(null);
    try {
      // The auth listener above checks permissions before showing the dashboard.
      await signInWithPopup(auth, provider);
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
        const response = await axios.get(`${API_BASE_URL}/api/applications/case-night-config`);
        setCaseNightConfig(response.data);
      } catch (error) {
        console.error("Error fetching case night config:", error);
      }
    };
    fetchCaseNightConfig();
  }, []);

  const fetchApplications = async (cycle) => {
    const sequence = ++loadSequence.current;
    setLoading(true);
    setError(null);
    try {
      const headers = await getAdminAuthHeaders();
      if (!cycle) {
        const { data } = await axios.get(`${API_BASE_URL}/api/applications/cycles`, { headers });
        if (sequence !== loadSequence.current) return;
        setCycles(data.cycles);
        const linkedCycle = initialLink.current.get("cycle");
        cycle = data.cycles.includes(linkedCycle) ? linkedCycle : data.activeCycle;
      }
      const response = await axios.get(`${API_BASE_URL}/api/applications/all`, { headers, params: { cycle } });
      if (sequence !== loadSequence.current) return;
      setSelectedCycle(cycle);
      setApplications(response.data || []);
      const requestedId = initialLink.current.get("application");
      if (requestedId) {
        const linkedApplication = response.data.find(app => app._id === requestedId);
        if (linkedApplication) setSelectedApplication(linkedApplication);
        initialLink.current.delete("application");
      }
    } catch (error) {
      if (sequence === loadSequence.current) setError("Failed to fetch applications.");
    } finally {
      if (sequence === loadSequence.current) setLoading(false);
    }
  };

  const changeCycle = (cycle) => {
    setSelectedApplication(null);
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
      const headers = await getAdminAuthHeaders();
      const response = await axios.get(`${API_BASE_URL}/api/case-groups/export`, {
        responseType: 'blob',
        params: { cycle: selectedCycle },
        headers
      });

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
      const headers = await getAdminAuthHeaders();
      const response = await axios.get(`${API_BASE_URL}/api/applications/export-by-status`, {
        params: { statuses: ALL_STATUSES.join(',') },
        responseType: 'blob',
        headers
      });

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

  const updateStatus = (applicationId, newStatus, notes = "") => {
    // Debug: Log admin permissions
    console.log("🔍 Admin info:", adminInfo);
    console.log("🔍 Admin role:", adminInfo?.role);
    console.log("🔍 Admin permissions:", adminInfo?.permissions);
    console.log("🔍 Can change status:", adminInfo?.permissions?.canChangeStatus);

    // Check if admin has permission to change status
    // Super admins always have permission, regular admins need explicit permission
    const hasPermission = adminInfo?.role === "super_admin" || adminInfo?.permissions?.canChangeStatus;

    if (!hasPermission) {
      alert("❌ You don't have permission to change application status.");
      return;
    }

    getAdminAuthHeaders()
      .then((authHeaders) =>
        axios
          .put(`${API_BASE_URL}/api/applications/${applicationId}`, {
            status: newStatus,
            notes: notes
          }, {
            headers: authHeaders,
            params: { cycle: selectedCycle }
          })
      )
      .then((response) => {
        // The PUT returns the updated application; merge just that one instead of
        // re-downloading every application (~3 MB at 700 applicants) on each change
        setApplications((prev) => replaceApplication(prev, response.data));
        console.log(`✅ Successfully updated application ${applicationId} status to ${newStatus}`);
      })
      .catch((error) => {
        console.error("❌ Error updating status:", error);
        if (error.response?.data?.error) {
          alert(`❌ Failed to update status: ${error.response.data.error}`);
        } else {
          alert("❌ Failed to update application status. Please try again.");
        }
      });
  };

  // Keeps the list (kanban badges) and the open modal's application in sync when comments
  // are added or deleted. `updater` maps the previous comments array to the next one.
  const handleCommentsChange = (applicationId, updater) => {
    const withComments = (app) => ({ ...app, comments: updater(app.comments || []) });
    setApplications((prev) => prev.map((app) => (app._id === applicationId ? withComments(app) : app)));
    setSelectedApplication((prev) => (prev && prev._id === applicationId ? withComments(prev) : prev));
  };

  // Keeps the list and the open modal in sync after an admin corrects a phone number
  const handlePhoneChange = (applicationId, phoneNumber) => {
    setApplications((prev) => replaceApplication(prev, { _id: applicationId, phoneNumber }));
    setSelectedApplication((prev) => (prev && prev._id === applicationId ? { ...prev, phoneNumber } : prev));
  };

  // Removes a deleted application from the list and closes its popup
  const handleApplicationDeleted = (applicationId) => {
    setApplications((prev) => prev.filter((app) => app._id !== applicationId));
    setSelectedApplication(null);
  };

  // The progress board only has ids. Fetch the applicant fresh: this page's copy can be hours old,
  // and a stale status would show grade buttons for the wrong round.
  const latestOpenRequest = useRef(null);
  const openApplicantById = async (applicationId) => {
    latestOpenRequest.current = applicationId;
    let application;
    try {
      const headers = await getAdminAuthHeaders();
      application = (await axios.get(`${API_BASE_URL}/api/applications/${applicationId}`, { headers })).data;
    } catch (error) {
      console.error("Error loading applicant:", error);
      // Fall back to this page's copy; the server still refuses a grade for the wrong round
      application = applications.find((app) => app._id === applicationId);
      if (!application) {
        if (latestOpenRequest.current === applicationId) {
          alert(error.response?.data?.error || "Failed to load this applicant. Please try again.");
        }
        return;
      }
    }
    // A slower earlier click must not replace the applicant clicked last
    if (latestOpenRequest.current === applicationId) setSelectedApplication(application);
  };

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
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "20px" }}>
        <h1>Triton Consulting Group - Associate Portal</h1>
        <div style={{ textAlign: "right" }}>
          <p style={{ margin: "0", fontSize: "14px" }}>
            Welcome, {adminInfo?.name || currentUser?.displayName} ({adminInfo?.role || "Admin"})
          </p>
          <div style={{ display: "flex", gap: "8px", marginTop: "5px" }}>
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
              <button onClick={() => setShowFinalization(true)}>Finalize round</button>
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
            {adminInfo?.role === "super_admin" && <button onClick={() => window.location.href = "/admin/settings"} style={{ padding: "12px 20px", background: "#3182ce", color: "white", border: "none", borderRadius: "5px", cursor: "pointer" }}>Portal Settings</button>}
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
            setSelectedApplication={setSelectedApplication}
            requestSort={requestSort}
            sortConfig={sortConfig}
            updateStatus={updateStatus}
            setSearchTerm={setSearchTerm}
            setSelectedImage={setSelectedImage}
            currentPage={currentPage}
            totalPages={totalPages}
            totalApplications={filteredApplications.length}
            applicationsPerPage={applicationsPerPage}
            onPageChange={handlePageChange}
            adminInfo={adminInfo}
          />
        ) : selectedTab === 1 ? (
          <PhasesView
            cycle={selectedCycle}
            applications={applications}
            setSelectedApplication={setSelectedApplication}
            setApplications={setApplications}
            searchTerm={searchTerm}
            setSearchTerm={setSearchTerm}
            adminInfo={adminInfo}
          />
        ) : (
          <ProgressBoard onOpenApplicant={openApplicantById} reloadSignal={gradeVersion} />
        )}
      </div>

      {selectedApplication && (
        <ApplicationDetail
          application={selectedApplication}
          cycle={selectedCycle}
          onClose={() => setSelectedApplication(null)}
          updateStatus={updateStatus}
          onCommentsChange={handleCommentsChange}
          onPhoneChange={handlePhoneChange}
          onDeleted={handleApplicationDeleted}
          onGraded={() => setGradeVersion((v) => v + 1)}
          caseNightConfig={caseNightConfig}
          adminInfo={adminInfo}
        />
      )}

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

// 🟢 **TableView Component**
const TableView = ({
  applications,
  setSelectedApplication,
  requestSort,
  sortConfig,
  updateStatus,
  setSearchTerm,
  setSelectedImage,
  currentPage,
  totalPages,
  totalApplications,
  applicationsPerPage,
  onPageChange,
  adminInfo,
}) => (
  <div className="all-applications">
    <div className="search-bar">
      <input
        type="text"
        placeholder="Search by name, major, or email..."
        onChange={(e) => setSearchTerm(e.target.value)}
        style={{
          backgroundColor: "white",
          color: "#333",
          border: "1px solid #ccc",
          borderRadius: "5px",
          padding: "12px",
          fontSize: "14px",
          outline: "none",
          width: "100%",
          maxWidth: "500px"
        }}
        onFocus={(e) => {
          e.target.style.borderColor = "#007bff";
        }}
        onBlur={(e) => {
          e.target.style.borderColor = "#ccc";
        }}
      />
    </div>
    <table>
      <thead>
        <tr>
          <th>Email</th>
          <th>Full Name</th>
          <th>Student Year</th>
          <th>Major</th>
          <th>Applied Before?</th>
          <th>Track</th>
          <th>Resume</th>
          <th>Transcript</th>
          <th>Profile Picture</th>
          <th>Reason for Applying</th>
          <th>Status</th>
          <th>Actions</th>
        </tr>
      </thead>
      <tbody>
        {applications.map((app) => (
          <tr
            key={app._id}
            className="clickable-row"
            onClick={() => setSelectedApplication(app)}
          >
            <td>{app.email}</td>
            <td>{app.fullName}<EmailSentBadge app={app} /></td>
            <td>{app.studentYear}</td>
            <td>{app.major}</td>
            <td>{app.appliedBefore}</td>
            <td>{app.candidateType}</td>
            <td>
              <button
                onClick={async (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const url = await getFileUrl(app.resume);
                  if (url) window.open(url, '_blank');
                }}
                style={{ background: 'none', border: 'none', color: '#007bff', cursor: 'pointer', textDecoration: 'underline' }}
              >
                View Resume
              </button>
            </td>
            <td>
              <button
                onClick={async (e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const url = await getFileUrl(app.transcript);
                  if (url) window.open(url, '_blank');
                }}
                style={{ background: 'none', border: 'none', color: '#007bff', cursor: 'pointer', textDecoration: 'underline' }}
              >
                View Transcript
              </button>
            </td>
            <td>
              <img
                src={app.image || "/default-profile.png"}
                alt="Profile"
                width="50"
                height="50"
                onClick={async (e) => {
                  e.stopPropagation();
                  if (app.image) {
                    const url = await getFileUrl(app.image);
                    if (url) setSelectedImage(url);
                  }
                }}
                style={{
                  cursor: app.image ? "pointer" : "default",
                  borderRadius: "4px",
                  objectFit: "cover"
                }}
              />
            </td>
            <td>
              {app.reason.length > 30
                ? `${app.reason.substring(0, 30)}...`
                : app.reason}
            </td>

            <td>
              <select
                value={app.status}
                onChange={(e) => updateStatus(app._id, e.target.value)}
                onClick={(e) => e.stopPropagation()}
                disabled={!(adminInfo?.role === "super_admin" || adminInfo?.permissions?.canChangeStatus)}
                style={{
                  opacity: (adminInfo?.role === "super_admin" || adminInfo?.permissions?.canChangeStatus) ? 1 : 0.6,
                  cursor: (adminInfo?.role === "super_admin" || adminInfo?.permissions?.canChangeStatus) ? "pointer" : "not-allowed"
                }}
              >
                <option value="Under Review">Under Review</option>
                <option value="Case Night - Yes">Case Night - Yes</option>
                <option value="Case Night - No">Case Night - No</option>
                <option value="Final Interview - Yes">Final Interview - Yes</option>
                <option value="Final Interview - No">Final Interview - No</option>
                <option value="Final Interview - Maybe">Final Interview - Maybe</option>
                <option value="Accepted">Accepted</option>
                <option value="Rejected">Rejected</option>
              </select>
            </td>

            <td>
              <button
                className="view-button"
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedApplication(app);
                }}
              >
                View Application
              </button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>

    {/* Pagination Component */}
    {totalApplications > 0 && (
      <div className="pagination-container">
        <div className="pagination-info">
          Showing {((currentPage - 1) * applicationsPerPage) + 1} to {Math.min(currentPage * applicationsPerPage, totalApplications)} of {totalApplications} applications
        </div>

        <div className="pagination-controls">
          <button
            onClick={() => onPageChange(1)}
            disabled={currentPage === 1}
            className="pagination-button"
            title="Go to first page"
          >
            First
          </button>

          <button
            onClick={() => onPageChange(currentPage - 1)}
            disabled={currentPage === 1}
            className="pagination-button"
          >
            Previous
          </button>

          {Array.from({ length: Math.min(5, totalPages) }, (_, i) => {
            let pageNumber;
            if (totalPages <= 5) {
              pageNumber = i + 1;
            } else if (currentPage <= 3) {
              pageNumber = i + 1;
            } else if (currentPage >= totalPages - 2) {
              pageNumber = totalPages - 4 + i;
            } else {
              pageNumber = currentPage - 2 + i;
            }

            return (
              <button
                key={pageNumber}
                onClick={() => onPageChange(pageNumber)}
                className={`pagination-button page-number ${currentPage === pageNumber ? 'active' : ''}`}
              >
                {pageNumber}
              </button>
            );
          })}

          <button
            onClick={() => onPageChange(currentPage + 1)}
            disabled={currentPage === totalPages}
            className="pagination-button"
          >
            Next
          </button>

          <button
            onClick={() => onPageChange(totalPages)}
            disabled={currentPage === totalPages}
            className="pagination-button"
            title="Go to last page"
          >
            Last
          </button>
        </div>
      </div>
    )}
  </div>
);

// Shows whether the applicant's confirmation email went out (hover for the time or the error)
const EmailSentBadge = ({ app }) => app.confirmationEmailSent
  ? <span title={`Sent ${new Date(app.confirmationEmailSentAt).toLocaleString()}`} style={{ color: "#2f855a", fontSize: "12px", marginLeft: "6px" }}>✓ Email sent</span>
  : <span title={app.confirmationEmailError || "Not sent yet"} style={{ color: "#a0aec0", fontSize: "12px", marginLeft: "6px" }}>✉ Not sent</span>;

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

// 🟢 **ApplicationDetail Component (Updated)**
const ApplicationDetail = ({ application, cycle, onClose, caseNightConfig, adminInfo, updateStatus, onCommentsChange, onPhoneChange, onDeleted, onGraded }) => {
  const [comments, setComments] = useState(application.comments || []);
  const canEditApplications = adminInfo?.role === "super_admin" || !!adminInfo?.permissions?.canEditApplications;
  const [deletingCommentIds, setDeletingCommentIds] = useState([]);
  const canDeleteComments = adminInfo?.role === "super_admin" || !!adminInfo?.permissions?.canDeleteComments;
  const [isDeleting, setIsDeleting] = useState(false);
  const canDeleteApplication = adminInfo?.role === "super_admin";

  // Runs one change on both copies of the comments: this modal's list and the parent's
  // application list (which the kanban badges read). `updater` maps old comments -> new comments.
  const applyCommentsUpdate = (updater) => {
    setComments(updater);
    onCommentsChange?.(application._id, updater);
  };
  // Local, optimistic status so the modal updates immediately when admin changes status.
  const [localStatus, setLocalStatus] = useState(application.status || "Under Review");

  useEffect(() => {
    setLocalStatus(application.status || "Under Review");
  }, [application.status]);

  // Blind grading: this modal only ever loads and shows the signed-in reviewer's own grade
  const gradeRound = roundForStatus(localStatus);
  const [myGrade, setMyGrade] = useState({ round: null, decision: null });
  const [savingGrade, setSavingGrade] = useState(false);
  const myDecision = myGrade.round === gradeRound ? myGrade.decision : null;

  useEffect(() => {
    if (!gradeRound) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const headers = await getAdminAuthHeaders();
        const response = await axios.get(`${API_BASE_URL}/api/grades/${application._id}/mine`, { headers });
        if (!cancelled) setMyGrade(response.data);
      } catch (error) {
        console.error("Error loading your grade:", error);
      }
    })();
    return () => { cancelled = true; };
  }, [application._id, gradeRound]);

  const handleGrade = async (decision) => {
    setSavingGrade(true);
    try {
      const headers = await getAdminAuthHeaders();
      // Sending the round shown here lets the server refuse if the applicant has moved rounds
      const response = await axios.put(`${API_BASE_URL}/api/grades/${application._id}`, { decision, round: gradeRound }, { headers });
      setMyGrade(response.data);
      onGraded?.();
    } catch (error) {
      console.error("Error saving grade:", error);
      alert(error.response?.data?.error || "Failed to save grade. Please try again.");
    } finally {
      setSavingGrade(false);
    }
  };

  const [newComment, setNewComment] = useState("");
  const [isSubmittingComment, setIsSubmittingComment] = useState(false);
  const [imageUrl, setImageUrl] = useState(null);

  // Load the image URL when component mounts
  useEffect(() => {
    const loadImageUrl = async () => {
      if (application.image) {
        try {
          const url = await getFileUrl(application.image);
          setImageUrl(url);
        } catch (error) {
          console.error("Error loading image URL:", error);
          setImageUrl(null);
        }
      }
    };
    loadImageUrl();
  }, [application.image]);

  const handleAddComment = async () => {
    if (!newComment.trim()) return;

    // Check if admin has permission to add comments
    if (!adminInfo?.permissions?.canAddComments) {
      alert("❌ You don't have permission to add comments.");
      return;
    }

    setIsSubmittingComment(true);

    try {
      const authHeaders = await getAdminAuthHeaders();
      const response = await axios.post(`${API_BASE_URL}/api/applications/${application._id}/comment?cycle=${encodeURIComponent(application.cycle)}`, {
        comment: newComment
      }, {
        headers: authHeaders
      });

      if (response.data) {
        applyCommentsUpdate(prev => [...prev, response.data.comment]);
        setNewComment("");
      }
    } catch (error) {
      console.error("Error adding comment:", error);
      alert("Failed to add comment. Please try again.");
    } finally {
      setIsSubmittingComment(false);
    }
  };

  const handleDeleteComment = async (commentId) => {
    if (!canDeleteComments) {
      alert("❌ You don't have permission to delete comments.");
      return;
    }
    if (!window.confirm("Delete this comment? This cannot be undone.")) return;

    setDeletingCommentIds(prev => [...prev, commentId]);
    try {
      const authHeaders = await getAdminAuthHeaders();
      await axios.delete(`${API_BASE_URL}/api/applications/${application._id}/comments/${commentId}?cycle=${encodeURIComponent(application.cycle)}`, {
        headers: authHeaders
      });
      applyCommentsUpdate(prev => prev.filter(c => c._id !== commentId));
    } catch (error) {
      console.error("Error deleting comment:", error);
      alert(error.response?.data?.error || "Failed to delete comment. Please try again.");
    } finally {
      setDeletingCommentIds(prev => prev.filter(id => id !== commentId));
    }
  };

  const handleEditPhone = async () => {
    const input = window.prompt("New phone number:", application.phoneNumber || "");
    if (input === null || input.trim() === "") return;

    try {
      const authHeaders = await getAdminAuthHeaders();
      const response = await axios.patch(`${API_BASE_URL}/api/applications/${application._id}/phone`, {
        phoneNumber: input
      }, {
        headers: authHeaders, params: { cycle }
      });
      onPhoneChange?.(application._id, response.data.phoneNumber);
    } catch (error) {
      console.error("Error updating phone number:", error);
      alert(error.response?.data?.error || "Failed to update phone number. Please try again.");
    }
  };

  const handleDeleteApplication = async () => {
    if (!window.confirm(`Delete ${application.fullName}'s application? This permanently removes their application, uploaded files, and case group spot. This cannot be undone.`)) return;

    setIsDeleting(true);
    try {
      const authHeaders = await getAdminAuthHeaders();
      await axios.delete(`${API_BASE_URL}/api/applications/${application._id}`, {
        headers: authHeaders
      });
      onDeleted?.(application._id);
    } catch (error) {
      console.error("Error deleting application:", error);
      alert(error.response?.data?.error || "Failed to delete application. Please try again.");
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="modal-overlay">
      <div className="modal-content" style={{ maxWidth: "800px", maxHeight: "90vh", overflowY: "auto" }}>
        <button className="close-button" onClick={onClose}>
          ×
        </button>
        <h2>{application.fullName}'s Application<EmailSentBadge app={application} /></h2>

        <div style={{ display: "flex", gap: "20px", marginBottom: "20px" }}>
          <div style={{ flex: 1 }}>
            <img
              src={imageUrl || "/default-profile.png"}
              alt="Profile"
              width="100"
              height="100"
              style={{ borderRadius: "8px" }}
            />
            <p>
              <strong>Email:</strong> {application.email}
            </p>
            <p>
              <strong>Phone:</strong>{" "}
              {application.phoneNumber ? (
                <a href={`tel:${application.phoneNumber}`}>{formatPhone(application.phoneNumber)}</a>
              ) : (
                formatPhone(application.phoneNumber)
              )}
              {canEditApplications && (
                <button type="button" onClick={handleEditPhone} style={{ marginLeft: "8px" }}>
                  Edit
                </button>
              )}
            </p>
            <p>
              <strong>Year:</strong> {application.studentYear}
            </p>
            <p>
              <strong>Major:</strong> {application.major}
            </p>
            <p>
              <strong>Track:</strong> {application.candidateType}
            </p>
            <p>
              <strong>Current Status:</strong>
              {ENABLE_INLINE_STATUS_IN_MODAL ? (
                <select
                  value={localStatus}
                  onChange={(e) => {
                    const newStatus = e.target.value;
                    setLocalStatus(newStatus);
                    // Call parent's updateStatus handler (already does permission check & API call)
                    if (typeof updateStatus === "function") {
                      updateStatus(application._id, newStatus);
                    }
                  }}
                  disabled={!(adminInfo?.role === "super_admin" || adminInfo?.permissions?.canChangeStatus)}
                  style={{
                    marginLeft: "8px",
                    padding: "4px 8px",
                    borderRadius: "4px",
                    fontSize: "12px",
                    cursor: (adminInfo?.role === "super_admin" || adminInfo?.permissions?.canChangeStatus) ? "pointer" : "not-allowed",
                    opacity: (adminInfo?.role === "super_admin" || adminInfo?.permissions?.canChangeStatus) ? 1 : 0.6
                  }}
                >
                  <option value="Under Review">Under Review</option>
                  <option value="Case Night - Yes">Case Night - Yes</option>
                  <option value="Case Night - No">Case Night - No</option>
                  <option value="Final Interview - Yes">Final Interview - Yes</option>
                  <option value="Final Interview - No">Final Interview - No</option>
                  <option value="Final Interview - Maybe">Final Interview - Maybe</option>
                  <option value="Accepted">Accepted</option>
                  <option value="Rejected">Rejected</option>
                </select>
              ) : (
                <span style={{
                  backgroundColor:
                    application.status === "Under Review" ? "#808080" :
                      (application.status.includes("Yes") || application.status === "Accepted") ? "#3bb143" :
                        (application.status.includes("No") || application.status === "Rejected") ? "#c21807" :
                          "#6c757d",
                  color: "white",
                  padding: "4px 8px",
                  borderRadius: "4px",
                  marginLeft: "8px",
                  fontSize: "12px"
                }}>
                  {application.status}
                </span>
              )}
            </p>

            {/* Your grade for the current round (Case Study or Final Interview) */}
            {gradeRound && (
              <div style={{ marginTop: "15px" }}>
                <p>
                  <strong>Your Grade ({ROUND_LABELS[gradeRound]}):</strong>
                </p>
                <div style={{ display: "flex", gap: "8px" }}>
                  {["Yes", "No", "Maybe"].map((decision) => (
                    <button
                      key={decision}
                      type="button"
                      aria-pressed={myDecision === decision}
                      disabled={savingGrade}
                      onClick={() => handleGrade(decision)}
                      style={{
                        padding: "6px 14px",
                        borderRadius: "4px",
                        border: "1px solid #20354a",
                        backgroundColor: myDecision === decision ? "#20354a" : "white",
                        color: myDecision === decision ? "white" : "#20354a",
                        cursor: savingGrade ? "not-allowed" : "pointer"
                      }}
                    >
                      {decision}
                    </button>
                  ))}
                </div>
                <p style={{ fontSize: "12px", color: "#666", margin: "6px 0 0 0" }}>
                  {myDecision
                    ? `You graded ${myDecision}. Pick another option to change it.`
                    : "Other reviewers' grades show on the Progress Board after you grade."}
                </p>
              </div>
            )}

            {/* Case Night Availability Section */}
            {application.caseNightPreferences && application.caseNightPreferences.length > 0 && (
              <div style={{ marginTop: "15px" }}>
                <p>
                  <strong>Case Night Availability:</strong>
                </p>
                <div style={{
                  backgroundColor: "#e3f2fd",
                  padding: "8px 12px",
                  borderRadius: "6px",
                  border: "1px solid #bbdefb"
                }}>
                  {application.caseNightPreferences.map((slot, index) => {
                    const slotName = caseNightConfig?.slots?.[slot] || `Slot ${slot}`;
                    return (
                      <span
                        key={slot}
                        style={{
                          backgroundColor: "#1976d2",
                          color: "white",
                          padding: "4px 8px",
                          borderRadius: "4px",
                          fontSize: "12px",
                          marginRight: "8px",
                          marginBottom: "4px",
                          display: "inline-block"
                        }}
                      >
                        {slotName}
                      </span>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <div style={{ flex: 1 }}>
            <p>
              <strong>Reason for Applying:</strong>
            </p>
            <div style={{
              backgroundColor: "#f8f9fa",
              padding: "12px",
              borderRadius: "6px",
              maxHeight: "150px",
              overflowY: "auto"
            }}>
              {application.reason}
            </div>

            {/* Zombie Apocalypse Question */}
            {application.zombieAnswer && (
              <div style={{ marginTop: "15px" }}>
                <p>
                  <strong>How are you surviving the zombie apocalypse?</strong>
                </p>
                <div style={{
                  backgroundColor: "#f8f9fa",
                  padding: "12px",
                  borderRadius: "6px",
                  maxHeight: "100px",
                  overflowY: "auto"
                }}>
                  {application.zombieAnswer}
                </div>
              </div>
            )}

            {/* Additional Info Question */}
            {application.additionalInfo && (
              <div style={{ marginTop: "15px" }}>
                <p>
                  <strong>Additional Information:</strong>
                </p>
                <div style={{
                  backgroundColor: "#f8f9fa",
                  padding: "12px",
                  borderRadius: "6px",
                  maxHeight: "100px",
                  overflowY: "auto"
                }}>
                  {application.additionalInfo}
                </div>
              </div>
            )}

            <div style={{ marginTop: "15px" }}>
              <button
                onClick={async (e) => {
                  e.preventDefault();
                  const url = await getFileUrl(application.resume);
                  if (url) window.open(url, '_blank');
                }}
                style={{
                  marginRight: "15px",
                  backgroundColor: "#007bff",
                  color: "white",
                  padding: "8px 12px",
                  borderRadius: "4px",
                  textDecoration: "none",
                  fontSize: "14px",
                  border: "none",
                  cursor: "pointer"
                }}
              >
                View Resume
              </button>
              <button
                onClick={async (e) => {
                  e.preventDefault();
                  const url = await getFileUrl(application.transcript);
                  if (url) window.open(url, '_blank');
                }}
                style={{
                  backgroundColor: "#28a745",
                  color: "white",
                  padding: "8px 12px",
                  borderRadius: "4px",
                  textDecoration: "none",
                  fontSize: "14px",
                  cursor: "pointer",
                  border: "none"
                }}
              >
                View Transcript
              </button>
            </div>
          </div>
        </div>

        {/* Status History Section */}
        {application.statusHistory && application.statusHistory.length > 0 && (
          <div style={{ marginTop: "20px" }}>
            <h3>Status History</h3>
            <div style={{
              backgroundColor: "#f8f9fa",
              padding: "12px",
              borderRadius: "6px",
              maxHeight: "200px",
              overflowY: "auto"
            }}>
              {application.statusHistory.slice().reverse().map((entry, index) => (
                <div
                  key={index}
                  style={{
                    padding: "8px",
                    margin: "4px 0",
                    backgroundColor: "white",
                    borderRadius: "4px",
                    border: "1px solid #dee2e6"
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span style={{
                      backgroundColor: "#007bff",
                      color: "white",
                      padding: "2px 6px",
                      borderRadius: "3px",
                      fontSize: "12px",
                      fontWeight: "bold"
                    }}>
                      {entry.status}
                    </span>
                    <span style={{ fontSize: "12px", color: "#6c757d" }}>
                      {new Date(entry.changedAt).toLocaleString()}
                    </span>
                  </div>
                  <div style={{ fontSize: "12px", color: "#495057", marginTop: "4px" }}>
                    <strong>Changed by:</strong> {entry.changedBy}
                  </div>
                  {entry.notes && (
                    <div style={{ fontSize: "12px", color: "#6c757d", marginTop: "4px", fontStyle: "italic" }}>
                      "{entry.notes}"
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Comments Section */}
        <div style={{ marginTop: "20px" }}>
          <h3>Admin Comments ({comments.length})</h3>

          {/* Add Comment Form */}
          <div style={{ marginBottom: "20px" }}>
            <textarea
              value={newComment}
              onChange={(e) => setNewComment(e.target.value)}
              placeholder={adminInfo?.permissions?.canAddComments ? "Add a comment about this applicant..." : "You don't have permission to add comments"}
              disabled={!adminInfo?.permissions?.canAddComments}
              style={{
                width: "100%",
                minHeight: "80px",
                padding: "12px",
                border: "2px solid #dee2e6",
                borderRadius: "6px",
                fontSize: "14px",
                resize: "vertical",
                backgroundColor: adminInfo?.permissions?.canAddComments ? "white" : "#f8f9fa",
                color: adminInfo?.permissions?.canAddComments ? "#333" : "#6c757d",
                opacity: adminInfo?.permissions?.canAddComments ? 1 : 0.6
              }}
              onFocus={(e) => {
                e.target.style.borderColor = "#007bff";
              }}
              onBlur={(e) => {
                e.target.style.borderColor = "#dee2e6";
              }}
            />
            <div style={{ marginTop: "10px", textAlign: "right" }}>
              <button
                onClick={handleAddComment}
                disabled={!newComment.trim() || isSubmittingComment || !adminInfo?.permissions?.canAddComments}
                style={{
                  backgroundColor: ((newComment.trim() && !isSubmittingComment) && adminInfo?.permissions?.canAddComments) ? "#007bff" : "#6c757d",
                  color: "white",
                  border: "none",
                  padding: "8px 16px",
                  borderRadius: "4px",
                  cursor: ((newComment.trim() && !isSubmittingComment) && adminInfo?.permissions?.canAddComments) ? "pointer" : "not-allowed",
                  fontSize: "14px",
                  opacity: adminInfo?.permissions?.canAddComments ? 1 : 0.6
                }}
              >
                {isSubmittingComment ? "Adding..." : adminInfo?.permissions?.canAddComments ? "Add Comment" : "No Permission"}
              </button>
            </div>
          </div>

          {/* Comments List */}
          <div style={{
            backgroundColor: "#f8f9fa",
            padding: "12px",
            borderRadius: "6px",
            maxHeight: "300px",
            overflowY: "auto"
          }}>
            {comments.length === 0 ? (
              <div style={{
                textAlign: "center",
                color: "#6c757d",
                fontStyle: "italic",
                padding: "20px"
              }}>
                No comments yet. Be the first to add a comment!
              </div>
            ) : (
              comments.slice().reverse().map((comment) => (
                <div
                  key={comment._id}
                  style={{
                    padding: "12px",
                    margin: "8px 0",
                    backgroundColor: "white",
                    borderRadius: "6px",
                    border: "1px solid #dee2e6",
                    borderLeft: "4px solid #007bff"
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px" }}>
                    <span style={{
                      backgroundColor: "#007bff",
                      color: "white",
                      padding: "4px 8px",
                      borderRadius: "4px",
                      fontSize: "12px",
                      fontWeight: "bold"
                    }}>
                      {comment.adminName}
                    </span>
                    <span style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                      <span style={{ fontSize: "12px", color: "#6c757d" }}>
                        {new Date(comment.commentedAt).toLocaleString()}
                      </span>
                      {canDeleteComments && (
                        <button
                          onClick={() => handleDeleteComment(comment._id)}
                          disabled={deletingCommentIds.includes(comment._id)}
                          aria-label={`Delete comment by ${comment.adminName}`}
                          style={{
                            backgroundColor: "transparent",
                            color: "#dc3545",
                            border: "1px solid #dc3545",
                            borderRadius: "4px",
                            padding: "2px 8px",
                            fontSize: "12px",
                            cursor: deletingCommentIds.includes(comment._id) ? "not-allowed" : "pointer",
                            opacity: deletingCommentIds.includes(comment._id) ? 0.6 : 1
                          }}
                        >
                          {deletingCommentIds.includes(comment._id) ? "Deleting..." : "Delete"}
                        </button>
                      )}
                    </span>
                  </div>
                  <div style={{ fontSize: "14px", color: "#333", lineHeight: "1.4" }}>
                    {comment.comment}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Delete Application (super admins only) */}
        {canDeleteApplication && (
          <div style={{ marginTop: "20px", textAlign: "right" }}>
            <button
              onClick={handleDeleteApplication}
              disabled={isDeleting}
              style={{
                backgroundColor: "transparent",
                color: "#dc3545",
                border: "1px solid #dc3545",
                borderRadius: "4px",
                padding: "8px 12px",
                fontSize: "14px",
                cursor: isDeleting ? "not-allowed" : "pointer",
                opacity: isDeleting ? 0.6 : 1
              }}
            >
              {isDeleting ? "Deleting..." : "Delete Application"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

// 🟢 **PhasesView Component**
const PhasesView = ({ cycle, applications, setSelectedApplication, setApplications, searchTerm, setSearchTerm, adminInfo }) => {
  const [phaseGroup, setPhaseGroup] = useState(1);
  const [phasePages, setPhasePages] = useState({});
  const [techFilter, setTechFilter] = useState("all"); // Tech filter state
  const [exportingPhase, setExportingPhase] = useState(null);
  const applicationsPerPhase = 10;
  const phases = useMemo(() => [
    {
      title: "Under Review",
      statuses: ["Under Review"],
      color: "#808080"
    },
    {
      title: "Case Night-No",
      statuses: ["Case Night - No"],
      color: "#c21807"
    },
    {
      title: "Case Night-Yes",
      statuses: ["Case Night - Yes"],
      color: "#3bb143"
    },
    {
      title: "Final Interview - No",
      statuses: ["Final Interview - No"],
      color: "#c21807"
    },
    {
      title: "Final Interview - Maybe",
      statuses: ["Final Interview - Maybe"],
      color: "#ffc107"
    },
    {
      title: "Final Interview-Yes",
      statuses: ["Final Interview - Yes"],
      color: "#3bb143"
    },
    {
      title: "Accepted",
      statuses: ["Accepted"],
      color: "#3bb143"
    },
    {
      title: "Rejected",
      statuses: ["Rejected"],
      color: "#c21807"
    }
  ], []);

  // Filter applications based on search term and tech filter
  const filteredApplications = applications.filter((app) => {
    // Search filter
    const matchesSearch = !searchTerm || ["fullName", "major", "email"].some((key) =>
      app[key]?.toLowerCase().includes(searchTerm.toLowerCase())
    );

    // Tech filter
    let matchesTechFilter = true;
    if (techFilter === "tech") {
      matchesTechFilter = app.candidateType === "Tech";
    } else if (techFilter === "non-tech") {
      matchesTechFilter = app.candidateType === "Non-Tech";
    }
    // If techFilter is "all", matchesTechFilter remains true

    return matchesSearch && matchesTechFilter;
  });

  // Initialize phase pages when applications change
  useEffect(() => {
    const newPhasePages = {};
    phases.forEach(phase => {
      if (!phasePages[phase.title]) {
        newPhasePages[phase.title] = 1;
      }
    });
    if (Object.keys(newPhasePages).length > 0) {
      setPhasePages(prev => ({ ...prev, ...newPhasePages }));
    }
  }, [applications, phasePages, phases]);

  // Get applications for a specific phase with pagination
  const getPhaseApplications = (phase) => {
    const phaseApps = filteredApplications.filter((app) =>
      phase.statuses.includes(app.status)
    );
    const currentPage = phasePages[phase.title] || 1;
    const startIndex = (currentPage - 1) * applicationsPerPhase;
    const endIndex = startIndex + applicationsPerPhase;
    return {
      applications: phaseApps.slice(startIndex, endIndex),
      totalPages: Math.ceil(phaseApps.length / applicationsPerPhase),
      currentPage,
      totalApplications: phaseApps.length
    };
  };

  // Export function for a specific phase
  const handleExportPhase = async (phase) => {
    setExportingPhase(phase.title);
    try {
      // Build query string with all statuses for this phase
      const statusesParam = phase.statuses.join(',');
      const headers = await getAdminAuthHeaders();
      const response = await axios.get(`${API_BASE_URL}/api/applications/export-by-status`, {
        params: { statuses: statusesParam, cycle },
        responseType: 'blob',
        headers
      });
  
      // Create download link
      const url = window.URL.createObjectURL(new Blob([response.data]));
      const link = document.createElement('a');
      link.href = url;
      const phaseName = phase.title.replace(/[^a-zA-Z0-9]/g, '-').toLowerCase();
      link.setAttribute('download', `applicants-${phaseName}-${new Date().toISOString().split('T')[0]}.csv`);
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);
  
      alert(`Exported applicants from "${phase.title}" successfully!`);
    } catch (error) {
      console.error("Error exporting phase:", error);
      if (error.response?.status === 404) {
        alert(`No applicants found in "${phase.title}" phase to export.`);
      } else {
        alert(`Failed to export "${phase.title}" applicants. Please try again.`);
      }
    } finally {
      setExportingPhase(null);
    }
  };

  // Handle page change for a specific phase
  const handlePhasePageChange = (phaseTitle, pageNumber) => {
    setPhasePages(prev => ({
      ...prev,
      [phaseTitle]: pageNumber
    }));
  };

  const handleDragStart = (e, application) => {
    e.dataTransfer.setData("applicationId", application._id);
    e.dataTransfer.setData("applicationStatus", application.status);
  };

  const handleDragOver = (e) => {
    e.preventDefault();
    e.currentTarget.style.backgroundColor = "#f8f9fa";
    e.currentTarget.style.border = "2px dashed #007bff";
  };

  const handleDragLeave = (e) => {
    e.currentTarget.style.backgroundColor = "white";
    e.currentTarget.style.border = `2px solid ${e.currentTarget.dataset.phaseColor}`;
  };

  const handleDrop = async (e, targetPhase) => {
    e.preventDefault();

    // Check if admin has permission to change status
    // Super admins always have permission, regular admins need explicit permission
    const hasPermission = adminInfo?.role === "super_admin" || adminInfo?.permissions?.canChangeStatus;

    if (!hasPermission) {
      alert("❌ You don't have permission to change application status.");
      return;
    }

    const applicationId = e.dataTransfer.getData("applicationId");
    const currentStatus = e.dataTransfer.getData("applicationStatus");

    // Determine the new status based on the target phase
    let newStatus;
    switch (targetPhase.title) {
      case "Under Review":
        newStatus = "Under Review";
        break;
      case "Case Night-No":
        newStatus = "Case Night - No";
        break;
      case "Case Night-Yes":
        newStatus = "Case Night - Yes";
        break;
      case "Final Interview - No":
        newStatus = "Final Interview - No";
        break;
      case "Final Interview - Maybe":
        newStatus = "Final Interview - Maybe";
        break;
      case "Final Interview-Yes":
        newStatus = "Final Interview - Yes";
        break;
      case "Accepted":
        newStatus = "Accepted";
        break;
      case "Rejected":
        newStatus = "Rejected";
        break;
      default:
        newStatus = currentStatus; // Fallback to current status if title doesn't match
    }

    try {
      const authHeaders = await getAdminAuthHeaders();

      // Update the application status
      await axios.put(`${API_BASE_URL}/api/applications/${applicationId}?cycle=${encodeURIComponent(cycle)}`, {
        status: newStatus,
        notes: `Moved from ${currentStatus} to ${newStatus} via drag and drop`
      }, {
        headers: authHeaders
      });

      // Update local state
      const updatedApplications = applications.map(app =>
        app._id === applicationId ? { ...app, status: newStatus } : app
      );
      setApplications(updatedApplications);
      console.log(`✅ Successfully moved application ${applicationId} from ${currentStatus} to ${newStatus}`);
    } catch (error) {
      console.error("Error updating application status:", error);
      if (error.response?.data?.error) {
        alert(`❌ Failed to update status: ${error.response.data.error}`);
      } else {
        alert("❌ Failed to update application status. Please try again.");
      }
    }
  };
  //creating two seperate 'phase groups' to show each page in phasesView
  const phasestoShow = phaseGroup === 1 ? phases.slice(0, 4) : phases.slice(4, 8)
  return (
    <div>
      {/* Search Bar and Tech Filter */}
      <div style={{
        marginBottom: "20px",
        padding: "0 20px",
        display: "flex",
        justifyContent: "center",
        gap: "16px",
        alignItems: "center"
      }}>
        <input
          type="text"
          placeholder="Search by name, major, or email..."
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          style={{
            width: "100%",
            maxWidth: "400px",
            padding: "12px 16px",
            fontSize: "16px",
            border: "2px solid #dee2e6",
            borderRadius: "8px",
            outline: "none",
            backgroundColor: "white",
            color: "#333",
            transition: "border-color 0.2s ease"
          }}
          onFocus={(e) => {
            e.target.style.borderColor = "#007bff";
          }}
          onBlur={(e) => {
            e.target.style.borderColor = "#dee2e6";
          }}
        />
        <select
          value={techFilter}
          onChange={(e) => setTechFilter(e.target.value)}
          style={{
            padding: "12px 16px",
            fontSize: "16px",
            border: "2px solid #dee2e6",
            borderRadius: "8px",
            backgroundColor: "white",
            outline: "none",
            transition: "border-color 0.2s ease",
            minWidth: "150px"
          }}
          onFocus={(e) => {
            e.target.style.borderColor = "#007bff";
          }}
          onBlur={(e) => {
            e.target.style.borderColor = "#dee2e6";
          }}
        >
          <option value="all">All Applications</option>
          <option value="tech">Tech Only</option>
          <option value="non-tech">Non-Tech Only</option>
        </select>
      </div>

      {/* Search Results Counter */}
      {(searchTerm || techFilter !== "all") && (
        <div style={{
          textAlign: "center",
          marginBottom: "10px",
          color: "#6c757d",
          fontSize: "14px"
        }}>
          Showing {filteredApplications.length} of {applications.length} applications
          {techFilter !== "all" && ` (${techFilter === "tech" ? "Tech" : "Non-Tech"} only)`}
        </div>
      )}

      <div className="application-phases" style={{ display: "flex", gap: "20px", padding: "20px" }}>
        {phasestoShow.map((phase) => {
          const phaseData = getPhaseApplications(phase);
          return (
            <div
              key={phase.title}
              style={{
                flex: 1,
                backgroundColor: "white",
                borderRadius: "8px",
                padding: "16px",
                boxShadow: "0 2px 4px rgba(0,0,0,0.1)",
                border: `2px solid ${phase.color}`,
                minHeight: "400px",
                display: "flex",
                flexDirection: "column"
              }}
              onDragOver={(adminInfo?.role === "super_admin" || adminInfo?.permissions?.canChangeStatus) ? handleDragOver : undefined}
              onDragLeave={(adminInfo?.role === "super_admin" || adminInfo?.permissions?.canChangeStatus) ? handleDragLeave : undefined}
              onDrop={(adminInfo?.role === "super_admin" || adminInfo?.permissions?.canChangeStatus) ? (e) => {
                handleDrop(e, phase);
                e.currentTarget.style.backgroundColor = "white";
                e.currentTarget.style.border = `2px solid ${phase.color}`;
              } : undefined}
              data-phase-color={phase.color}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "16px" }}>
                <h3 style={{
                  margin: "0",
                  padding: "8px",
                  backgroundColor: phase.color,
                  borderRadius: "4px",
                  textAlign: "center",
                  fontWeight: "bold",
                  flex: 1
                }}>
                  {phase.title} ({phaseData.totalApplications})
                </h3>
                <button
                  onClick={() => handleExportPhase(phase)}
                  disabled={exportingPhase === phase.title || phaseData.totalApplications === 0}
                  style={{
                    backgroundColor: exportingPhase === phase.title ? "#6c757d" : "#28a745",
                    color: "white",
                    border: "none",
                    padding: "6px 12px",
                    borderRadius: "4px",
                    cursor: exportingPhase === phase.title || phaseData.totalApplications === 0 ? "not-allowed" : "pointer",
                    fontSize: "12px",
                    fontWeight: "bold",
                    marginLeft: "8px",
                    opacity: exportingPhase === phase.title || phaseData.totalApplications === 0 ? 0.6 : 1,
                    alignSelf: "stretch",
                    whiteSpace: "nowrap"
                  }}
                  title={phaseData.totalApplications === 0 ? "No applicants to export" : `Export all applicants in ${phaseData.totalApplications} phase to CSV`}
                >
                  <h3 style={{
                    margin: "0",
                    padding: "auto",
                    fontSize: "13.5px",
                    fontWeight: "200",
                  }}>
                    {exportingPhase === phase.title ? "Exporting..." : "Export"}
                  </h3>
                </button>
              </div>

              {/* Applications List */}
              <div style={{ flex: 1, minHeight: "200px" }}>
                {phaseData.applications.map((app) => (
                  <div
                    key={app._id}
                    draggable={adminInfo?.role === "super_admin" || adminInfo?.permissions?.canChangeStatus}
                    onDragStart={(e) => handleDragStart(e, app)}
                    style={{
                      backgroundColor: "#f8f9fa",
                      padding: "12px",
                      margin: "8px 0",
                      borderRadius: "6px",
                      border: "1px solid #dee2e6",
                      cursor: (adminInfo?.role === "super_admin" || adminInfo?.permissions?.canChangeStatus) ? "grab" : "default",
                      transition: "all 0.2s ease",
                      userSelect: "none",
                      opacity: (adminInfo?.role === "super_admin" || adminInfo?.permissions?.canChangeStatus) ? 1 : 0.8,
                      position: "relative" 
                    }}
                    onMouseEnter={(e) => {
                      e.target.style.transform = "translateY(-2px)";
                      e.target.style.boxShadow = "0 4px 8px rgba(0,0,0,0.1)";
                    }}
                    onMouseLeave={(e) => {
                      e.target.style.transform = "translateY(0)";
                      e.target.style.boxShadow = "none";
                    }}
                  >
                    {/* Comment Icon Badge */}
                    {app.comments?.length > 0 && (
                      <div
                        style={{
                          position: "absolute",
                          top: "8px",
                          right: "8px",
                          backgroundColor: "#ff6b6b",
                          borderRadius: "50%",
                          width: "24px",
                          height: "24px",
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "center",
                          pointerEvents: "none",
                          zIndex: 10,
                          boxShadow: "0 2px 4px rgba(0,0,0,0.2)"
                        }}
                        title={`${app.comments.length} admin comment(s)`}
                        aria-label={`Has ${app.comments.length} admin comment(s)`}
                      >
                        <span style={{ color: "white", fontSize: "12px" }}>💬</span>
                        {app.comments.length > 1 && (
                          <span style={{
                            position: "absolute",
                            top: "-4px",
                            right: "-4px",
                            backgroundColor: "#fff",
                            color: "#ff6b6b",
                            borderRadius: "50%",
                            width: "16px",
                            height: "16px",
                            fontSize: "10px",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            fontWeight: "bold",
                            border: "1px solid #ff6b6b"
                          }}>
                            {app.comments.length}
                          </span>
                        )}
                      </div>
                    )}
                    <div style={{ display: "flex", gap: "12px", alignItems: "flex-start" }}>
                      <img
                        src={app.image || "/default-profile.png"}
                        alt="Profile"
                        width="40"
                        height="40"
                        style={{
                          borderRadius: "6px",
                          objectFit: "cover",
                          flexShrink: 0
                        }}
                      />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <h4 style={{ margin: "0 0 4px 0", fontSize: "14px" }}>
                          {app.fullName}
                          <EmailSentBadge app={app} />
                        </h4>
                        <p style={{ margin: "0 0 4px 0", fontSize: "12px", color: "#6c757d" }}>
                          {app.email}
                        </p>
                        <p style={{ margin: "0 0 8px 0", fontSize: "12px", color: "#6c757d" }}>
                          {app.major} • {app.studentYear} • {app.candidateType}
                        </p>
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: "8px" }}>
                      <button
                        style={{
                          backgroundColor: "#007bff",
                          color: "white",
                          border: "none",
                          padding: "4px 8px",
                          borderRadius: "4px",
                          fontSize: "12px",
                          cursor: "pointer"
                        }}
                        onClick={() => setSelectedApplication(app)}
                      >
                        View
                      </button>
                      <span style={{
                        backgroundColor:
                          app.status === "Under Review" ? "#808080" :
                            (app.status.includes("Yes") || app.status === "Accepted") ? "#3bb143" :
                              (app.status.includes("No") || app.status === "Rejected") ? "#c21807" :
                                "#6c757d",
                        color: "white",
                        padding: "2px 6px",
                        borderRadius: "3px",
                        fontSize: "10px",
                        fontWeight: "bold",
                        display: "inline-flex",
                        alignItems: "center",
                      }}>
                        {app.status}
                      </span>
                    </div>
                  </div>
                ))}
                {phaseData.applications.length === 0 && (
                  <div style={{
                    textAlign: "center",
                    color: "#6c757d",
                    fontStyle: "italic",
                    margin: "20px 0",
                    padding: "40px 20px",
                    border: "2px dashed #dee2e6",
                    borderRadius: "8px",
                    backgroundColor: "#f8f9fa"
                  }}>
                    <p style={{ margin: "0 0 10px 0" }}>No applications in this phase</p>
                    <p style={{ margin: "0", fontSize: "12px" }}>Drop applications here</p>
                  </div>
                )}
              </div>

              {/* Pagination Controls */}
              {phaseData.totalPages > 1 && (
                <div style={{
                  display: "grid",
                  gridTemplateColumns: "1fr auto 1fr",
                  alignItems: "center",
                  marginTop: "12px",
                  padding: "6px 8px",
                  backgroundColor: "#f8f9fa",
                  borderRadius: "4px",
                  border: "1px solid #dee2e6"
                }}>
                  <button
                    onClick={() => handlePhasePageChange(phase.title, phaseData.currentPage - 1)}
                    disabled={phaseData.currentPage === 1}
                    style={{
                      backgroundColor: phaseData.currentPage === 1 ? "#6c757d" : "#007bff",
                      color: "white",
                      border: "none",
                      padding: "4px 8px",
                      borderRadius: "3px",
                      cursor: phaseData.currentPage === 1 ? "not-allowed" : "pointer",
                      fontSize: "10px",
                      opacity: phaseData.currentPage === 1 ? 0.6 : 1,
                      justifySelf: "start"
                    }}
                  >
                    ← Prev
                  </button>

                  <div style={{
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    textAlign: "center"
                  }}>
                    <span style={{
                      fontSize: "10px",
                      color: "#6c757d",
                      fontWeight: "bold"
                    }}>
                      Applications {((phaseData.currentPage - 1) * applicationsPerPhase) + 1}-{Math.min(phaseData.currentPage * applicationsPerPhase, phaseData.totalApplications)}
                    </span>
                    <span style={{
                      fontSize: "10px",
                      color: "#6c757d",
                      fontWeight: "bold"
                    }}>
                      of {phaseData.totalApplications}
                    </span>
                  </div>

                  <button
                    onClick={() => handlePhasePageChange(phase.title, phaseData.currentPage + 1)}
                    disabled={phaseData.currentPage === phaseData.totalPages}
                    style={{
                      backgroundColor: phaseData.currentPage === phaseData.totalPages ? "#6c757d" : "#007bff",
                      color: "white",
                      border: "none",
                      padding: "4px 8px",
                      borderRadius: "3px",
                      cursor: phaseData.currentPage === phaseData.totalPages ? "not-allowed" : "pointer",
                      fontSize: "10px",
                      opacity: phaseData.currentPage === phaseData.totalPages ? 0.6 : 1,
                      justifySelf: "end"
                    }}
                  >
                    Next →
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div style={{ textAlign: "center", marginTop: "20px", paddingBottom: "40px" }}>
        {phaseGroup === 1 ? (
          <button
            onClick={() => {
              setPhaseGroup(2);
              window.scrollTo({ top: 0, behavior: "smooth" });
            }}
            style={{
              backgroundColor: "#007bff",
              color: "white",
              border: "none",
              padding: "12px 24px",
              borderRadius: "8px",
              cursor: "pointer",
              fontSize: "16px",
              fontWeight: "bold",
              boxShadow: "0 4px 6px rgba(0,0,0,0.1)",
              transition: "all 0.2s ease"
            }}
          >
            Next View (Categories 5-8) →
          </button>
        ) : (
          <button
            onClick={() => {
              setPhaseGroup(1);
              window.scrollTo({ top: 0, behavior: "smooth" });
            }}
            style={{
              backgroundColor: "#6c757d",
              color: "white",
              border: "none",
              padding: "12px 24px",
              borderRadius: "8px",
              cursor: "pointer",
              fontSize: "16px",
              fontWeight: "bold",
              boxShadow: "0 4px 6px rgba(0,0,0,0.1)",
              transition: "all 0.2s ease"
            }}
          >
            ← Back to First View (Categories 1-4)
          </button>
        )}
      </div>
    </div>
  );
};

export default AssociatePage;
