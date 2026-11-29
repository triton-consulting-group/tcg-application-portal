import axios from "axios";
import API_BASE_URL from "../../config/api";
import { getAdminAuthHeaders } from "../../config/adminAuth";

// Resolve the current user's token for each protected dashboard request.
const request = async (method, path, data, config = {}) => {
  const headers = await getAdminAuthHeaders();
  const url = `${API_BASE_URL}/api${path}`;
  const options = { ...config, headers };
  return method === "get" || method === "delete"
    ? axios[method](url, options)
    : axios[method](url, data, options);
};
const scoped = (cycle, config = {}) => cycle ? { ...config, params: { ...config.params, cycle } } : config;

const dashboardApi = {
  checkAdmin: (email) => request("post", "/admin/check", { email }),
  getCycles: () => request("get", "/applications/cycles"),
  getApplications: (cycle) => request("get", "/applications/summaries", undefined, scoped(cycle)),
  getApplication: (id, signal, cycle) => request("get", `/applications/${encodeURIComponent(id)}`, undefined, scoped(cycle, { signal })),
  // This configuration endpoint is public in the existing application.
  getCaseNightConfig: () => axios.get(`${API_BASE_URL}/api/applications/case-night-config`),
  updateApplication: (id, data, cycle) => request("put", `/applications/${id}`, data, scoped(cycle)),
  addComment: (id, comment, cycle) => request("post", `/applications/${id}/comment`, { comment }, scoped(cycle)),
  deleteComment: (id, commentId, cycle) => request("delete", `/applications/${id}/comments/${commentId}`, undefined, scoped(cycle)),
  exportCaseGroups: () => request("get", "/case-groups/export", undefined, { responseType: "blob" }),
  exportPhase: (statuses) => request("get", "/applications/export-by-status", undefined, {
    params: { statuses }, responseType: "blob",
  }),
};

// Preserve the existing fallback when a signed file URL cannot be obtained.
export const getFileUrl = async (filePath) => {
  if (!filePath) return "";
  try {
    const response = await request("get", `/applications/file-url/${encodeURIComponent(filePath)}`);
    return response.data.url;
  } catch (error) {
    console.error("Error getting file URL:", error);
    return filePath;
  }
};

export default dashboardApi;
