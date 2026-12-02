// Applicants can edit only while the application is Under Review (the default status)
// and the application deadline, if one is set, has not passed. Locking on any other status
// means a decision never shows up early as a lost Edit button.
const EDITABLE_STATUS = "Under Review";

const isDeadlinePassed = (deadline, now = new Date()) =>
  deadline instanceof Date && !isNaN(deadline.getTime()) && now > deadline;

// A record saved before statuses existed has none; treat it as Under Review, as the schema default does.
const isEditableStatus = (status) => status == null || status === EDITABLE_STATUS;

// Database filter matching the same statuses (null also matches a missing field).
const EDITABLE_STATUS_FILTER = { $in: [EDITABLE_STATUS, null] };

const isApplicationLocked = (status, { deadline = null, now = new Date() } = {}) =>
  !isEditableStatus(status) || isDeadlinePassed(deadline, now);

module.exports = { EDITABLE_STATUS, EDITABLE_STATUS_FILTER, isEditableStatus, isDeadlinePassed, isApplicationLocked };
