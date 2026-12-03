const mongoose = require("mongoose");
module.exports = mongoose.model("ApplicantFileCleanup", new mongoose.Schema({
  applicationId: { type: mongoose.Schema.Types.ObjectId, required: true, unique: true },
  cycle: { type: String, required: true },
  files: { type: [String], default: [] },
  attempts: { type: Number, default: 0 },
  processingUntil: Date,
  lastError: String
}, { timestamps: true }));
