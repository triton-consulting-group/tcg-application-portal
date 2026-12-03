import { toApplicationSummary, replaceSummary } from "./summary";

test("full responses become bounded summaries without essays, comments or history", () => {
  const full = { _id: "A", fullName: "Applicant", reason: "😀".repeat(40), comments: [{ comment: "Private" }],
    statusHistory: [{ status: "Accepted" }], additionalInfo: "Long text", zombieAnswer: "Answer", privateFutureField: "Secret" };
  const summary = toApplicationSummary(full);
  expect(summary).toEqual({ _id: "A", fullName: "Applicant", reasonPreview: "😀".repeat(30), reasonTruncated: true, commentCount: 1 });
  expect(replaceSummary([{ _id: "A" }], full)[0]).toEqual(summary);
});
test("legacy nulls and existing summary fields are preserved safely", () => {
  expect(toApplicationSummary({ _id: "A", reason: null, comments: null })).toMatchObject({ reasonPreview: "", reasonTruncated: false, commentCount: 0 });
  const summary = { _id: "A", reasonPreview: "Preview", reasonTruncated: true, commentCount: 12 };
  expect(toApplicationSummary(summary)).toEqual(summary);
});
