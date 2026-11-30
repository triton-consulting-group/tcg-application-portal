// What a test caser decides for an applicant, worked out from the ID so k6/grading.js and
// check-grades.js agree. About 1 in 8 grades is saved wrong first and then corrected.
// k6/grading.js has the same rule (k6 can't load Node modules); change both together.
module.exports = (applicationId) => {
  const n = parseInt(applicationId.slice(-4), 16);
  const final = n % 3 === 0 ? "Fail" : "Pass";
  const corrected = n % 8 === 0;
  return { final, corrected, first: corrected ? (final === "Pass" ? "Fail" : "Pass") : final };
};
