const express = require("express");
const mongoose = require("mongoose");
const RecruitmentRound = require("../models/RecruitmentRound");
const { requireAdminAuth, requireSuperAdmin } = require("../middleware/adminPermissions");
const { requireApplicationExport } = require("../middleware/applicationAccess");
const { recordAudit } = require("../services/auditLog");
const roundExports = require("../services/roundExports");

// CSV exports of one round's rooms, groups, schedule and results (G-16)
const router = express.Router();

// Same check as loadRound in routes/roundRooms.js (not exported there)
const loadRound = async (req, res, next) => {
  const id = req.params.roundId;
  try {
    req.round = mongoose.isObjectIdOrHexString(id) && await RecruitmentRound.findById(id);
    if (!req.round) return res.status(404).json({ error: "Round not found." });
    next();
  } catch (err) { next(err); }
};

// Same as csvCell in routes/caseGroups.js: quotes every cell and keeps spreadsheets from running formulas
const csvCell = (value) => {
  let text = String(value ?? "");
  if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;
  return `"${text.replace(/"/g, '""')}"`;
};

// The audit log only accepts its listed actions, so exports reuse the closest ones; target names the export
const sendExport = (name, build, action) => async (req, res) => {
  try {
    const { columns, rows } = await build(req.round);
    if (!rows.length) return res.status(404).json({ error: "Nothing to export yet." });
    await recordAudit({ action, actor: req.verifiedEmail, target: `${req.round.cycle}/${req.round.kind}/${name}`,
      cycle: req.round.cycle, roundId: req.round._id, count: rows.length });
    res.setHeader("Content-Type", "text/csv");
    res.setHeader("Content-Disposition", `attachment; filename="${name}-${req.round.cycle}-${req.round.kind}.csv"`);
    res.send([columns, ...rows].map((row) => row.map(csvCell).join(",")).join("\n"));
  } catch (error) {
    console.error("Round export failed:", error);
    res.status(500).json({ error: "Unable to export this round." });
  }
};

router.get("/:roundId/exports/rooms", requireAdminAuth, requireApplicationExport, loadRound, sendExport("rooms", roundExports.roomRows, "groups.exported"));
router.get("/:roundId/exports/groups", requireAdminAuth, requireApplicationExport, loadRound, sendExport("groups", roundExports.groupRows, "groups.exported"));
router.get("/:roundId/exports/schedule", requireAdminAuth, requireApplicationExport, loadRound, sendExport("schedule", roundExports.scheduleRows, "groups.exported"));
router.get("/:roundId/exports/results", requireAdminAuth, requireSuperAdmin, requireApplicationExport, loadRound,
  sendExport("results", roundExports.resultRows, "applications.exported"));

module.exports = router;
