// Deleting an application is super-admin only, saves a copy first, and cleans up the case group spot and files
const mockVerifyIdToken = jest.fn();
const mockDeleteFile = jest.fn();
let mockS3On = false; // off while the routes load, so they use local disk storage
jest.mock("../config/firebaseAdmin", () => ({
  getFirebaseAuth: () => ({ verifyIdToken: mockVerifyIdToken })
}));
jest.mock("../models/Admin", () => ({ findOne: jest.fn() }));
jest.mock("../models/Application", () => ({ findById: jest.fn(), findByIdAndDelete: jest.fn() }));
jest.mock("../models/CaseGroupAssignment", () => ({ find: jest.fn(), deleteMany: jest.fn() }));
jest.mock("../models/CaseGroupEditLog", () => ({ insertMany: jest.fn() }));
jest.mock("../models/DeletedApplication", () => ({ create: jest.fn() }));
jest.mock("../config/s3Config", () => ({
  s3: {}, S3_CONFIG: { uploadSettings: { maxFileSize: 1024, allowedMimeTypes: [] } }, getFileTypeAndPath: jest.fn(), getFileUrl: jest.fn(),
  getSignedUrl: jest.fn(), deleteFile: mockDeleteFile, isS3Configured: () => mockS3On
}));

const express = require("express");
const Admin = require("../models/Admin");
const Application = require("../models/Application");
const CaseGroupAssignment = require("../models/CaseGroupAssignment");
const CaseGroupEditLog = require("../models/CaseGroupEditLog");
const DeletedApplication = require("../models/DeletedApplication");
const applications = require("../routes/applications");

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

afterAll((done) => {
  server.close(done);
});

const APP_ID = "64b000000000000000000001";
const S3_URL = "https://tcg-bucket.s3.us-west-1.amazonaws.com";
const application = {
  _id: APP_ID,
  fullName: "Test Applicant",
  email: "applicant@ucsd.edu",
  resume: `${S3_URL}/resumes/1-cv.pdf`,
  transcript: `${S3_URL}/transcripts/1-transcript.pdf`,
  image: null
};
const assignment = { _id: "64b0000000000000000000a1", applicationId: APP_ID, applicantName: "Test Applicant", groupId: "Tech-A-1" };
const superAdmin = { email: "president@ucsd.edu", name: "President", role: "super_admin", permissions: {} };
const member = {
  email: "member@ucsd.edu", name: "Real Member", role: "admin",
  permissions: { canChangeStatus: true, canAddComments: true, canDeleteComments: true, canDeleteApplications: true }
};

const deleteApp = (id = APP_ID, headers = { Authorization: "Bearer t" }) =>
  fetch(`${base}/${id}`, { method: "DELETE", headers });

const signedInAs = (admin) => {
  mockVerifyIdToken.mockResolvedValue({ email: admin.email, email_verified: true });
  Admin.findOne.mockResolvedValue(admin);
};

beforeEach(() => {
  jest.clearAllMocks();
  mockS3On = false;
  mockVerifyIdToken.mockRejectedValue(new Error("invalid token"));
  Application.findById.mockReturnValue({ lean: () => Promise.resolve(application) });
  Application.findByIdAndDelete.mockResolvedValue(application);
  CaseGroupAssignment.find.mockReturnValue({ lean: () => Promise.resolve([assignment]) });
  CaseGroupAssignment.deleteMany.mockResolvedValue({ deletedCount: 1 });
  CaseGroupEditLog.insertMany.mockResolvedValue([]);
  DeletedApplication.create.mockResolvedValue({});
  mockDeleteFile.mockResolvedValue(true);
});

const expectNothingDeleted = () => {
  expect(DeletedApplication.create).not.toHaveBeenCalled();
  expect(Application.findByIdAndDelete).not.toHaveBeenCalled();
  expect(CaseGroupAssignment.deleteMany).not.toHaveBeenCalled();
  expect(mockDeleteFile).not.toHaveBeenCalled();
};

