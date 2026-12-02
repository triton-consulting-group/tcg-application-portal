// Inline styles for the Backups page, matching the rest of the admin portal
const button = {
  color: "white",
  border: "none",
  padding: "8px 16px",
  borderRadius: "4px",
  cursor: "pointer",
  fontSize: "14px",
};

export const styles = {
  page: { maxWidth: "1100px", margin: "0 auto", padding: "20px" },
  header: { display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "12px", marginBottom: "16px" },
  card: { background: "white", border: "1px solid #dee2e6", borderRadius: "8px", padding: "16px", marginBottom: "16px" },
  cardTitle: { margin: "0 0 12px", fontSize: "18px" },
  row: { display: "flex", gap: "12px", alignItems: "center", flexWrap: "wrap", marginBottom: "10px" },
  primary: { ...button, backgroundColor: "#007bff" },
  success: { ...button, backgroundColor: "#28a745" },
  danger: { ...button, backgroundColor: "#dc3545" },
  secondary: { ...button, backgroundColor: "#6c757d" },
  purple: { ...button, backgroundColor: "#6f42c1" },
  small: { padding: "4px 10px", fontSize: "13px" },
  disabled: { opacity: 0.6, cursor: "not-allowed" },
  input: {
    padding: "8px",
    border: "1px solid #ced4da",
    borderRadius: "4px",
    fontSize: "14px",
    backgroundColor: "white",
    color: "#212529",
  },
  table: { width: "100%", borderCollapse: "collapse", fontSize: "14px" },
  th: { textAlign: "left", padding: "8px", borderBottom: "2px solid #dee2e6", whiteSpace: "nowrap" },
  td: { padding: "8px", borderBottom: "1px solid #eee", verticalAlign: "top" },
  muted: { color: "#6c757d", fontSize: "13px" },
  error: { background: "#f8d7da", color: "#721c24", padding: "10px", borderRadius: "4px", marginBottom: "10px" },
  notice: { background: "#d4edda", color: "#155724", padding: "10px", borderRadius: "4px", marginBottom: "10px" },
  warning: { background: "#fff3cd", color: "#856404", padding: "10px", borderRadius: "4px", marginBottom: "10px" },
  badge: (color) => ({ background: color, color: "white", padding: "2px 8px", borderRadius: "10px", fontSize: "12px", whiteSpace: "nowrap" }),
};

export const btn = (variant, { small = false, disabled = false } = {}) => ({
  ...styles[variant],
  ...(small ? styles.small : {}),
  ...(disabled ? styles.disabled : {}),
});

export const STATUS_COLORS = {
  pending: "#6c757d",
  running: "#007bff",
  succeeded: "#28a745",
  failed: "#dc3545",
  canceled: "#adb5bd",
};

export const formatDateTime = (value) => (value ? new Date(value).toLocaleString() : "—");

export const formatBytes = (bytes) => {
  if (!bytes && bytes !== 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
};
