import React, { useState, useEffect } from "react";
import { useNavigate, useSearchParams, useParams } from "react-router-dom";
import { getAuth, onAuthStateChanged, signInWithPopup } from "firebase/auth";
import { provider, getSignInErrorMessage } from "./Home/firebaseConfig";

// ✅ Import useNavigate for redirection
import axios from "axios";
import API_BASE_URL from "../config/api";
import { getAdminAuthHeaders } from "../config/adminAuth";

import usePortalSettings from "./PortalSettings/usePortalSettings";

const ApplicationPage = () => {
  const { settings, error: settingsError } = usePortalSettings();
  const navigate = useNavigate(); // ✅ Initialize useNavigate
  const [searchParams] = useSearchParams();
  const { id } = useParams(); // ✅ Get ID from URL params
  const emailParam = searchParams.get('email');
  const [currentUser, setCurrentUser] = useState(null);
  const auth = getAuth();

  const [formData, setFormData] = useState({
    email: emailParam || "",
    fullName: "",
    phoneNumber: "",
    studentYear: "",
    major: "",
    appliedBefore: "",
    candidateType: "",
    resume: null,
    transcript: null,
    image: null,
    reason: "",
    zombieAnswer: "",
    additionalInfo: "",
    caseNightPreferences: []
  });

  const [caseNightConfig, setCaseNightConfig] = useState(null);
  const [deadlineStatus, setDeadlineStatus] = useState(null);

  const [checkingExisting, setCheckingExisting] = useState(false);
  const [existingApplication, setExistingApplication] = useState(null);
  const [lookupError, setLookupError] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [switching, setSwitching] = useState(false);

  // Applicants must use a UCSD account (exact @ucsd.edu); the backend enforces the same rule
  const isUcsdAccount = /@ucsd\.edu$/i.test(currentUser?.email || "");

  // Track authentication state
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setCurrentUser(user);
      setAuthLoading(false); // Auth state is now determined
    });
    return () => unsubscribe();
  }, [auth]);

  // Authentication guard - redirect if not authenticated
  useEffect(() => {
    if (authLoading) {
      // Still loading auth state
      return;
    }

    if (!currentUser) {
      // User is not authenticated, redirect to home
      navigate('/', { replace: true });
      return;
    }

    // If URL has email param, verify it matches authenticated user
    if (emailParam && emailParam !== currentUser.email) {
      // User is trying to access someone else's application
      alert("You can only access your own application.");
      navigate('/', { replace: true });
      return;
    }
  }, [authLoading, currentUser, emailParam, navigate]);

  // Update form data when user logs in (if no email param provided)
  useEffect(() => {
    if (!emailParam && currentUser && currentUser.email) {
      setFormData(prev => ({ ...prev, email: currentUser.email }));
    }
  }, [currentUser, emailParam]);

  // Check for existing application when ID, email is provided, or user is logged in
  useEffect(() => {
    // Wait for auth to complete before checking applications
    if (authLoading) return;

    if (id) {
      // If we have an ID, fetch application by ID
      fetchApplicationById(id);
    } else {
      // Otherwise, use email-based lookup
      const emailToCheck = emailParam || (currentUser && currentUser.email);
      if (emailToCheck) {
        checkExistingApplication(emailToCheck);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, emailParam, currentUser, authLoading]);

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

  // Fetch deadline status
  useEffect(() => {
    const fetchDeadlineStatus = async () => {
      try {
        const response = await axios.get(`${API_BASE_URL}/api/applications/deadline-status`);
        setDeadlineStatus(response.data);
      } catch (error) {
        console.error("Error fetching deadline status:", error);
      }
    };
    fetchDeadlineStatus();
  }, []);

  const fetchApplicationById = async (applicationId) => {
    setCheckingExisting(true);
    try {
      const response = await axios.get(`${API_BASE_URL}/api/applications/${applicationId}`);

      // Security check: Ensure user can only access their own application
      if (!currentUser) {
        console.log("User not authenticated, cannot access application by ID");
        navigate('/');
        return;
      }

      if (response.data.email !== currentUser.email) {
        console.log("Application doesn't belong to authenticated user, redirecting to home");
        navigate('/');
        return;
      }

      setExistingApplication(response.data);
      // Pre-populate form with existing data
      setFormData({
        email: response.data.email,
        fullName: response.data.fullName,
        studentYear: response.data.studentYear,
        major: response.data.major,
        appliedBefore: response.data.appliedBefore,
        candidateType: response.data.candidateType,
        reason: response.data.reason,
        zombieAnswer: response.data.zombieAnswer,
        additionalInfo: response.data.additionalInfo,
        caseNightPreferences: response.data.caseNightPreferences || [],
        resume: null,
        transcript: null,
        image: null
      });
    } catch (error) {
      console.error("Error fetching application by ID:", error);
      setExistingApplication(null);
    } finally {
      setCheckingExisting(false);
    }
  };

  const checkExistingApplication = async (email) => {
    setCheckingExisting(true);
    setLookupError(null);
    try {
      const emailToUse = email || emailParam;
      const headers = {};
      if (currentUser) {
        headers.Authorization = `Bearer ${await currentUser.getIdToken()}`;
      }
      const response = await axios.get(`${API_BASE_URL}/api/applications/email/${emailToUse}`, { headers });
      setExistingApplication(response.data);
    } catch (error) {
      setExistingApplication(null);
      // 404 means no application yet, which is fine. Anything else means we
      // couldn't check, so don't show a blank form to someone who already applied.
      if (error.response?.status !== 404) {
        console.error("Error checking for existing application:", error);
        setLookupError(error.response?.status === 401
          ? "We couldn't verify your sign-in. Check that your device's date and time are correct, then reload the page."
          : "We couldn't check whether you've already applied. Please reload the page to try again.");
      }
    } finally {
      setCheckingExisting(false);
    }
  };

  const handleFileChange = (e, fieldName) => {
    setFormData({ ...formData, [fieldName]: e.target.files[0] });
  };

  const handleCaseNightChange = (slotId) => {
    setFormData({
      ...formData,
      caseNightPreferences: formData.caseNightPreferences.includes(slotId)
        ? formData.caseNightPreferences.filter(id => id !== slotId)
        : [...formData.caseNightPreferences, slotId]
    });
  };

  // Helpers to enforce word limits
  const countWords = (text) => (text || "").trim().split(/\s+/).filter(Boolean).length;
  const handleReasonChange = (e) => {
    const value = e.target.value;
    const words = value.trim().split(/\s+/).filter(Boolean);
    if (words.length <= 150) {
      setFormData({ ...formData, reason: value });
    } else {
      setFormData({ ...formData, reason: words.slice(0, 150).join(" ") });
    }
  };
  const handleZombieChange = (e) => {
    const value = e.target.value;
    const words = value.trim().split(/\s+/).filter(Boolean);
    if (words.length <= 15) {
      setFormData({ ...formData, zombieAnswer: value });
    } else {
      setFormData({ ...formData, zombieAnswer: words.slice(0, 15).join(" ") });
    }
  };

  const handleSwitchAccount = async () => {
    if (switching) return;
    setSwitching(true);
    try {
      // A successful popup replaces the current user; if it's cancelled, the old user stays signed in
      const { user } = await signInWithPopup(auth, provider);
      navigate(`/application?email=${encodeURIComponent(user.email)}`, { replace: true });
    } catch (error) {
      if (error.code !== "auth/popup-closed-by-user" && error.code !== "auth/cancelled-popup-request") {
        alert(getSignInErrorMessage(error));
      }
    } finally {
      setSwitching(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!settings) return;
    
    // Authentication check
    if (!currentUser) {
      alert("You must be signed in to submit an application.");
      navigate('/', { replace: true });
      return;
    }


    // Check deadline before submission
    if (deadlineStatus && deadlineStatus.isDeadlinePassed) {
      alert(deadlineStatus.message || "Applications are now closed.");
      return;
    }

    // Submissions are tied to the signed-in Google account (the backend takes the email from this token)
    let authHeaders;
    try {
      authHeaders = await getAdminAuthHeaders();
    } catch {
      alert("Please sign in with Google before submitting your application.");
      return;
    }

    setSubmitting(true); // Start loading

    const formDataToSend = new FormData();

    Object.keys(formData).forEach((key) => {
      formDataToSend.append(key, formData[key]);
    });

    try {
      console.log("Submitting application...");
      const response = await axios.post(`${API_BASE_URL}/api/applications`, formDataToSend, {
        headers: { ...authHeaders, "Content-Type": "multipart/form-data" },
      });
      console.log("Application submitted successfully:", response.status);

      // Redirect immediately after successful submission
      navigate("/application-submitted", { replace: true });
    } catch (error) {
      setSubmitting(false); // Stop loading on error
      console.error("Application submission error:", error);

      // Check for specific error types and messages
      if (error.response?.data?.error) {
        // Backend returned a structured error message
        alert(error.response.data.error);
      } else if (error.response?.data?.message) {
        // Alternative message field
        alert(error.response.data.message);
      } else if (error.response?.status === 413) {
        // File too large
        alert("File size too large. Please choose smaller files and try again.");
      } else if (error.response?.status >= 500) {
        // Server error
        alert("Server error occurred. Please try again later.");
      } else if (error.code === 'NETWORK_ERROR' || !error.response) {
        // Network connectivity issue
        alert("Network error. Please check your connection and try again.");
      } else {
        // Generic fallback with more helpful message
        alert("Error submitting application. Please check your files and try again.");
      }
    }
  };

  // Show loading while checking authentication
  if (authLoading) {
    return (
      <div style={{ textAlign: "center", padding: "24px", marginTop: "40px" }}>
        <div style={{
          border: "4px solid #e2e8f0",
          borderTop: "4px solid #3182ce",
          borderRadius: "50%",
          width: "40px",
          height: "40px",
          animation: "spin 1s linear infinite",
          margin: "0 auto 16px auto"
        }}></div>
        <p style={{ marginTop: "16px" }}>Checking authentication...</p>
        <style>{`
          @keyframes spin {
            0% { transform: rotate(0deg); }
            100% { transform: rotate(360deg); }
          }
        `}</style>
      </div>
    );
  }

  if (checkingExisting) {
    return (
      <div style={{ textAlign: "center", padding: "24px", marginTop: "40px" }}>
        <div style={{
          border: "4px solid #e2e8f0",
          borderTop: "4px solid #3182ce",
          borderRadius: "50%",
          width: "40px",
          height: "40px",
          animation: "spin 1s linear infinite",
          margin: "0 auto 16px auto"
        }}></div>
        <p style={{ marginTop: "16px" }}>Checking for existing application...</p>
        <style>{`
          @keyframes spin {
            0% { transform: rotate(0deg); }
            100% { transform: rotate(360deg); }
          }
        `}</style>
      </div>
    );
  }

  if (lookupError) {
    return (
      <div style={{ backgroundColor: "#e2e8f0", minHeight: "100vh", padding: "24px" }}>
        <div style={{
          maxWidth: "700px",
          margin: "40px auto 0 auto",
          padding: "24px",
          borderRadius: "8px",
          boxShadow: "0 10px 25px rgba(0, 0, 0, 0.1)",
          backgroundColor: "white",
          textAlign: "center"
        }}>
          <p role="alert" style={{ color: "#c53030", margin: "0 0 16px 0" }}>{lookupError}</p>
          <button
            onClick={() => window.location.reload()}
            style={{
              backgroundColor: "#3182ce",
              color: "white",
              padding: "10px 20px",
              border: "none",
              borderRadius: "6px",
              cursor: "pointer"
            }}
          >
            Reload
          </button>
        </div>
      </div>
    );
  }

  if (existingApplication) {
    return (
      <div style={{ backgroundColor: "#e2e8f0", minHeight: "100vh", padding: "24px" }}>
        <div style={{
          display: "flex",
          flexDirection: "column",
          gap: "20px",
          maxWidth: "700px",
          margin: "40px auto 0 auto",
          padding: "24px",
          borderRadius: "8px",
          boxShadow: "0 10px 25px rgba(0, 0, 0, 0.1)",
          backgroundColor: "white"
        }}>
          <div style={{
            backgroundColor: "#bee3f8",
            color: "#2b6cb0",
            padding: "12px",
            borderRadius: "6px",
            marginBottom: "16px",
            border: "1px solid #90cdf4"
          }}>
            ℹ️ You already have an application submitted for this email address.
          </div>

          <p style={{ fontSize: "18px", fontWeight: "bold", textAlign: "center", color: "black", margin: "0" }}>
            Application Status: {existingApplication.status}
          </p>

          <p style={{ fontSize: "16px", textAlign: "center", color: "#4a5568", margin: "0" }}>
            Email: {existingApplication.email}
          </p>

          <button
            onClick={() => navigate(`/application/view?email=${encodeURIComponent(existingApplication.email)}`)}
            style={{
              backgroundColor: "#3182ce",
              color: "white",
              border: "none",
              padding: "12px 24px",
              borderRadius: "6px",
              cursor: "pointer",
              fontSize: "16px",
              width: "100%"
            }}
          >
            View & Edit My Application
          </button>

          <button
            onClick={() => navigate("/")}
            style={{
              backgroundColor: "#718096",
              color: "white",
              border: "none",
              padding: "8px 16px",
              borderRadius: "6px",
              cursor: "pointer",
              fontSize: "14px",
              width: "100%"
            }}
          >
            Return to Home
          </button>
        </div>
      </div>
    );
  }

  return (
    <div style={{ backgroundColor: "#e2e8f0", minHeight: "100vh", padding: "24px" }}>

      <div style={{
        display: "flex",
        flexDirection: "column",
        gap: "20px",
        maxWidth: "700px",
        margin: "40px auto 0 auto",
        padding: "24px",
        borderRadius: "8px",
        boxShadow: "0 10px 25px rgba(0, 0, 0, 0.1)",
        backgroundColor: "white"
      }}>
        <h1 style={{ fontSize: "24px", fontWeight: "bold", textAlign: "center", color: "black", margin: "0" }}>
          APPLICATION - {settings?.cycleName || "TCG FALL 2026 RECRUITMENT"}
        </h1>

        {/* Deadline Status Display */}
        {deadlineStatus && deadlineStatus.isDeadlinePassed && (
          <div style={{
            backgroundColor: "#fed7d7",
            color: "#c53030",
            padding: "16px",
            borderRadius: "8px",
            marginBottom: "20px",
            border: "2px solid #feb2b2",
            textAlign: "center"
          }}>
            <h2 style={{ margin: "0 0 8px 0", fontSize: "20px" }}>Applications Closed</h2>
            <p style={{ margin: "0", fontSize: "16px" }}>
              {deadlineStatus.message || "Thank you for your interest in TCG!"}
            </p>
          </div>
        )}

        <form onSubmit={handleSubmit}>
          {/* Applying as (read-only: the application is tied to the signed-in Google account) */}
          <div style={{ marginBottom: "16px" }}>
            <p style={{ fontWeight: "bold", color: "#222", margin: "0 0 8px 0" }}>Applying as (UCSD email required)</p>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px", flexWrap: "wrap" }}>
              <span style={{ color: "#222", fontSize: "16px", wordBreak: "break-all" }}>{currentUser?.email}</span>
              <button
                type="button"
                onClick={handleSwitchAccount}
                disabled={switching}
                style={{
                  backgroundColor: "white",
                  color: "#3182ce",
                  border: "1px solid #3182ce",
                  padding: "6px 12px",
                  borderRadius: "6px",
                  cursor: switching ? "not-allowed" : "pointer",
                  fontSize: "14px"
                }}
              >
                {switching ? "Switching..." : "Switch account"}
              </button>
            </div>
            {!isUcsdAccount && (
              <p style={{ margin: "8px 0 0 0", fontSize: "14px", color: "#c53030" }}>
                This isn't a UCSD account. Use Switch account to sign in with your @ucsd.edu email.
              </p>
            )}
          </div>

          {settingsError && <p role="alert">{settingsError}</p>}
          {/* Full Name */}
          <div style={{ marginBottom: "16px" }}>
            <p style={{ fontWeight: "bold", color: "#222", margin: "0 0 8px 0" }}>{settings?.wording.fullName || "Full Name"} *</p>
            <input 
              type="text" 
              value={formData.fullName} 
              onChange={(e) => setFormData({ ...formData, fullName: e.target.value })} 
              style={styles.input}
              required
            />
          </div>

          {/* Phone Number */}
          <div style={{ marginBottom: "16px" }}>
            <p style={{ fontWeight: "bold", color: "#222", margin: "0 0 8px 0" }}>{settings?.wording.phoneNumber || "Phone Number"} *</p>
            <input 
              type="tel" 
              autoComplete="tel"
              value={formData.phoneNumber}
              onChange={(e) => setFormData({ ...formData, phoneNumber: e.target.value })}
              style={styles.input}
              required
            />
          </div>

          {/* Student Year */}
          <div style={{ marginBottom: "16px" }}>
            <p style={{ fontWeight: "bold", color: "#222", margin: "0 0 8px 0" }}>{settings?.wording.studentYear || "What year are you?"} *</p>
            <select 
              value={formData.studentYear} 
              onChange={(e) => setFormData({ ...formData, studentYear: e.target.value })} 
              style={styles.input}
              required
            >
              <option value="">Select your year</option>
              <option value="1st">1st Year</option>
              <option value="2nd">2nd Year</option>
              <option value="3rd">3rd Year</option>
              <option value="4th">4th Year</option>
              <option value="5th+">5th Year or More</option>
            </select>
          </div>

          {/* Major */}
          <div style={{ marginBottom: "16px" }}>
            <p style={{ fontWeight: "bold", color: "#222", margin: "0 0 8px 0" }}>{settings?.wording.major || "What is your major?"} *</p>
            <input 
              type="text" 
              value={formData.major} 
              onChange={(e) => setFormData({ ...formData, major: e.target.value })} 
              style={styles.input}
              required
            />
          </div>

          {/* Have You Applied Before? */}
          <div style={{ marginBottom: "16px" }}>
            <p style={{ fontWeight: "bold", color: "#222", margin: "0 0 8px 0" }}>{settings?.wording.appliedBefore || "Have you applied to TCG before?"} *</p>
            <select 
              value={formData.appliedBefore}  
              onChange={(e) => setFormData({ ...formData, appliedBefore: e.target.value })}  
              style={styles.input}
              required
            >
              <option value="">Select an option</option>
              <option value="Yes">Yes</option>
              <option value="No">No</option>
            </select>
          </div>

          {/* Tech or Non-Tech */}
          <div style={{ marginBottom: "16px" }}>
            <p style={{ fontWeight: "bold", color: "#222", margin: "0 0 8px 0" }}>{settings?.wording.candidateType || "Are you applying as a tech candidate or non-tech candidate?"} *</p>
            <select 
              value={formData.candidateType}  
              onChange={(e) => setFormData({ ...formData, candidateType: e.target.value })}  
              style={styles.input}
              required
            >
              <option value="">Select an option</option>
              <option value="Tech">Tech</option>
              <option value="Non-Tech">Non-Tech</option>
            </select>
          </div>

          {/* Resume Upload */}
          <div style={{ marginBottom: "16px" }}>
            <p style={{ fontWeight: "bold", color: "#222", margin: "0 0 8px 0" }}>{settings?.wording.resume || "Please submit your resume"} *</p>
            <input 
              type="file" 
              onChange={(e) => handleFileChange(e, "resume")} 
              style={styles.fileInput}
              accept=".pdf,.doc,.docx"
              required
            />
          </div>

          {/* Transcript Upload */}
          <div style={{ marginBottom: "16px" }}>
            <p style={{ fontWeight: "bold", color: "#222", margin: "0 0 8px 0" }}>{settings?.wording.transcript || "Please submit your most recent college transcript."} *</p>
            <p style={{
              margin: "0 0 8px 0", fontSize: "14px", padding: "6px 10px", borderRadius: "4px",
              color: formData.studentYear === "1st" ? "#744210" : "#4a5568",
              backgroundColor: formData.studentYear === "1st" ? "#fefcbf" : "transparent",
              fontWeight: formData.studentYear === "1st" ? "bold" : "normal"
            }}>
              {settings?.wording.transcriptHelp || "If you are currently a freshman, please attach a copy of your high school transcript."}
            </p>
            <input
              type="file"
              onChange={(e) => handleFileChange(e, "transcript")}
              style={styles.fileInput}
              accept=".pdf,.doc,.docx"
              required
            />
          </div>

          {/* Profile Picture Upload */}
          <div style={{ marginBottom: "16px" }}>
            <p style={{ fontWeight: "bold", color: "#222", margin: "0 0 8px 0" }}>{settings?.wording.image || "Please upload a profile picture (must be professional) (JPG/PNG)"} *</p>
            <input 
              type="file" 
              accept="image/png, image/jpeg"
              onChange={(e) => handleFileChange(e, "image")}
              style={styles.fileInput}
              required
            />
          </div>

          {/* Why Join TCG? */}
          <div style={{ marginBottom: "16px" }}>
            <p style={{ fontWeight: "bold", color: "#222", margin: "0 0 8px 0" }}>{settings?.wording.reason || "Why do you want to join TCG?"} (150 words max) *</p>
            <textarea 
              value={formData.reason} 
              onChange={handleReasonChange}
              style={styles.textarea}
              required
            />
            <div style={{ textAlign: "right", fontSize: "12px", color: "#666", marginTop: "4px" }}>
              {countWords(formData.reason)}/150 words
            </div>
          </div>

          {/* Fun Question - Zombie Apocalypse */}
          <div style={{ marginBottom: "16px" }}>
            <p style={{ fontWeight: "bold", color: "#222", margin: "0 0 8px 0" }}>{settings?.wording.zombieAnswer || "How are you surviving the zombie apocalypse?"} (15 words) *</p>
            <textarea
              value={formData.zombieAnswer}
              onChange={handleZombieChange}
              style={styles.textarea}
              required
            />
            <div style={{ textAlign: "right", fontSize: "12px", color: "#666", marginTop: "4px" }}>
              {countWords(formData.zombieAnswer)}/15 words
            </div>
          </div>

          {/* Additional Info - Optional */}
          <div style={{ marginBottom: "16px" }}>
            <p style={{ fontWeight: "bold", color: "#222", margin: "0 0 8px 0" }}>{settings?.wording.additionalInfo || "Is there anything else that you think you should let us know?"}</p>
            <textarea
              value={formData.additionalInfo}
              onChange={(e) => setFormData({ ...formData, additionalInfo: e.target.value })}
              style={styles.textarea}
            />
          </div>

          {/* Case Night Availability */}
          {caseNightConfig && (
            <div style={{ marginBottom: "16px" }}>
              <p style={{ fontWeight: "bold", color: "#222", margin: "0 0 8px 0" }}>{settings?.wording.caseNightPreferences || "What is your availability for Case Night?"} *</p>
              <p>Case Night: {caseNightConfig.date}</p>
              <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                {Object.entries(caseNightConfig.slots).map(([slotId, timeSlot]) => (
                  <label key={slotId} style={{ display: "flex", alignItems: "center", gap: "8px", cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      checked={formData.caseNightPreferences.includes(slotId)}
                      onChange={() => handleCaseNightChange(slotId)}
                      style={{ width: "16px", height: "16px" }}
                    />
                    <span style={{ color: "#222" }}>{timeSlot}</span>
                  </label>
                ))}
              </div>
            </div>
          )}

          {/* Submit Button */}
          <button
            type="submit"
            disabled={!settings || (deadlineStatus && deadlineStatus.isDeadlinePassed) || submitting || !isUcsdAccount}
            style={{
              backgroundColor: ((deadlineStatus && deadlineStatus.isDeadlinePassed) || submitting || !isUcsdAccount) ? "#a0aec0" : "#3182ce",
              color: "white",
              border: "none",
              padding: "12px 24px",
              borderRadius: "6px",
              cursor: ((deadlineStatus && deadlineStatus.isDeadlinePassed) || submitting || !isUcsdAccount) ? "not-allowed" : "pointer",
              fontSize: "16px",
              width: "100%",
              marginTop: "16px",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: "8px"
            }}
          >
            {submitting && (
              <div style={{
                width: "16px",
                height: "16px",
                border: "2px solid transparent",
                borderTop: "2px solid white",
                borderRadius: "50%",
                animation: "spin 1s linear infinite"
              }} />
            )}
            {submitting
              ? "Submitting..."
              : deadlineStatus && deadlineStatus.isDeadlinePassed
                ? "Applications Closed"
                : "Submit Application"
            }
          </button>
        </form>
      </div>
    </div>
  );
};

// CSS Styles
const styles = {
  input: {
    width: "100%",
    padding: "12px",
    fontSize: "16px",
    borderRadius: "5px",
    border: "1px solid #ccc",
    backgroundColor: "#fff",
    color: "#222"
  },
  fileInput: {
    width: "100%",
    padding: "12px 16px",
    border: "2px dashed #cbd5e0",
    borderRadius: "8px",
    fontSize: "14px",
    boxSizing: "border-box",
    backgroundColor: "#f7fafc",
    cursor: "pointer",
    transition: "all 0.2s ease-in-out",
    color: "#4a5568"
  },
  textarea: {
    width: "100%",
    minHeight: "120px",
    padding: "12px",
    fontSize: "16px",
    borderRadius: "5px",
    border: "1px solid #ccc",
    backgroundColor: "#fff",
    color: "#222"
  }
};

export default ApplicationPage;