describe("DELETE /:id", () => {
  test("without signing in is 401 and deletes nothing", async () => {
    const res = await deleteApp(APP_ID, {});
    expect(res.status).toBe(401);
    expectNothingDeleted();
  });

  test("with an invalid token is 401 and deletes nothing", async () => {
    const res = await deleteApp();
    expect(res.status).toBe(401);
    expectNothingDeleted();
  });

  test("by a signed-in applicant (not an admin) is 403 and deletes nothing", async () => {
    mockVerifyIdToken.mockResolvedValue({ email: "applicant@ucsd.edu", email_verified: true });
    Admin.findOne.mockResolvedValue(null);
    const res = await deleteApp();
    expect(res.status).toBe(403);
    expectNothingDeleted();
  });

  test("by a regular admin is 403 and deletes nothing, even with canDeleteApplications", async () => {
    signedInAs(member);
    const res = await deleteApp();
    expect(res.status).toBe(403);
    expectNothingDeleted();
  });

  test("by a super admin saves a copy first, then deletes the application", async () => {
    signedInAs(superAdmin);
    const res = await deleteApp();
    expect(res.status).toBe(200);
    expect(DeletedApplication.create).toHaveBeenCalledWith({
      application, caseGroupAssignments: [assignment], deletedBy: "president@ucsd.edu"
    });
    expect(Application.findByIdAndDelete).toHaveBeenCalledWith(APP_ID);
    expect(DeletedApplication.create.mock.invocationCallOrder[0])
      .toBeLessThan(Application.findByIdAndDelete.mock.invocationCallOrder[0]);
  });

  test("removes the case group spot and logs it as the super admin", async () => {
    signedInAs(superAdmin);
    await deleteApp();
    expect(CaseGroupAssignment.deleteMany).toHaveBeenCalledWith({ applicationId: APP_ID });
    expect(CaseGroupEditLog.insertMany).toHaveBeenCalledWith([
      { action: "remove", applicationId: APP_ID, applicantName: "Test Applicant", from: "Tech-A-1", by: "president@ucsd.edu" }
    ]);
  });

  test("skips the case group cleanup when they weren't in a group", async () => {
    signedInAs(superAdmin);
    CaseGroupAssignment.find.mockReturnValue({ lean: () => Promise.resolve([]) });
    const res = await deleteApp();
    expect(res.status).toBe(200);
    expect(CaseGroupAssignment.deleteMany).not.toHaveBeenCalled();
    expect(CaseGroupEditLog.insertMany).not.toHaveBeenCalled();
  });

  test("if saving the copy fails, it is 500 and nothing is deleted", async () => {
    signedInAs(superAdmin);
    DeletedApplication.create.mockRejectedValue(new Error("db down"));
    const res = await deleteApp();
    expect(res.status).toBe(500);
    expect(Application.findByIdAndDelete).not.toHaveBeenCalled();
    expect(CaseGroupAssignment.deleteMany).not.toHaveBeenCalled();
    expect(mockDeleteFile).not.toHaveBeenCalled();
  });

  test("with S3 on, deletes each uploaded file by its S3 key", async () => {
    signedInAs(superAdmin);
    mockS3On = true;
    const res = await deleteApp();
    expect(res.status).toBe(200);
    expect(mockDeleteFile.mock.calls).toEqual([["resumes/1-cv.pdf"], ["transcripts/1-transcript.pdf"]]);
  });

  test("a file that fails to delete doesn't stop the delete", async () => {
    signedInAs(superAdmin);
    mockS3On = true;
    mockDeleteFile.mockResolvedValue(false);
    const res = await deleteApp();
    expect(res.status).toBe(200);
    expect(Application.findByIdAndDelete).toHaveBeenCalled();
  });

  test("with a malformed id is 400 and deletes nothing", async () => {
    signedInAs(superAdmin);
    const res = await deleteApp("not-an-id");
    expect(res.status).toBe(400);
    expect(Application.findById).not.toHaveBeenCalled();
    expectNothingDeleted();
  });

  test("for an unknown application is 404 and deletes nothing", async () => {
    signedInAs(superAdmin);
    Application.findById.mockReturnValue({ lean: () => Promise.resolve(null) });
    const res = await deleteApp();
    expect(res.status).toBe(404);
    expectNothingDeleted();
  });
});
