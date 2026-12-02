jest.mock("../services/auditLog");
jest.mock("../services/portalSettings");
const mockVerifyIdToken = jest.fn();
jest.mock("../config/firebaseAdmin", () => ({ getFirebaseAuth: () => ({ verifyIdToken: mockVerifyIdToken }) }));
jest.mock("../config/deadlineConfig", () => ({ isActive: false }));
jest.mock("../models/Admin", () => ({ findOne: jest.fn() }));
jest.mock("../models/Application", () => ({ find: jest.fn(), findOne: jest.fn(), findOneAndUpdate: jest.fn() }));
jest.mock("../config/s3Config", () => ({
  s3: {}, S3_CONFIG: { uploadSettings: { maxFileSize: 1024, allowedMimeTypes: [] } }, getFileTypeAndPath: jest.fn(), getFileUrl: jest.fn(),
  getSignedUrl: jest.fn(), isS3Configured: () => false
}));

const express = require("express");
const Admin = require("../models/Admin");
const Application = require("../models/Application");
const applications = require("../routes/applications");
const { csvCell } = require("../utils/csv");

let server;
let base;
beforeAll((done) => {
  const app = express();
  app.use(express.json());
  app.use("/api/applications", applications);
  server = app.listen(0, () => {
    base = `http://127.0.0.1:${server.address().port}/api/applications`;
    done();
  });
});
afterAll((done) => { server.close(done); });

beforeEach(() => {
  jest.clearAllMocks();
  mockVerifyIdToken.mockResolvedValue({ email: "member@ucsd.edu", email_verified: true });
  Admin.findOne.mockResolvedValue({ email: "member@ucsd.edu", role: "super_admin" });
});

describe("csvCell", () => {
  test.each(["=1+1", "+1+cmd|' /C calc'!A0", "-2+SUM(A1)", "@SUM(A1)", "\tx", "\rx"])("prefixes an apostrophe to %j", (value) => {
    expect(csvCell(value)).toBe(`"'${value}"`);
  });
  test.each(["+18585550123", "-5", "+1 (858) 555-0123", "-1.5"])("leaves the plain number %j unchanged", (value) => {
    expect(csvCell(value)).toBe(`"${value}"`);
  });
  test("quotes, doubles quotes, and handles null", () => {
    expect(csvCell('say "hi", ok')).toBe('"say ""hi"", ok"');
    expect(csvCell(null)).toBe('""');
    expect(csvCell(undefined)).toBe('""');
    expect(csvCell("plain")).toBe('"plain"');
  });
});

describe("GET /export-by-status", () => {
  test("neutralizes formulas in every cell and keeps columns aligned", async () => {
    Application.find.mockReturnValue({ sort: () => ({ lean: async () => [{
      fullName: "=cmd|' /C calc'!A0", email: "a@ucsd.edu", phoneNumber: "+18585550123", major: "CS, Math",
      studentYear: "+3rd", candidateType: "@Tech", caseNightPreferences: ["A", "B"], status: "Under Review",
      appliedBefore: "-No", reason: '=HYPERLINK("x")', zombieAnswer: 'a "quoted", answer', additionalInfo: "ok",
      cycle: "2026-fall", createdAt: new Date(0), updatedAt: new Date(0)
    }] }) });
    const res = await fetch(`${base}/export-by-status?statuses=Under%20Review`, { headers: { Authorization: "Bearer t" } });
    expect(res.status).toBe(200);
    const body = await res.text();
    const row = body.split("\n")[1];
    expect(row).toContain(`"'=cmd|' /C calc'!A0"`);
    expect(row).toContain(`"'+3rd"`);
    expect(row).toContain(`"'@Tech"`);
    expect(row).toContain(`"'-No"`);
    expect(row).toContain(`"'=HYPERLINK(""x"")"`);
    expect(row).toContain(`"a ""quoted"", answer"`);
    // Parse quoted cells: column count must equal the header's
    const cells = row.match(/"(?:[^"]|"")*"/g);
    expect(cells).toHaveLength(body.split("\n")[0].split(",").length);
    expect(cells[3]).toBe('"CS, Math"');
  });
});

describe("PUT /:id", () => {
  test("an invalid ObjectId is 400", async () => {
    const res = await fetch(`${base}/not-an-id`, {
      method: "PUT", headers: { "Content-Type": "application/json", Authorization: "Bearer t" },
      body: JSON.stringify({ status: "Accepted" })
    });
    expect(res.status).toBe(400);
    expect(Application.findOneAndUpdate).not.toHaveBeenCalled();
  });
});
