const mongoose = require("mongoose");

// A full copy of an application a super admin deleted, so a mistaken delete can be restored by hand
const DeletedApplicationSchema = new mongoose.Schema({
  application: { type: mongoose.Schema.Types.Mixed, required: true },
  caseGroupAssignments: { type: [mongoose.Schema.Types.Mixed], default: [] },
  deletedAt: { type: Date, default: Date.now },
  deletedBy: { type: String, required: true } // Admin email
});

module.exports = mongoose.model("DeletedApplication", DeletedApplicationSchema);
