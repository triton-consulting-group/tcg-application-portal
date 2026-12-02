import axios from "axios";
import API_BASE_URL from "../../config/api";
import { getAdminAuthHeaders } from "../../config/adminAuth";

// Resolve the current user's token for each protected dashboard request.
const request = async (method, path, data, config = {}) => {
  const headers = await getAdminAuthHeaders();
  const url = `${API_BASE_URL}/api${path}`;
  const options = { ...config, headers };
  if (method === "get") return axios.get(url, options);
  if (method === "delete") return axios.delete(url, { ...options, ...(data ? { data } : {}) });
  return axios[method](url, data, options);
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
  updatePhone: (id, phoneNumber, cycle) => request("patch", `/applications/${id}/phone`, { phoneNumber }, scoped(cycle)),
  deleteApplication: (id, cycle) => request("delete", `/applications/${id}`, { confirmation: id }, scoped(cycle)),
  getGrade: (id, cycle) => request("get", `/grades/${id}/mine`, undefined, scoped(cycle)),
  saveGrade: (id, data, cycle) => request("put", `/grades/${id}`, data, scoped(cycle)),
  exportCaseGroups: (cycle) => request("get", "/case-groups/export", undefined, scoped(cycle, { responseType: "blob" })),
  exportPhase: (statuses, cycle) => request("get", "/applications/export-by-status", undefined, scoped(cycle, {
    params: { statuses }, responseType: "blob",
  })),
};

// Never fall back to exposing a stored private file reference.
export const getFileUrl = async (filePath) => {
  if (!filePath) return "";
  try {
    const response = await request("get", `/applications/file-url/${encodeURIComponent(filePath)}`);
    return response.data.url;
  } catch (error) {
    console.error("Error getting file URL:", error);
    return "";
  }
};

export default dashboardApi;
