// Positive projection: new schema fields cannot accidentally enlarge the list
// or expose essays/history. MongoDB calculates previews/counts before transfer.
const summaryPipeline = (filter = {}) => [
  { $match: filter },
  { $sort: { createdAt: -1, _id: -1 } },
  { $project: {
    _id: 1, cycle: 1, email: 1, fullName: 1, phoneNumber: 1, studentYear: 1, major: 1,
    appliedBefore: 1, candidateType: 1, status: 1,
    resume: 1, transcript: 1, image: 1, createdAt: 1, updatedAt: 1,
    confirmationEmailSent: 1, confirmationEmailSentAt: 1, confirmationEmailError: 1,
    reasonPreview: { $substrCP: [{ $ifNull: ["$reason", ""] }, 0, 30] },
    reasonTruncated: { $gt: [{ $strLenCP: { $ifNull: ["$reason", ""] } }, 30] },
    commentCount: { $size: { $ifNull: ["$comments", []] } }
  } }
];

module.exports = { summaryPipeline };
