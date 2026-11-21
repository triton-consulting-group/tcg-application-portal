import React, { useState, useMemo, useEffect, useCallback, useRef } from "react";
import axios from "axios";
import "./associatePage.css";
import { onAuthStateChanged, signInWithPopup } from "firebase/auth";
import { auth, provider, getSignInErrorMessage } from "./Home/firebaseConfig";
import API_BASE_URL from "../config/api";
import { getAdminAuthHeaders } from "../config/adminAuth";
import { replaceApplication } from "../utils/applications";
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

export default AssociatePage;
