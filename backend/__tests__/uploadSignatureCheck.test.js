const mockVerifyIdToken = jest.fn();
jest.mock("../config/firebaseAdmin", () => ({
  getFirebaseAuth: () => ({ verifyIdToken: mockVerifyIdToken })
}));
jest.mock("../config/deadlineConfig", () => ({ isActive: false }));
jest.mock("../models/Admin", () => ({ findOne: jest.fn() }));
jest.mock("../models/Application", () => {
  const Application = jest.fn();
  Application.findOne = jest.fn();
  Application.findOneAndUpdate = jest.fn();
  Application.find = jest.fn();
  return Application;
});
jest.mock("../config/s3Config", () => ({
  s3Client: {},
  S3_CONFIG: {
    bucketName: "bucket",
    uploadSettings: { maxFileSize: 1024 * 1024, allowedMimeTypes: [] }
  },
  getFileTypeAndPath: jest.fn(() => ({ fileType: "resume", s3Path: "resumes/" })),
  getFileUrl: jest.fn(),
  getSignedUrl: jest.fn(),
  isS3Configured: () => true
}));

// Stands in for multer-s3: records every byte the real storage would receive.
let mockInner;
jest.mock("multer-s3", () => {
  const factory = () => {
    mockInner = {
      _handleFile: jest.fn((req, file, cb) => {
        const chunks = [];
        file.stream.on("data", (c) => chunks.push(c));
        file.stream.on("end", () => {
          mockInner.bytes = Buffer.concat(chunks);
          cb(null, { size: mockInner.bytes.length, key: "resumes/x" });
        });
      }),
      _removeFile: (req, file, cb) => cb(null),
      bytes: null
    };
    return mockInner;
  };
  factory.AUTO_CONTENT_TYPE = () => {};
  return factory;
});

const express = require("express");
const Application = require("../models/Application");
const applications = require("../routes/applications");

const FRIENDLY =
  "❌ That file doesn't look like a real PDF, Word document or image (JPG, PNG, GIF, WebP). Please re-export it and try again.";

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
  server.closeAllConnections();
});

const owner = "applicant@ucsd.edu";

beforeEach(() => {
  mockInner.bytes = null;
  Application.findOneAndUpdate.mockClear();
  mockInner._handleFile.mockClear();
  jest.spyOn(console, "log").mockImplementation(() => {});
  jest.spyOn(console, "error").mockImplementation(() => {});
  mockVerifyIdToken.mockResolvedValue({ email: owner, email_verified: true });
  Application.findOne.mockResolvedValue({ email: owner });
  Application.findOneAndUpdate.mockResolvedValue({ email: owner });
});

afterEach(() => {
  console.log.mockRestore();
  console.error.mockRestore();
});

const put = (name, type, content) => {
  const fd = new FormData();
  fd.append("resume", new Blob([content], { type }), name);
  return fetch(`${base}/email/${owner}`, {
    method: "PUT",
    headers: { Authorization: "Bearer token" },
    body: fd
  });
};

// Filter rejections answer before the body is read, so those tests use a small body.
const smallPdf = Buffer.from("%PDF-1.4 small");
const realPdf = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(200000, 0x37), Buffer.from("\n%%EOF")]);

