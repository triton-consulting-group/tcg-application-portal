const express = require("express");
const mongoose = require("mongoose");
const Application = require("../models/Application");
const Evaluation = require("../models/Evaluation");
const Group = require("../models/Group");
const Room = require("../models/Room");
const RecruitmentRound = require("../models/RecruitmentRound");
const { requireAdminAuth } = require("../middleware/adminPermissions");
const { generalApiLimiter } = require("../middleware/rateLimiter");
const { loadSettings } = require("../services/portalSettings");
const { selectCycle } = require("../config/cycleConfig");
const { findRound, httpError } = require("../services/recruitmentRounds");
const { saveEvaluation } = require("../services/roundFinalization");
const { ROUNDS, DECISIONS, REQUIRED_GRADES, roundForStatus, summarizeGrades } = require("../services/gradeProgress");

const router = express.Router();
const board = req => req.admin.role === "super_admin";
router.use(requireAdminAuth, (req, res, next) => {
  if (!board(req) && !req.admin.permissions?.canGrade) return res.status(403).json({ error: "Grading permission is required." });
  next();
}, loadSettings, selectCycle, generalApiLimiter);
const handle = fn => async (req, res) => {
  res.set("Cache-Control", "no-store");
  try { await fn(req, res); } catch (error) {
    if (!error.status) console.error("Grading request failed:", error.code || error.name);
    res.status(error.status || 500).json({ error: error.status ? error.message : "Unable to load or save grading progress." });
  }
};

// Cache only shared source records. Room authorization and vote redaction run
// separately for every viewer, and each cycle has an independent cache entry.
const snapshots = new Map();
const loadSnapshot = async cycle => {
  const rounds = await RecruitmentRound.find({ cycle }).select("kind status").lean();
  const roundIds = rounds.map(r => r._id);
  const groups = await Group.find({ cycle, roundId: { $in: roundIds } }).select("roundId roomId members").lean();
  const ids = groups.flatMap(g => g.members.filter(m => m.status !== "Cancelled").map(m => m.applicationId));
  const [applications, evaluations, rooms] = await Promise.all([
    Application.find({ cycle, _id: { $in: ids } }).select("fullName candidateType status").sort({ fullName: 1 }).lean(),
    Evaluation.find({ cycle, roundId: { $in: roundIds } }).select("applicationId roundId groupId evaluator result").lean(),
    Room.find({ cycle, roundId: { $in: roundIds } }).select("casters").lean()
  ]);
  return { generatedAt: new Date().toISOString(), rounds, groups, applications, evaluations, rooms };
};
const getSnapshot = cycle => {
  const previous = snapshots.get(cycle);
  if (previous && Date.now() < previous.expiresAt) return previous.promise;
  for (const [key, entry] of snapshots) if (entry.expiresAt < Date.now()) snapshots.delete(key);
  const entry = { promise: loadSnapshot(cycle), expiresAt: Infinity };
  snapshots.set(cycle, entry);
  entry.promise.then(() => { entry.expiresAt = Date.now() + 5000; }, () => { if (snapshots.get(cycle) === entry) snapshots.delete(cycle); });
  return entry.promise;
};

router.get("/progress", handle(async (req, res) => {
  const source = await getSnapshot(req.cycle);
  const viewerEmail = req.verifiedEmail.toLowerCase();
  const canSeeAll = board(req);
  const assigned = new Set(source.rooms.filter(r => r.casers.includes(viewerEmail)).map(r => String(r._id)));
  const applicants = [];
  for (const group of source.groups) {
    if (!canSeeAll && !assigned.has(String(group.roomId))) continue;
    const round = source.rounds.find(r => String(r._id) === String(group.roundId));
    if (!round) continue;
    for (const member of group.members.filter(m => m.status !== "Cancelled")) {
      const app = source.applications.find(a => String(a._id) === String(member.applicationId));
      if (!app) continue;
      const votes = source.evaluations.filter(e => String(e.applicationId) === String(app._id) && String(e.roundId) === String(round._id) && String(e.groupId) === String(group._id));
      applicants.push({ applicationId: app._id, fullName: app.fullName, candidateType: app.candidateType,
        round: round.kind, roundId: round._id, groupId: group._id, locked: round.status === "finalized",
        ...summarizeGrades(votes, { viewerEmail, canSeeAll }) });
    }
  }
  applicants.sort((a, b) => a.fullName.localeCompare(b.fullName));
  const rounds = Object.fromEntries(ROUNDS.map(kind => {
    const rows = applicants.filter(a => a.round === kind);
    return [kind, { total: rows.length, graded: rows.filter(a => !a.ungraded).length,
      ungraded: rows.filter(a => a.ungraded).length, split: rows.filter(a => a.split).length }];
  }));
  res.json({ cycle: req.cycle, requiredGrades: REQUIRED_GRADES, canSeeAll,
    generatedAt: source.generatedAt, rounds, applicants });
}));

const application = async req => {
  const id = req.params.applicationId;
  const app = mongoose.isValidObjectId(id) && await Application.findOne({ _id: id, cycle: req.cycle }).select("status").lean();
  if (!app) throw httpError(404, "Application not found in this cycle.");
  return app;
};
router.get("/:applicationId/mine", handle(async (req, res) => {
  const app = await application(req);
  const kind = req.query.round || roundForStatus(app.status);
  if (!kind) return res.json({ round: null, decision: null });
  if (!ROUNDS.includes(kind)) throw httpError(400, "Unknown round kind.");
  const round = await findRound(req.cycle, kind);
  if (!round) return res.json({ round: kind, decision: null });
  const group = await Group.findOne({ cycle: req.cycle, roundId: round._id, "members.applicationId": app._id }).lean();
  if (!group) throw httpError(404, "Applicant is not assigned to this round.");
  if (!board(req) && (!group.roomId || !await Room.exists({ _id: group.roomId, roundId: round._id, cycle: req.cycle, casers: req.verifiedEmail.toLowerCase() }))) {
    throw httpError(403, "You can grade applicants in your assigned room only.");
  }
  const own = await Evaluation.findOne({ cycle: req.cycle, roundId: round._id,
    applicationId: app._id, evaluator: req.verifiedEmail.toLowerCase() }).select("result locked").lean();
  res.json({ round: kind, decision: own?.result || null, locked: round.status === "finalized" || !!own?.locked });
}));
router.put("/:applicationId", handle(async (req, res) => {
  if (!req.verifiedUid) throw httpError(401, "Grading requires a verified account ID.");
  if (!DECISIONS.includes(req.body.decision) || !ROUNDS.includes(req.body.round)) throw httpError(400, "Choose Pass or Fail and a recruitment round.");
  const app = await application(req);
  const round = await findRound(req.cycle, req.body.round);
  if (!round) throw httpError(404, "Round not found.");
  if (roundForStatus(app.status) !== round.kind) throw httpError(409, "This applicant's status changed. Reopen their round before grading.");
  const saved = await saveEvaluation(round, { applicationId: String(app._id), result: req.body.decision, notes: req.body.notes },
    req.verifiedEmail, { assignedRoomOnly: !board(req), actorUid: req.verifiedUid });
  snapshots.delete(req.cycle);
  res.json({ round: round.kind, decision: saved.result, locked: !!saved.locked });
}));

module.exports = router;
