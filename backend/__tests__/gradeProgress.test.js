const { summarizeGrades, roundForStatus, REQUIRED_GRADES } = require("../services/gradeProgress");
const vote = (evaluator, result) => ({ evaluator, result });
test("progress agrees with finalization's minimum evaluation requirement", () => {
  expect(REQUIRED_GRADES).toBe(1);
  expect(summarizeGrades([], {}).ungraded).toBe(true);
  expect(summarizeGrades([vote("one@ucsd.edu", "Pass")], {}).ungraded).toBe(false);
});
test("a grader cannot see other votes before recording their own", () => {
  expect(summarizeGrades([vote("other@ucsd.edu", "Fail")], { viewerEmail: "me@ucsd.edu" }))
    .toEqual({ gradeCount: 1, ungraded: false, myDecision: null });
});
test("the board sees split Pass/Fail decisions without an inferred outcome", () => {
  expect(summarizeGrades([vote("one@ucsd.edu", "Pass"), vote("two@ucsd.edu", "Fail")], { canSeeAll: true }))
    .toMatchObject({ counts: { Pass: 1, Fail: 1 }, split: true });
});
test("a grader's own result is matched case-insensitively", () => {
  expect(summarizeGrades([vote("me@ucsd.edu", "Pass")], { viewerEmail: "ME@ucsd.edu" }))
    .toMatchObject({ myDecision: "Pass", counts: { Pass: 1, Fail: 0 }, split: false });
});
test("only actual recruitment kinds are exposed", () => {
  expect(roundForStatus("Case Night - Yes")).toBe("case-night");
  expect(roundForStatus("Final Interview - Yes")).toBe("final-interview");
  expect(roundForStatus("Accepted")).toBeNull();
});
