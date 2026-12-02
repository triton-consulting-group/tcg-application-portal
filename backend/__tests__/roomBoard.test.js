const service = require("../services/roomBoard");
const Room = require("../models/Room");
const Group = require("../models/Group");
const Admin = require("../models/Admin");
const CaseGroupEditLog = require("../models/CaseGroupEditLog");
const round = { _id: "round", kind: "case-night", cycle: "test" };
const setupRoom = attrs => ({ _id: "r1", timeSlot: "A", location: "Hall", capacity: 1, casers: [], save: jest.fn(), ...attrs });
const setupGroup = attrs => ({ _id: "g1", groupId: "Tech-A-1", timeSlot: "A", roomId: null, save: jest.fn(), ...attrs });
const by = "board@example.test";
const session = {};
const lean = rows => ({ session: () => ({ lean: async () => rows }) });
const adminRows = rows => ({ collation: () => ({ select: () => lean(rows) }) });
const noGroups = () => jest.spyOn(Group, "find").mockReturnValue({ select: () => ({ sort: () => lean([]) }) });
afterEach(() => jest.restoreAllMocks());

test.each([{ capacity: 0 }, { capacity: 2.5 }, { timeSlot: "bad" }, { location: "  " }])("validates room attributes %p", invalid => {
  expect(() => service.roomFields({ location: "A", capacity: 1, timeSlot: "A", ...invalid }, { A: "First" })).toThrow();
});
test("capacity counts groups and auto-placement only fills free matching slots", () => {
  const rooms = [setupRoom({ capacity: 2 }), setupRoom({ _id: "r2", timeSlot: "B" })];
  const groups = [setupGroup({ _id: "placed", roomId: "r1" }), setupGroup(), setupGroup({ _id: "g2", groupId: "Other" }),
    setupGroup({ _id: "g3", groupId: "Different", timeSlot: "B" })];
  const plan = service.placementPlan(rooms, groups);
  expect(plan.placements.map(p => [p.groupId, p.roomId])).toEqual([["g1", "r1"], ["g3", "r2"]]);
  expect(plan.remaining).toEqual(["Other"]);
  expect(service.placementPlan(rooms, groups).fingerprint).toBe(plan.fingerprint);
});
test("occupied room lists the blocking people and groups", async () => {
  jest.spyOn(Room, "findOne").mockReturnValue({ session: async () => setupRoom({ casers: ["caser@example.test"] }) });
  jest.spyOn(Group, "find").mockReturnValue({ select: () => lean([setupGroup()]) });
  await expect(service.deleteRoom(round, session, by, "r1")).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/Tech-A-1, caser@example.test/) });
});
test("assignment rejects an inactive caser", async () => {
  jest.spyOn(Room, "findOne").mockReturnValue({ session: async () => setupRoom() });
  jest.spyOn(Admin, "find").mockReturnValue(adminRows([{ email: by, name: "Gone", isActive: false }]));
  await expect(service.assignCasers(round, session, by, "r1", { casers: [by] })).rejects.toMatchObject({ status: 400 });
});
test("caser overlaps warn only in the same slot, and confirmation permits the assignment", async () => {
  const selected = setupRoom({});
  jest.spyOn(Room, "findOne").mockReturnValue({ session: async () => selected });
  jest.spyOn(Admin, "find").mockReturnValue(adminRows([{ email: by, name: "Caser", isActive: true }]));
  noGroups();
  const booked = [setupRoom({ _id: "r2", timeSlot: "B", casers: [by] }), setupRoom({ _id: "r3", timeSlot: "A", casers: [by] })];
  jest.spyOn(Room, "find").mockImplementation(filter => lean(booked.filter(room => room.timeSlot === filter.timeSlot)));
  jest.spyOn(CaseGroupEditLog, "create").mockResolvedValue([]);
  await expect(service.assignCasers(round, session, by, "r1", { casers: [by] })).rejects.toMatchObject({
    status: 409, warnings: [{ code: "double-booked", message: expect.stringMatching(/^Caser is already in Hall at /) }]
  });
  await service.assignCasers(round, session, by, "r1", { casers: [by], confirmWarnings: true });
  expect(selected.casers).toEqual([by]);
  booked.pop();
  await expect(service.assignCasers(round, session, by, "r1", { casers: [by] })).resolves.toBe(selected);
});
test("placing a group rejects different-slot rooms and asks before filling a room beyond capacity", async () => {
  const group = setupGroup({});
  const room = setupRoom({ timeSlot: "B" });
  jest.spyOn(Group, "findOne").mockReturnValue({ session: async () => group });
  jest.spyOn(Room, "findOne").mockReturnValue({ session: async () => room });
  await expect(service.placeGroup(round, session, by, "g1", { roomId: "r1" })).rejects.toMatchObject({ status: 400 });
  room.timeSlot = "A";
  jest.spyOn(Group, "countDocuments").mockReturnValue({ session: async () => 1 });
  jest.spyOn(CaseGroupEditLog, "create").mockResolvedValue([]);
  await expect(service.placeGroup(round, session, by, "g1", { roomId: "r1" })).rejects.toMatchObject({ status: 409, warnings: [{ code: "room-full", message: expect.any(String) }] });
  await service.placeGroup(round, session, by, "g1", { roomId: "r1", confirmWarnings: true });
  expect(group.roomId).toBe("r1");
});

