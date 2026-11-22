// Super-admin page for database backups: schedule, list, decrypt in the browser, search and restore.
// The private key and decrypted data live only in this page's memory: they're cleared on Lock,
// after 15 minutes without activity, and when leaving the page. They are never sent to the server.
import React, { useCallback, useEffect, useRef, useState } from "react";
import axios from "axios";
import { onAuthStateChanged } from "firebase/auth";
import { auth } from "../Home/firebaseConfig";
import API_BASE_URL from "../../config/api";
import { getAdminAuthHeaders } from "../../config/adminAuth";
import "../associatePage.css";
import { styles, btn } from "./backupStyles";
import ScheduleTab from "./ScheduleTab";
import BackupListTab from "./BackupListTab";
import BrowseRestoreTab from "./BrowseRestoreTab";
import ActivityTab from "./ActivityTab";

const IDLE_LOCK_MS = 15 * 60 * 1000;
const TABS = ["Schedule", "Backups", "Browse & restore", "Activity"];

const BackupsPage = () => {
  const [access, setAccess] = useState("checking"); // checking | allowed | denied | signed-out
  const [tab, setTab] = useState(0);
  // Unlocked backup: { backup, identity, payload } or null
  const [unlocked, setUnlocked] = useState(null);
  // The backup chosen with "Open" on the Backups tab
  const [openBackup, setOpenBackup] = useState(null);
  const idleTimer = useRef(null);

  const lock = useCallback(() => setUnlocked(null), []);

  useEffect(
    () =>
      onAuthStateChanged(auth, async (user) => {
        if (!user) return setAccess("signed-out");
        try {
          const headers = await getAdminAuthHeaders();
          const { data } = await axios.post(`${API_BASE_URL}/api/admin/check`, { email: user.email }, { headers });
          setAccess(data.isAdmin && data.admin?.role === "super_admin" ? "allowed" : "denied");
        } catch {
          setAccess("denied");
        }
      }),
    []
  );

  // Lock automatically after a period without activity while a backup is unlocked
  useEffect(() => {
    if (!unlocked) return undefined;
    const reset = () => {
      clearTimeout(idleTimer.current);
      idleTimer.current = setTimeout(lock, IDLE_LOCK_MS);
    };
    const events = ["mousemove", "keydown", "click", "scroll"];
    events.forEach((e) => window.addEventListener(e, reset));
    reset();
    return () => {
      clearTimeout(idleTimer.current);
      events.forEach((e) => window.removeEventListener(e, reset));
    };
  }, [unlocked, lock]);

  if (access === "checking") return <p style={styles.page}>Checking access...</p>;
  if (access === "signed-out") return <p style={{ ...styles.page, color: "red" }}>Please sign in as an admin first.</p>;
  if (access === "denied") {
    return <p style={{ ...styles.page, color: "red" }}>Access denied. Only super admins can manage backups.</p>;
  }

  const tabContent = [
    <ScheduleTab key="schedule" />,
    <BackupListTab
      key="list"
      openId={openBackup?._id}
      onOpen={(backup) => {
        setOpenBackup(backup);
        setTab(2);
      }}
    />,
    <BrowseRestoreTab key="browse" backup={openBackup} unlocked={unlocked} onUnlocked={setUnlocked} />,
    <ActivityTab key="activity" unlocked={unlocked} />,
  ];

  return (
    <div style={styles.page}>
      <div style={styles.header}>
        <h1 style={{ margin: 0 }}>Database Backups</h1>
        <div style={styles.row}>
          {unlocked && (
            <button style={btn("secondary")} onClick={lock}>
              🔒 Lock backup
            </button>
          )}
          <button style={btn("primary")} onClick={() => (window.location.href = "/associate")}>
            Back to Associate Page
          </button>
        </div>
      </div>
      <div className="tab-container">
        <div className="tabs" role="tablist">
          {TABS.map((label, i) => (
            <button key={label} role="tab" aria-selected={tab === i} className={tab === i ? "active" : ""} onClick={() => setTab(i)}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <div role="tabpanel">{tabContent[tab]}</div>
    </div>
  );
};

export default BackupsPage;
