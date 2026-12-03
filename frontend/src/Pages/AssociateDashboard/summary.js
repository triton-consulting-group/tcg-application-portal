const fields = ["_id", "cycle", "email", "fullName", "phoneNumber", "studentYear", "major", "appliedBefore",
  "candidateType", "status", "resume", "transcript", "image", "createdAt", "updatedAt", "confirmationEmailSent", "confirmationEmailSentAt", "confirmationEmailError"];

// Mutation/detail responses contain full records. Project them before putting
// them in the list so one edit cannot undo lightweight loading.
export const toApplicationSummary = application => {
  const summary = Object.fromEntries(fields.filter(key => key in application).map(key => [key, application[key]]));
  const reason = Array.from(application.reason || ""); // Matches MongoDB's code-point substring.
  return { ...summary,
    reasonPreview: application.reasonPreview ?? reason.slice(0, 30).join(""),
    reasonTruncated: application.reasonTruncated ?? reason.length > 30,
    commentCount: application.commentCount ?? application.comments?.length ?? 0
  };
};

export const replaceSummary = (applications, updated) => applications.map(application =>
  application._id === updated._id ? { ...application, ...toApplicationSummary(updated) } : application
);