test("a deactivated caser already on the room can stay or be removed, but cannot be newly added", async () => {
  const room = setupRoom({ casers: ["gone@example.test"] });
  jest.spyOn(Room, "findOne").mockReturnValue({ session: async () => room });
  jest.spyOn(Room, "find").mockReturnValue(lean([]));
  jest.spyOn(Admin, "find").mockReturnValue(adminRows([{ email: "gone@example.test", name: "Gone", isActive: false }]));
  jest.spyOn(CaseGroupEditLog, "create").mockResolvedValue([]);
  noGroups();
  await service.assignCasers(round, session, by, "r1", { casers: ["gone@example.test"] });
  expect(room.casers).toEqual(["gone@example.test"]);
  await service.assignCasers(round, session, by, "r1", { casers: [] });
  expect(room.casers).toEqual([]);
  await expect(service.assignCasers(round, session, by, "r1", { casers: ["gone@example.test"] })).rejects.toMatchObject({ status: 400 });
});
test("admins stored with capital letters can be assigned and are saved lowercased", async () => {
  const room = setupRoom();
  jest.spyOn(Room, "findOne").mockReturnValue({ session: async () => room });
  jest.spyOn(Room, "find").mockReturnValue(lean([]));
  const find = jest.spyOn(Admin, "find").mockReturnValue(adminRows([{ email: "Casey@Example.test", name: "Casey", isActive: true }]));
  jest.spyOn(CaseGroupEditLog, "create").mockResolvedValue([]);
  noGroups();
  await service.assignCasers(round, session, by, "r1", { casers: ["Casey@Example.test"] });
  expect(find).toHaveBeenCalledWith({ email: { $in: ["casey@example.test"] } });
  expect(room.casers).toEqual(["casey@example.test"]);
});
describe("group detail grades", () => {
  const detailRoom = { location: "Hall", notes: "", casers: ["caser@example.test", "other-caser@example.test"] };
  const member = (id, status) => ({ applicationId: { _id: id, fullName: "Person " + id }, applicantName: "P", status });
  const grader = { role: "admin", permissions: { canGrade: true } };
  beforeEach(() => {
    jest.spyOn(Group, "findOne").mockReturnValue({ populate: () => ({ lean: async () => ({ _id: "g1", groupId: "Tech-A-1", roomId: "r1",
      candidateType: "Tech", members: [member("a"), member("b"), member("c", "Cancelled")] }) }) });
    jest.spyOn(Room, "findOne").mockReturnValue({ select: () => ({ lean: async () => detailRoom }) });
    jest.spyOn(require("../models/Evaluation"), "find").mockReturnValue({ select: () => ({ lean: async () => [
      { applicationId: "a", evaluator: "other-caser@example.test", result: "Pass" },
      { applicationId: "b", evaluator: "caser@example.test", result: "Fail" },
      { applicationId: "b", evaluator: "other-caser@example.test", result: "Pass" },
      { applicationId: "c", evaluator: "other-caser@example.test", result: "Fail" }] }) });
  });
  test("the board sees every result, and cancelled members do not count toward progress", async () => {
    const detail = await service.groupDetail(round, "g1", { role: "super_admin" }, "board@example.test");
    expect(detail).toMatchObject({ gradesVisible: true, graded: 2, total: 2, notes: "" });
    expect(detail.members.map(m => [m.grade, m.cancelled])).toEqual([["Pass", false], ["Split decision", false], ["Fail", true]]);
  });
  test("a room grader sees others' results only for applicants they have voted on", async () => {
    const detail = await service.groupDetail(round, "g1", grader, "Caser@Example.test");
    expect(detail).toMatchObject({ gradesVisible: true, graded: 2, total: 2 });
    expect(detail.members[0]).toMatchObject({ graded: true, grade: null, myDecision: null });
    expect(detail.members[1]).toMatchObject({ graded: true, grade: "Split decision", myDecision: "Fail" });
  });
  test.each([
    ["an admin without grading permission", { role: "admin" }, "caser@example.test"],
    ["a grader from another room", grader, "outsider@example.test"]
  ])("%s does not see grades", async (_label, user, email) => {
    const detail = await service.groupDetail(round, "g1", user, email);
    expect(detail).toMatchObject({ gradesVisible: false, graded: null, total: 2 });
    expect(detail.members.every(m => !("grade" in m) && !("graded" in m))).toBe(true);
  });
});
test("editing casers only warns about newly added double bookings", async () => {
  const room = setupRoom({ casers: ["kept@example.test", "dropped@example.test"] });
  jest.spyOn(Room, "findOne").mockReturnValue({ session: async () => room });
  jest.spyOn(Room, "find").mockReturnValue(lean([setupRoom({ _id: "r2", casers: ["kept@example.test", "new@example.test"] })]));
  jest.spyOn(Admin, "find").mockReturnValue(adminRows([{ email: "kept@example.test", name: "Kept", isActive: true },
    { email: "new@example.test", name: "New", isActive: true }]));
  jest.spyOn(CaseGroupEditLog, "create").mockResolvedValue([]);
  noGroups();
  await service.assignCasers(round, session, by, "r1", { casers: ["kept@example.test"] });
  expect(room.casers).toEqual(["kept@example.test"]);
  await expect(service.assignCasers(round, session, by, "r1", { casers: ["kept@example.test", "new@example.test"] }))
    .rejects.toMatchObject({ status: 409, warnings: [{ message: expect.stringMatching(/^New is already in/) }] });
});