describe("content checks on the upload routes", () => {
  test("a real PDF reaches the inner storage byte for byte", async () => {
    await put("Résumé José.pdf", "application/pdf", realPdf);
    expect(mockInner._handleFile).toHaveBeenCalledTimes(1);
    expect(mockInner.bytes.equals(realPdf)).toBe(true);
  });

  test("a generic or empty client MIME type is fine when the bytes are right", async () => {
    await put("scan.PDF", "application/octet-stream", realPdf);
    expect(mockInner.bytes.equals(realPdf)).toBe(true);
    mockInner.bytes = null;
    await put("scan.pdf", "", realPdf);
    expect(mockInner.bytes.equals(realPdf)).toBe(true);
  });

  test("an exe renamed to .pdf is rejected with the friendly 400", async () => {
    const res = await put("setup.pdf", "application/pdf", Buffer.from("MZ\u0090\u0000 this is a program"));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(FRIENDLY);
    expect(mockInner._handleFile).not.toHaveBeenCalled();
    expect(Application.findOneAndUpdate).not.toHaveBeenCalled();
  });

  test("a text file renamed to .pdf with an octet-stream MIME type is rejected", async () => {
    const res = await put("notes.pdf", "application/octet-stream", "plain text, not a pdf");
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(FRIENDLY);
    expect(mockInner._handleFile).not.toHaveBeenCalled();
  });

  test("the client MIME type is ignored: a real PDF sent as image/png is accepted", async () => {
    await put("resume.pdf", "image/png", realPdf);
    expect(mockInner.bytes.equals(realPdf)).toBe(true);
  });

  test("a short real PNG named .jpg is accepted and streamed intact", async () => {
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(292, 9)]);
    await put("photo.jpg", "image/jpeg", png);
    expect(mockInner.bytes.equals(png)).toBe(true);
  });

  test("html named .png and a zip named .pdf are rejected", async () => {
    for (const [name, body] of [
      ["pic.png", "<html><script>alert(1)</script></html>"],
      ["doc.pdf", Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0])]
    ]) {
      const res = await put(name, "application/octet-stream", body);
      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe(FRIENDLY);
    }
    expect(mockInner._handleFile).not.toHaveBeenCalled();
  });

  test("a file with no extension sent as application/pdf is accepted when the bytes are a PDF", async () => {
    await put("My Resume", "application/pdf", realPdf);
    expect(mockInner._handleFile).toHaveBeenCalledTimes(1);
    expect(mockInner.bytes.equals(realPdf)).toBe(true);
  });

  test("a file with no extension and a generic MIME type is rejected by the filter", async () => {
    const res = await put("My Resume", "application/octet-stream", smallPdf);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/File type \(none\) is not allowed/);
    expect(mockInner._handleFile).not.toHaveBeenCalled();
  });

  test("an exe named resume sent as application/pdf is rejected by its bytes", async () => {
    const res = await put("resume", "application/pdf", Buffer.from("MZ\u0090\u0000 this is a program"));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(FRIENDLY);
    expect(mockInner._handleFile).not.toHaveBeenCalled();
  });

  test.each(["jfif", "webp", "rtf"])("a real %s file (JFIF .jfif, WebP named .jpg, RTF named .doc) is accepted", async (which) => {
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(500, 3)]);
    const webp = Buffer.concat([Buffer.from("RIFF"), Buffer.from([0x10, 0, 0, 0]), Buffer.from("WEBPVP8 "), Buffer.alloc(300, 4)]);
    const rtf = Buffer.concat([Buffer.from("{\\rtf1\\ansi hello"), Buffer.alloc(100, 0x20)]);
    const cases = {
      jfif: ["photo.jfif", "image/jpeg", jpeg],
      webp: ["photo.jpg", "image/webp", webp],
      rtf: ["letter.doc", "application/msword", rtf]
    };
    const [name, type, body] = cases[which];
    await put(name, type, body);
    expect(mockInner._handleFile).toHaveBeenCalledTimes(1);
    expect(mockInner.bytes.equals(body)).toBe(true);
  });

  test("HEIC named .jpg is rejected", async () => {
    const heic = Buffer.concat([Buffer.alloc(4), Buffer.from("ftypheic"), Buffer.alloc(100)]);
    const res = await put("IMG_0001.jpg", "image/jpeg", heic);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(FRIENDLY);
    expect(mockInner._handleFile).not.toHaveBeenCalled();
  });

  test("a disallowed extension is still a 400 with a File type message", async () => {
    const res = await put("setup.exe", "application/x-msdownload", smallPdf);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/File type \.exe is not allowed/);
    expect(mockInner._handleFile).not.toHaveBeenCalled();
  });
});
