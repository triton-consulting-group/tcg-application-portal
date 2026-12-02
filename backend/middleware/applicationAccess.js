const Room = require("../models/Room");
const Group = require("../models/Group");

// Existing admin accounts default to application access in the Admin schema.
const canReadAllApplications = admin => admin.role === "super_admin" || admin.permissions?.canViewApplications !== false;
async function assignedApplicationIds(admin, cycle) {
  if (!admin.permissions?.canGrade) return [];
  const scope = cycle ? { cycle } : {};
  const rooms = await Room.find({ ...scope, casers: admin.email.toLowerCase() }).select("_id").lean();
  const groups = await Group.find({ ...scope, roomId: { $in: rooms.map(room => room._id) } }).select("members.applicationId members.status").lean();
  return [...new Map(groups.flatMap(group => group.members.filter(member => member.status !== "Cancelled")
    .map(member => [String(member.applicationId), member.applicationId]))).values()];
}

// Runs after verified admin authentication and cycle selection. Graders whose
// general viewing permission was removed can read only their assigned applicants.
async function scopeApplicationRead(req, res, next) {
  try {
    if (canReadAllApplications(req.admin)) req.applicationReadFilter = {};
    else if (req.admin.permissions?.canGrade) req.applicationReadFilter = { _id: { $in: await assignedApplicationIds(req.admin, req.cycle) } };
    else return res.status(403).json({ error: "Application viewing permission is required." });
    next();
  } catch (error) { next(error); }
}
function requireApplicationExport(req, res, next) {
  if (!canReadAllApplications(req.admin)) return res.status(403).json({ error: "Application viewing permission is required to export applicant data." });
  next();
}

module.exports = { canReadAllApplications, assignedApplicationIds, scopeApplicationRead, requireApplicationExport };
