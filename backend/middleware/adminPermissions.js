const Admin = require('../models/Admin');
const { markExpiredToken } = require('./tokenExpiry');
const { getFirebaseAuth } = require('../config/firebaseAdmin');

// Returns the decoded Firebase token for a verified email.
const getVerifiedIdentity = async (req, res) => {
  const header = req.headers['authorization'] || '';
  if (!header.startsWith('Bearer ')) {
    return null;
  }

  let decoded;
  try {
    decoded = await getFirebaseAuth().verifyIdToken(header.slice('Bearer '.length));
  } catch (verifyError) {
    markExpiredToken(res, verifyError);
    return null;
  }

  return decoded.email && decoded.email_verified ? decoded : null;
};

const getVerifiedEmail = async (req, res) => (await getVerifiedIdentity(req, res))?.email ?? null;

// Middleware to verify the caller is an active admin (Firebase ID token)
const requireAdminAuth = async (req, res, next) => {
  try {
    const identity = await getVerifiedIdentity(req, res);
    if (!identity) {
      return res.status(401).json({ error: "❌ Invalid or missing authentication" });
    }

    const { email, uid } = identity;
    req.verifiedUid = uid;
    req.verifiedEmail = email; // used by the per-user rate limiter
    const admin = await Admin.findOne({ email, isActive: true });
    if (!admin) {
      return res.status(403).json({ error: "❌ Admin not found or inactive" });
    }

    req.admin = admin;
    req.isAdmin = true;
    next();
  } catch (error) {
    console.error("❌ Error checking admin authentication:", error);
    res.status(500).json({ error: "❌ Failed to verify authentication" });
  }
};

// Middleware to check the verified admin (from requireAdminAuth) has a specific permission
const checkAdminPermission = (permission) => {
  return (req, res, next) =>
    requireAdminAuth(req, res, () => {
      // Super admins have all permissions, regular admins need explicit permission
      if (req.admin.role !== "super_admin" && !req.admin.permissions?.[permission]) {
        return res.status(403).json({
          error: `❌ Permission denied. You need ${permission} permission to perform this action.`,
          requiredPermission: permission,
          adminRole: req.admin.role
        });
      }
      next();
    });
};

// Specific permission checkers
const requireStatusChangePermission = checkAdminPermission('canChangeStatus');
const requireCommentPermission = checkAdminPermission('canAddComments');
const requireDeleteCommentPermission = checkAdminPermission('canDeleteComments');
const requireDragDropPermission =checkAdminPermission('canDragDrop');
const requireApplicationEditPermission = checkAdminPermission('canEditApplications');

// Use after requireAdminAuth: only super admins get through, others get `message`
const superAdminOnly = (message) => (req, res, next) => {
  if (req.admin?.role !== "super_admin") {
    return res.status(403).json({ error: `❌ ${message}` });
  }
  next();
};

const requireSuperAdmin = superAdminOnly("Only super admins can change case groups.");

module.exports = {
  checkAdminPermission,
  getVerifiedEmail,
  requireAdminAuth,
  requireStatusChangePermission,
  requireCommentPermission,
  requireDeleteCommentPermission,
  requireDragDropPermission,
  requireApplicationEditPermission,
  requireSuperAdmin,
  superAdminOnly
};
