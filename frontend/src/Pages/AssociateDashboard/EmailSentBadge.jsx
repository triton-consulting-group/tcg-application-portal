import React from "react";

const EmailSentBadge = ({ app }) => app.confirmationEmailSent
  ? <span title={`Sent ${new Date(app.confirmationEmailSentAt).toLocaleString()}`} style={{ color: "#2f855a", fontSize: "12px", marginLeft: "6px" }}>✓ Email sent</span>
  : <span title={app.confirmationEmailError || "Not sent yet"} style={{ color: "#a0aec0", fontSize: "12px", marginLeft: "6px" }}>✉ Not sent</span>;

export default EmailSentBadge;
