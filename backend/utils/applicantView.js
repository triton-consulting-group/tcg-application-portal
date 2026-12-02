// Fields an applicant may read back about their own application. Board-only data
// (comments, statusHistory) must never reach the applicant, so this is an allowlist:
// a field added to the model later stays hidden until someone adds it here.
const { isApplicationLocked } = require("./applicationStatus");
const APPLICANT_VISIBLE_FIELDS = Object.freeze([
  "_id", "email", "fullName", "phoneNumber", "studentYear", "major", "appliedBefore",
  "candidateType", "reason", "zombieAnswer", "additionalInfo", "caseNightPreferences",
  "resume", "transcript", "image", "cycle", "createdAt", "updatedAt",
]);

// Returns a plain object with only the applicant-visible fields of a Mongoose document or plain object.
// lockOptions ({ deadline, now }) lets canEdit reflect the application deadline too.
const toApplicantView = (application, lockOptions) => {
  if (!application) return application;
  const source = typeof application.toObject === "function" ? application.toObject() : application;
  const view = {};
  for (const field of APPLICANT_VISIBLE_FIELDS) {
    if (source[field] !== undefined) view[field] = source[field];
  }
  view.canEdit = !isApplicationLocked(source.status, lockOptions);
  return view;
};

module.exports = { APPLICANT_VISIBLE_FIELDS, toApplicantView };
