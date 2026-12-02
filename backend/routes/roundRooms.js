const express = require("express");
const mongoose = require("mongoose");
const RecruitmentRound = require("../models/RecruitmentRound");
const Room = require("../models/Room");
const { requireAdminAuth, requireSuperAdmin } = require("../middleware/adminPermissions");
const { selectCycle } = require("../config/cycleConfig");
const { loadSettings } = require("../services/portalSettings");
const { withRoundTransaction, ensureRound, httpError } = require("../services/recruitmentRounds");
const rooms = require("../services/roomBoard");

const router = express.Router();

const handle = fn => async (req, res) => {
  try {
    const value = await fn(req);
    res.status(req.method === "POST" && req.path.endsWith("/rooms") ? 201 : 200).json(value);
  } catch (error) {
    if (error.code === 11000) return res.status(409).json({ error: "This room already exists in this time slot." });
    if (error.name === "CastError") return res.status(400).json({ error: "Invalid room or group ID." });
    if (!error.status) console.error("Room scheduling request failed:", error);
    res.status(error.status || 500).json({ error: error.status ? error.message : "Unable to load or update the room schedule.",
      ...(error.warnings ? { warnings: error.warnings } : {}) });
  }
};

router.get("/", requireAdminAuth, loadSettings, selectCycle, handle(req => RecruitmentRound.find({ cycle: req.cycle }).select("name kind status").sort({ kind: 1 }).lean()));
router.post("/case-night", requireAdminAuth, requireSuperAdmin, loadSettings, selectCycle, handle(req => ensureRound(req.cycle)));
const loadRound = async (req, res, next) => {
  const id = req.params.roundId;
  try {
    req.round = mongoose.isObjectIdOrHexString(id) && await RecruitmentRound.findById(id);
    if (!req.round) return res.status(404).json({ error: "Round not found." });
    next();
  } catch (err) {
    console.error("Round lookup failed:", err);
    res.status(500).json({ error: "Unable to load or update the room schedule." });
  }
};

const write = fn => [requireAdminAuth, requireSuperAdmin, loadSettings, loadRound, handle(req => withRoundTransaction(req.round._id,
  (round, session) => fn(round, session, req.verifiedEmail, req)))];
router.get("/:roundId/rooms", requireAdminAuth, loadSettings, loadRound, handle(req => rooms.board(req.round, req.admin, req.portalSettings.caseNight)));
router.post("/:roundId/rooms", ...write((round, session, by, req) => rooms.saveRoom(round, session, by, req.body, undefined, req.portalSettings.caseNight)));
router.patch("/:roundId/rooms/:roomId", ...write((round, session, by, req) => rooms.saveRoom(round, session, by, req.body, req.params.roomId, req.portalSettings.caseNight)));
router.delete("/:roundId/rooms/:roomId", ...write((round, session, by, req) => rooms.deleteRoom(round, session, by, req.params.roomId)));
router.put("/:roundId/rooms/:roomId/casers", ...write((round, session, by, req) => rooms.assignCasers(round, session, by, req.params.roomId, req.body, req.portalSettings.caseNight)));
router.get("/:roundId/my-rooms", requireAdminAuth, loadRound, handle(req => Room.find({ roundId: req.round._id, cycle: req.round.cycle,
  casers: req.verifiedEmail.toLowerCase() }).sort({ timeSlot: 1, location: 1 }).lean()));
router.put("/:roundId/groups/:groupId/room", ...write((round, session, by, req) => {
  if (req.body.roomId !== null && !mongoose.isObjectIdOrHexString(req.body.roomId)) throw httpError(400, "Choose a room or clear the placement.");
  return rooms.placeGroup(round, session, by, req.params.groupId, req.body);
}));
router.get("/:roundId/auto-placement", requireAdminAuth, requireSuperAdmin, loadRound, handle(req => rooms.autoPlacement(req.round, null)));
router.post("/:roundId/auto-placement", ...write((round, session, by, req) => rooms.autoPlacement(round, session, by, req.body.fingerprint)));
router.get("/:roundId/groups/:groupId", requireAdminAuth, loadRound, handle(req => rooms.groupDetail(req.round, req.params.groupId, req.admin, req.verifiedEmail)));
router.patch("/:roundId/groups/:groupId", ...write((round, session, by, req) => rooms.updateNotes(round, session, by, req.params.groupId, req.body.notes)));
module.exports = router;
