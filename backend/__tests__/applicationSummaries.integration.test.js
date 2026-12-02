// Token verification is simulated; authorization, routes and aggregation use real MongoDB.
jest.mock("../config/firebaseAdmin", () => ({ getFirebaseAuth: () => ({ verifyIdToken: async token => {
  if (!token.endsWith("@local.test")) throw new Error("Invalid test token");
  return { email: token, email_verified: true };
} }) }));
jest.mock("../config/s3Config", () => ({ s3: {}, S3_CONFIG: { uploadSettings: { maxFileSize: 1024, allowedMimeTypes: [] } },
  getFileTypeAndPath: jest.fn(), getFileUrl: jest.fn(), isS3Configured: () => false }));
const mongoose = require("mongoose");
const express = require("express");
const http = require("http");
const Application = require("../models/Application");
const Admin = require("../models/Admin");
const uri = process.env.DASHBOARD_TEST_MONGO_URI;
const integration = uri ? describe : describe.skip;

integration("dashboard summaries on real MongoDB", () => {
  const database = `dashboard_summary_test_${process.pid}_${Date.now()}`;
  let server, base, firstId;
  const call = (path, token = "admin@local.test") => new Promise((resolve, reject) => {
    const request = http.get(base + path, { headers: token ? { Authorization: `Bearer ${token}` } : {} }, response => {
      let raw = ""; response.on("data", chunk => { raw += chunk; });
      response.on("end", () => resolve({ status: response.statusCode, body: JSON.parse(raw), bytes: Buffer.byteLength(raw), headers: response.headers }));
      response.on("error", reject);
    }); request.on("error", reject);
  });
  beforeAll(async () => {
    if (!/^mongodb:\/\/(localhost|127\.0\.0\.1):\d+\//.test(uri)) throw new Error("Use isolated local MongoDB");
    await mongoose.connect(uri, { dbName: database });
    await Promise.all([Application.init(), Admin.init()]);
    await Admin.create([{ email: "admin@local.test", name: "Reviewer", role: "admin" }, { email: "inactive@local.test", name: "Inactive", role: "admin", isActive: false }]);
    // Deliberately include realistic long fields and an unknown future field.
    const documents = Array.from({ length: 200 }, (_, i) => ({
      cycle: "2026-fall",
      email: `applicant${i}@local.test`, fullName: `Applicant ${i}`, phoneNumber: "+18585550123",
      studentYear: "2nd", major: "Economics", appliedBefore: "No", candidateType: i % 2 ? "Tech" : "Non-Tech",
      status: "Under Review", reason: "Consulting experience and teamwork. ".repeat(25),
      zombieAnswer: "A short answer", additionalInfo: "Additional experience. ".repeat(25),
      caseNightPreferences: ["A", "B"], resume: "resumes/test.pdf", transcript: "transcripts/test.pdf", image: null,
      comments: Array.from({ length: 6 }, () => ({ comment: "Interview feedback. ".repeat(8), adminName: "Reviewer", commentedBy: "admin@local.test" })),
      statusHistory: Array.from({ length: 8 }, () => ({ status: "Under Review", notes: "Review notes. ".repeat(8), changedBy: "admin@local.test" })),
      createdAt: new Date(2026, 0, 1, 0, i), updatedAt: new Date(2026, 0, 1), futurePrivateField: "must not leak"
    }));
    const inserted = await Application.collection.insertMany(documents);
    firstId = String(inserted.insertedIds[0]);
    const app = express(); app.use("/applications", require("../routes/applications"));
    await new Promise(resolve => { server = app.listen(0, "127.0.0.1", resolve); });
    base = `http://127.0.0.1:${server.address().port}/applications`;
  });
  afterAll(async () => {
    if (server) await new Promise(resolve => server.close(resolve));
    if (mongoose.connection.name === database) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  test.each([[null, 401], ["invalid", 401], ["applicant@local.test", 403], ["inactive@local.test", 403]])("summary authorization rejects %s", async (token, status) => {
    expect((await call("/summaries", token)).status).toBe(status);
  });
  test("summaries are allowlisted, correctly ordered and non-cacheable", async () => {
    const response = await call("/summaries");
    expect(response.status).toBe(200); expect(response.headers["cache-control"]).toContain("no-store");
    expect(response.body).toHaveLength(200); expect(response.body[0].fullName).toBe("Applicant 199");
    expect(Object.keys(response.body[0]).sort()).toEqual(["_id", "cycle", "email", "fullName", "phoneNumber", "studentYear", "major", "appliedBefore", "candidateType", "status", "resume", "transcript", "image", "createdAt", "updatedAt", "reasonPreview", "reasonTruncated", "commentCount"].sort());
    expect(response.body[0].reasonPreview).toHaveLength(30); expect(response.body[0].reasonTruncated).toBe(true);
    expect(response.body[0].commentCount).toBe(6);
  });
  test("removing viewing permission blocks lists, details, exports and other people's files", async () => {
    await Admin.create({ email: "restricted@local.test", name: "Restricted", permissions: { canViewApplications: false, canGrade: false } });
    for (const route of ["/summaries", "/all", "/", `/${firstId}`, "/export-by-status?statuses=Under%20Review", "/file-url/resumes%2Ftest.pdf"]) {
      expect((await call(route, "restricted@local.test")).status).toBe(403);
    }
  });
  test("a grader without general viewing permission sees only assigned applicants", async () => {
    const Room = require("../models/Room"), Group = require("../models/Group"), Round = require("../models/RecruitmentRound");
    const email = "grader@local.test", cycle = "2026-fall";
    await Admin.create({ email, name: "Grader", permissions: { canViewApplications: false, canGrade: true } });
    const round = await Round.create({ cycle, kind: "case-night", name: "Case Night" });
    const room = await Room.create({ cycle, roundId: round._id, timeSlot: "A", name: "Synthetic Room", location: "Synthetic Room", capacity: 5, casers: [email] });
    const app = await Application.findById(firstId).lean();
    const group = await Group.create({ cycle, roundId: round._id, roomId: room._id, candidateType: app.candidateType,
      groupId: "Test-A-1", groupNumber: 1, timeSlot: "A", timeSlotDisplay: "6 PM",
      members: [{ applicationId: app._id, applicantName: app.fullName, applicantEmail: app.email, assignedBy: "board@local.test" }] });
    try {
      const { status, body } = await call("/summaries", email);
      expect(status).toBe(200); expect(body.map(item => item._id)).toEqual([firstId]);
      expect((await call(`/${firstId}`, email)).status).toBe(200);
      const other = await Application.findOne({ _id: { $ne: app._id } }).lean();
      expect((await call(`/${other._id}`, email)).status).toBe(404);
      expect((await call("/export-by-status?statuses=Under%20Review", email)).status).toBe(403);
    } finally { await Group.deleteOne({ _id: group._id }); await Room.deleteOne({ _id: room._id }); await Round.deleteOne({ _id: round._id }); }
  });
  test("the full application remains available only through the protected detail request", async () => {
    expect((await call(`/${firstId}`, null)).status).toBe(401);
    const response = await call(`/${firstId}`); expect(response.status).toBe(200);
    expect(response.body.reason.length).toBeGreaterThan(30); expect(response.body.comments).toHaveLength(6);
    expect(response.body.statusHistory).toHaveLength(8);
  });
  test("JSON payload is measurably smaller for the same 200 applicants", async () => {
    const full = await call("/all"), summaries = await call("/summaries");
    expect(full.status).toBe(200); expect(summaries.status).toBe(200);
    expect(summaries.body.map(app => app._id).sort()).toEqual(full.body.map(app => app._id).sort());
    expect(summaries.bytes).toBeLessThan(full.bytes * 0.5);
    console.log(JSON.stringify({ fixtureApplicants: 200, fullJsonBytes: full.bytes, summaryJsonBytes: summaries.bytes, reductionPercent: Number((100 * (1 - summaries.bytes / full.bytes)).toFixed(1)) }));
  });
  test("null legacy fields and emoji previews produce valid summaries", async () => {
    const ids = await Application.collection.insertMany([
      { cycle: "2026-fall", email: "legacy@local.test", fullName: "Legacy", reason: null, comments: null },
      { cycle: "2026-fall", email: "unicode@local.test", fullName: "Unicode", reason: "😀".repeat(31) },
      { cycle: "2026-fall", email: "short@local.test", fullName: "Short", reason: "Brief" }
    ]);
    try {
      const { body } = await call("/summaries");
      expect(body.find(app => app.fullName === "Legacy")).toMatchObject({ reasonPreview: "", reasonTruncated: false, commentCount: 0 });
      expect(body.find(app => app.fullName === "Unicode")).toMatchObject({ reasonPreview: "😀".repeat(30), reasonTruncated: true, commentCount: 0 });
      expect(body.find(app => app.fullName === "Short")).toMatchObject({ reasonPreview: "Brief", reasonTruncated: false });
    } finally { await Application.deleteMany({ _id: { $in: Object.values(ids.insertedIds) } }); }
  });
  test("missing application returns 404 rather than a summary being treated as full detail", async () => {
    expect((await call(`/${new mongoose.Types.ObjectId()}`)).status).toBe(404);
  });
});
