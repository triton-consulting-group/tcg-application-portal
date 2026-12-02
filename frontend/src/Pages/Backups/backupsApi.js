// Calls to the super-admin backups API (backend/routes/backups.js)
import axios from "axios";
import API_BASE_URL from "../../config/api";
import { getAdminAuthHeaders } from "../../config/adminAuth";

const BASE = `${API_BASE_URL}/api/admin/backups`;

const request = async (method, path, { data, responseType } = {}) => {
  const headers = await getAdminAuthHeaders();
  const response = await axios({ method, url: `${BASE}${path}`, data, headers, responseType });
  return response.data;
};

export const backupsApi = {
  status: () => request("get", "/status"),
  updateSettings: (changes) => request("put", "/settings", { data: changes }),
  jobs: () => request("get", "/jobs"),
  requestBackup: ({ runAt = null, note = "" } = {}) => request("post", "/jobs", { data: { runAt, note } }),
  cancelJob: (id) => request("delete", `/jobs/${id}`),
  list: () => request("get", "/"),
  download: (id) => request("get", `/${id}/download`, { responseType: "arraybuffer" }),
  // ids of any type go in the query string, as the key the backup uses
  live: (collection, id) => request("get", `/live/${encodeURIComponent(collection)}?id=${encodeURIComponent(id)}`),
  restore: (body) => request("post", "/restore", { data: body }),
  activity: () => request("get", "/activity"),
  // { records: [{ collection, recordId, previous: base64 | null }] }
  previous: (activityId) => request("get", `/activity/${activityId}/previous`),
  // `previous`: the decrypted earlier versions, one per restored record (null for re-created ones)
  undo: (activityId, previous) => request("post", `/activity/${activityId}/undo`, { data: { previous } }),
};

// The server's error text from an axios error (including arraybuffer responses), or `fallback`
export const errorText = (error, fallback) => {
  const data = error?.response?.data;
  if (!data) return fallback;
  if (data instanceof ArrayBuffer) {
    try {
      return JSON.parse(new TextDecoder().decode(data)).error || fallback;
    } catch {
      return fallback;
    }
  }
  return data.error || fallback;
};
