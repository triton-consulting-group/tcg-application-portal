import axios from "axios";
import { onAuthStateChanged } from "firebase/auth";
import { useCallback, useEffect, useRef, useState } from "react";
import API_BASE_URL from "../../config/api";
import { getAdminAuthHeaders } from "../../config/adminAuth";
import { auth } from "../Home/firebaseConfig";

export async function roomRequest(method, path, data) {
  const headers = await getAdminAuthHeaders();
  const result = await axios({ method, url: API_BASE_URL + "/api/rounds" + path, headers, data });
  return result.data;
}

export function displayError(err) {
  if (err?.response?.status === 403) return "You need board access to use this page.";
  if (err?.response?.status === 401 || err?.message === "Not signed in") return "Sign in to the portal to view this page.";
  return err?.response?.data?.error || err?.message || "Unable to load the schedule.";
}

export function useBoardData(path) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const sequence = useRef(0);
  const load = useCallback(async () => {
    const id = ++sequence.current;
    setError("");
    try {
      const next = await roomRequest("get", path);
      if (id === sequence.current) setData(next);
    } catch (err) {
      // Keep the last good data on a failed refresh, but clear it when access is lost or the record is gone.
      if (id !== sequence.current) return;
      setError(displayError(err));
      if ([401, 403, 404].includes(err?.response?.status)) setData(null);
    }
  }, [path]);
  useEffect(() => {
    setData(null);
    setError("");
    const invalidate = () => { ++sequence.current; };
    const stop = onAuthStateChanged(auth, user => {
      setData(null);
      if (user) load();
      else {
        invalidate();
        setError("Sign in to the portal to view this page.");
      }
    });
    return () => { stop(); invalidate(); };
  }, [load]);
  return { data, error, load };
}
