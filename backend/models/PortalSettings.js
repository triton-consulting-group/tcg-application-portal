const mongoose = require("mongoose");

// Portal configuration and the active cycle; historical records retain their cycle IDs.
module.exports = mongoose.model("PortalSettings", new mongoose.Schema({
  _id: { type: String, default: "portal" },
  revision: { type: Number, required: true },
  values: { type: mongoose.Schema.Types.Mixed, required: true },
  updatedBy: String
}, { timestamps: true, versionKey: false }));
