const Admin = require("../models/Admin");
const Application = require("../models/Application");
const { getVerifiedEmail } = require("./adminPermissions");
const { canReadAllApplications, assignedApplicationIds } = require("./applicationAccess");

const FILE_FIELDS = ["resume", "transcript", "image"];

// Reduces a stored file reference (full S3 URL, bare key, or /uploads path) to the key that gets signed
const toFileKey = (value) => {
  if (!value || typeof value !== "string") return "";
  if (value.includes("amazonaws.com/")) {
    try { return value.split("amazonaws.com/")[1].replace(/^\/+/, "").split("/").map(decodeURIComponent).join("/"); }
    catch { return ""; }
  }
  return value.replace(/^\/+/, "");
};

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Allows active admins, or the applicant whose own application references the requested file
const requireFileAccess = async (req, res, next) => {
  try {
    const email = await getVerifiedEmail(req, res);
    if (!email) {
      return res.status(401).json({ error: "❌ Invalid or missing authentication" });
    }
    req.verifiedEmail = email; // used by the per-user rate limiter

    const key = toFileKey(req.params[0]);
    if (!key) {
      return res.status(400).json({ error: "❌ File path is required." });
    }

    const admin = await Admin.findOne({ email, isActive: true });
    if (admin && canReadAllApplications(admin)) {
      req.admin = admin;
      req.isAdmin = true;
      req.fileKey = key;
      return next();
    }

    // Applicants may have typed their email with different casing than Firebase reports
    const owner = { email: new RegExp(`^${escapeRegex(email)}$`, "i") };
    const assigned = admin ? await assignedApplicationIds(admin) : [];
    const applications = await Application.find(
      assigned.length ? { $or: [owner, { _id: { $in: assigned } }] } : owner,
      FILE_FIELDS.join(" ")
    ).lean();

    const ownsFile = applications.some((app) =>
      FILE_FIELDS.some((field) => app[field] && toFileKey(app[field]) === key)
    );
    if (!ownsFile) {
      // Same response whether the file is missing or belongs to someone else
      return res.status(403).json({ error: "❌ You can only access your own files." });
    }

    req.fileKey = key;
    next();
  } catch (error) {
    console.error("❌ Error checking file access:", error);
    res.status(500).json({ error: "❌ Failed to verify file access" });
  }
};

module.exports = { toFileKey, requireFileAccess };
