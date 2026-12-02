const { interviewTimeLabel, applicantSchedule, saveInterviewSlots } = require("../services/interviewSchedule");
const Application = require("../models/Application");
const Group = require("../models/Group");
const Room = require("../models/Room");
const RecruitmentRound = require("../models/RecruitmentRound");

afterEach(() => jest.restoreAllMocks());

test.each(["2030-02-29T10:15", "2030-02-15", "2030-02-15T24:00", "", null])("rejects invalid date or time %p", slot => {
  expect(() => interviewTimeLabel(slot)).toThrow(/date and time/);
});
test("formats a date without using the server's time zone", () => {
  expect(interviewTimeLabel("2032-02-29T00:05")).toBe("2032-02-29 at 00:05 Pacific");
});
test("rejects duplicate applicant entries before changing any schedule", async () => {
  const entry = { id: "123456789012345678901234", slot: "2030-02-15T14:30" };
  await expect(saveInterviewSlots("2030-fall", [entry, entry], "board@example.test")).rejects.toMatchObject({ status: 400 });
});
const query = rows => ({ select: () => ({ lean: async () => rows }) });
test("projects the schedule to the applicant's room, time and group and discards mismatched rooms", async () => {
  const cycle = "2030-fall";
  jest.spyOn(Application, "findOne").mockReturnValue(query({ _id: "a" }));
  jest.spyOn(RecruitmentRound, "find").mockReturnValue(query([{ _id: "cn", kind: "case-night" }, { _id: "fi", kind: "final-interview" }]));
  jest.spyOn(Group, "find").mockReturnValue(query([
    { roundId: "cn", roomId: "r1", groupId: "T-A-1", timeSlot: "A", timeSlotDisplay: "3 PM", notes: "internal" },
    { roundId: "fi", roomId: "r2", timeSlot: "B", timeSlotDisplay: "4 PM" }
  ]));
  jest.spyOn(Room, "find").mockReturnValue(query([
    { _id: "r1", roundId: "cn", timeSlot: "A", location: "Main", name: "One", notes: "internal" },
    { _id: "r2", roundId: "other", timeSlot: "B", location: "Other", name: "Two" }
  ]));
  expect(await applicantSchedule(cycle, "Applicant@Example.Test")).toEqual([
    { kind: "case-night", when: "3 PM", group: "T-A-1", room: "One", location: "Main" }
  ]);
  expect(Application.findOne).toHaveBeenCalledWith({ cycle, email: "applicant@example.test" });
  expect(Group.find.mock.calls[0][0].members.$elemMatch).toEqual({ applicationId: "a", status: { $ne: "Cancelled" } });
  expect(RecruitmentRound.find.mock.calls[0][0].$or).toEqual([{ status: "published" }, { status: "finalized", publishedAt: { $type: "date" } }]);
});
