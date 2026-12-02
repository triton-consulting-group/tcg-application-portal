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
  jest.spyOn(Admin, "find").mockReturnValue({ select: () => lean([]) });
  await expect(service.assignCasers(round, session, by, "r1", { casers: [by] })).rejects.toMatchObject({ status: 400 });
});
test("caser overlaps warn only in the same slot, and confirmation permits the assignment", async () => {
  const selected = setupRoom({});
  jest.spyOn(Room, "findOne").mockReturnValue({ session: async () => selected });
  jest.spyOn(Admin, "find").mockReturnValue({ select: () => lean([{ email: by, name: "Caser" }]) });
  const booked = [setupRoom({ _id: "r2", timeSlot: "B", casers: [by] }), setupRoom({ _id: "r3", timeSlot: "A", casers: [by] })];
  jest.spyOn(Room, "find").mockImplementation(filter => lean(booked.filter(room => room.timeSlot === filter.timeSlot)));
  jest.spyOn(CaseGroupEditLog, "create").mockResolvedValue([]);
  await expect(service.assignCasers(round, session, by, "r1", { casers: [by] })).rejects.toMatchObject({
    status: 409, warnings: [{ code: "double-booked", message: expect.any(String) }]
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
