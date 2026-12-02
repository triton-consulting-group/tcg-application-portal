const defaults = require("../../config/portalSettingsDefaults");

// Route unit tests replace persistence with one request snapshot. The separate
// replica-set suites exercise the real settings reads, writes and cycle scoping.
const values = () => ({ ...defaults, activeCycle: process.env.ACTIVE_RECRUITMENT_CYCLE || defaults.activeCycle });
module.exports = {
  loadSettings: (req, res, next) => { req.portalSettings = values(); next(); },
  readSettings: jest.fn(async () => ({ revision: 0, values: values() })),
  validate: jest.requireActual("../portalSettings").validate
};
