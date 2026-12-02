// The progress board summarizes the same evaluations used by finalization.
const ROUNDS = ["case-night", "final-interview"];
const DECISIONS = ["Pass", "Fail"];
const REQUIRED_GRADES = 1; // Matches roundFinalization: every applicant needs an evaluation.
const roundForStatus = status => ({ "Case Night - Yes": "case-night", "Final Interview - Yes": "final-interview" })[status] || null;

function summarizeGrades(evaluations, { viewerEmail, canSeeAll = false } = {}) {
  const votes = evaluations.filter(e => DECISIONS.includes(e.result));
  const mine = votes.find(e => e.evaluator.toLowerCase() === (viewerEmail || "").toLowerCase());
  const summary = { gradeCount: votes.length, ungraded: !votes.length, myDecision: mine?.result || null };
  if (!canSeeAll && !mine) return summary;
  const counts = { Pass: 0, Fail: 0 };
  votes.forEach(e => counts[e.result]++);
  return { ...summary, counts, split: counts.Pass > 0 && counts.Fail > 0 };
}

module.exports = { ROUNDS, DECISIONS, REQUIRED_GRADES, roundForStatus, summarizeGrades };
