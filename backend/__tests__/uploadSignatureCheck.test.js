jest.mock("../services/portalSettings");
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
jest.mock("../middleware/rateLimiter", () => {
  const pass = (req, res, next) => next();
  return { applicationSubmissionLimiter: pass, generalApiLimiter: pass, adminLimiter: pass };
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

// Stands in for multer-s3: records every byte the real storage would receive and
// the Content-Type the route's `contentType` option picks for each file.
let mockInner;
let mockContentTypeFn;
jest.mock("multer-s3", () => {
  const factory = (options) => {
    mockContentTypeFn = options.contentType;
    mockInner = {
      _handleFile: jest.fn((req, file, cb) => {
        const chunks = [];
        file.stream.on("data", (c) => chunks.push(c));
        file.stream.on("end", () => {
          const bytes = Buffer.concat(chunks);
          mockInner.stored[file.fieldname] = bytes;
          mockContentTypeFn(req, file, (err, contentType) => {
            mockInner.contentTypes[file.fieldname] = contentType;
            cb(err, { size: bytes.length, key: "resumes/x" });
          });
        });
      }),
      _removeFile: (req, file, cb) => cb(null),
      stored: {},
      contentTypes: {}
    };
    return mockInner;
  };
  factory.AUTO_CONTENT_TYPE = () => {
    throw new Error("the route must not sniff content types");
  };
  return factory;
});

const express = require("express");
const Application = require("../models/Application");
const applications = require("../routes/applications");

const FRIENDLY =
  "❌ That file doesn't look like a real PDF, Word document or image (JPG, PNG, WebP). Please re-export it and try again.";
const RESUME_ONLY = "❌ Resume must be a PDF or Word document.";
const TRANSCRIPT_ONLY = "❌ Transcript must be a PDF or Word document.";
const IMAGE_ONLY = "❌ Profile picture must be a JPG or PNG image.";
const DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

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
  mockInner.stored = {};
  mockInner.contentTypes = {};
  mockInner._handleFile.mockClear();
  Application.findOneAndUpdate.mockClear();
  Application.findOne.mockClear();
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

// files: [{ field, name, type, content }]
const send = (method, files) => {
  const fd = new FormData();
  if (method === "POST") {
    fd.append("email", owner);
    fd.append("fullName", "Test");
  }
  for (const f of files) fd.append(f.field, new Blob([f.content], { type: f.type }), f.name);
  const url = method === "POST" ? `${base}/` : `${base}/email/${owner}`;
  return fetch(url, { method, headers: { Authorization: "Bearer token" }, body: fd });
};

const put = (name, type, content, field = "resume") => send("PUT", [{ field, name, type, content }]);

const smallPdf = Buffer.from("%PDF-1.4 small");
const realPdf = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(200000, 0x37), Buffer.from("\n%%EOF")]);
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(292, 9)]);
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(500, 3)]);
const webp = Buffer.concat([Buffer.from("RIFF"), Buffer.from([0x10, 0, 0, 0]), Buffer.from("WEBPVP8 "), Buffer.alloc(300, 4)]);
const gif = Buffer.concat([Buffer.from("GIF89a"), Buffer.alloc(200, 1)]);
const zip = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(200, 2)]);
const ole = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(200, 5)]);
const rtf = Buffer.concat([Buffer.from("{\\rtf1\\ansi hello"), Buffer.alloc(100, 0x20)]);

const expect400 = async (res, message) => {
  expect(res.status).toBe(400);
  expect((await res.json()).error).toBe(message);
  expect(mockInner._handleFile).not.toHaveBeenCalled();
};

describe("content checks on the upload routes", () => {
  test("a real PDF reaches the inner storage byte for byte", async () => {
    await put("Résumé José.pdf", "application/pdf", realPdf);
    expect(mockInner._handleFile).toHaveBeenCalledTimes(1);
    expect(mockInner.stored.resume.equals(realPdf)).toBe(true);
    expect(mockInner.contentTypes.resume).toBe("application/pdf");
  });

  test("a generic or empty client MIME type is fine when the bytes are right", async () => {
    await put("scan.PDF", "application/octet-stream", realPdf);
    expect(mockInner.stored.resume.equals(realPdf)).toBe(true);
    mockInner.stored = {};
    await put("scan.pdf", "", realPdf);
    expect(mockInner.stored.resume.equals(realPdf)).toBe(true);
  });

  test("an exe renamed to .pdf is rejected with the friendly 400", async () => {
    await expect400(await put("setup.pdf", "application/pdf", Buffer.from("MZ\u0090\u0000 this is a program")), FRIENDLY);
    expect(Application.findOneAndUpdate).not.toHaveBeenCalled();
  });

  test("a text file renamed to .pdf with an octet-stream MIME type is rejected", async () => {
    await expect400(await put("notes.pdf", "application/octet-stream", "plain text, not a pdf"), FRIENDLY);
  });

  test("the client MIME type is ignored: a real PDF sent as image/png is accepted", async () => {
    await put("resume.pdf", "image/png", realPdf);
    expect(mockInner.stored.resume.equals(realPdf)).toBe(true);
  });

  test("html named .png and a zip named .pdf are rejected", async () => {
    await expect400(await put("pic.png", "application/octet-stream", "<html><script>alert(1)</script></html>", "image"), FRIENDLY);
    await expect400(await put("doc.pdf", "application/octet-stream", zip), FRIENDLY);
  });

  test("an SVG named .png is rejected", async () => {
    const svg = "<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>";
    await expect400(await put("avatar.png", "image/png", svg, "image"), FRIENDLY);
  });

  test("a file with no extension sent as application/pdf is accepted when the bytes are a PDF", async () => {
    await put("My Resume", "application/pdf", realPdf);
    expect(mockInner.stored.resume.equals(realPdf)).toBe(true);
  });

  test("a file with no extension and a generic MIME type is rejected by the filter", async () => {
    const res = await put("My Resume", "application/octet-stream", smallPdf);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/File type \(none\) is not allowed/);
    expect(mockInner._handleFile).not.toHaveBeenCalled();
  });

  test("an exe named resume sent as application/pdf is rejected by its bytes", async () => {
    await expect400(await put("resume", "application/pdf", Buffer.from("MZ\u0090\u0000 this is a program")), FRIENDLY);
  });

  test("HEIC named .jpg is rejected", async () => {
    const heic = Buffer.concat([Buffer.alloc(4), Buffer.from("ftypheic"), Buffer.alloc(100)]);
    await expect400(await put("IMG_0001.jpg", "image/jpeg", heic, "image"), FRIENDLY);
  });

  test("a disallowed extension is still a 400 with a File type message", async () => {
    const res = await put("setup.exe", "application/x-msdownload", smallPdf);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/File type \.exe is not allowed/);
    expect(mockInner._handleFile).not.toHaveBeenCalled();
  });
});

describe("per-field rules", () => {
  test("a PDF in the image field is rejected", async () => {
    await expect400(await put("photo.pdf", "application/pdf", smallPdf, "image"), IMAGE_ONLY);
  });

  test("a JPG in the resume or transcript field is rejected", async () => {
    await expect400(await put("me.jpg", "image/jpeg", jpeg, "resume"), RESUME_ONLY);
    await expect400(await put("me.jpg", "image/jpeg", jpeg, "transcript"), TRANSCRIPT_ONLY);
  });

  test("a GIF is no longer accepted for the image field, by name or by MIME type", async () => {
    const byName = await put("party.gif", "image/gif", gif, "image");
    expect(byName.status).toBe(400);
    expect((await byName.json()).error).toMatch(/File type \.gif is not allowed/);
    const byMime = await put("party", "image/gif", gif, "image");
    expect(byMime.status).toBe(400);
    expect(mockInner._handleFile).not.toHaveBeenCalled();
    // GIF bytes under a JPG name fail the byte check
    await expect400(await put("party.jpg", "image/jpeg", gif, "image"), FRIENDLY);
  });

  test("a WebP named .jpg is accepted for image and stored as image/webp", async () => {
    await put("photo.jpg", "image/webp", webp, "image");
    expect(mockInner.stored.image.equals(webp)).toBe(true);
    expect(mockInner.contentTypes.image).toBe("image/webp");
  });

  test("JPEG, PNG and JFIF images are stored with the type of their bytes", async () => {
    await put("photo.jfif", "image/jpeg", jpeg, "image");
    expect(mockInner.contentTypes.image).toBe("image/jpeg");
    await put("photo.jpg", "image/jpeg", png, "image");
    expect(mockInner.contentTypes.image).toBe("image/png");
    expect(mockInner.stored.image.equals(png)).toBe(true);
  });

  test("Word files are stored with the type of their bytes", async () => {
    const docx = Buffer.concat([zip, Buffer.alloc(50)]);
    await put("cv.docx", "application/octet-stream", docx, "resume");
    expect(mockInner.contentTypes.resume).toBe(DOCX_TYPE);
    expect(mockInner.stored.resume.equals(docx)).toBe(true);
    await put("cv.doc", "application/msword", docx, "transcript");
    expect(mockInner.contentTypes.transcript).toBe(DOCX_TYPE);
    await put("old.doc", "application/msword", ole, "resume");
    expect(mockInner.contentTypes.resume).toBe("application/msword");
    await put("letter.doc", "application/msword", rtf, "resume");
    expect(mockInner.contentTypes.resume).toBe("application/rtf");
    expect(mockInner.stored.resume.equals(rtf)).toBe(true);
  });

  test("a PDF with no extension sent as application/pdf is stored as application/pdf", async () => {
    await put("My Transcript", "application/pdf", smallPdf, "transcript");
    expect(mockInner.contentTypes.transcript).toBe("application/pdf");
  });

  test("an unknown field name is rejected by multer", async () => {
    const res = await put("a.pdf", "application/pdf", smallPdf, "attachment");
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/Unexpected file/);
    expect(mockInner._handleFile).not.toHaveBeenCalled();
  });

  test("a stored content type is never svg or html", async () => {
    const stored = [];
    for (const body of [jpeg, png, webp]) {
      await put("x.png", "image/svg+xml", body, "image");
      stored.push(mockInner.contentTypes.image);
    }
    expect(stored).toEqual(["image/jpeg", "image/png", "image/webp"]);
  });
});

describe("limits", () => {
  const three = () => [
    { field: "resume", name: "r.pdf", type: "application/pdf", content: smallPdf },
    { field: "transcript", name: "t.pdf", type: "application/pdf", content: smallPdf },
    { field: "image", name: "i.png", type: "image/png", content: png }
  ];
  const fourth = { field: "image", name: "extra.png", type: "image/png", content: png };

  test.each(["PUT", "POST"])("%s: three valid files are accepted", async (method) => {
    await send(method, three());
    expect(mockInner._handleFile).toHaveBeenCalledTimes(3);
  });

  test.each(["PUT", "POST"])("%s: a fourth file is a 400 with a clear message", async (method) => {
    const res = await send(method, [...three(), fourth]);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("❌ Too many files. Upload at most three: a resume, a transcript and a profile picture.");
  });
});

describe("POST / (new application) rejects uploads the same way as PUT", () => {
  const post = (name, type, content, field = "resume") => send("POST", [{ field, name, type, content }]);

  test("bad bytes", async () => {
    await expect400(await post("setup.pdf", "application/pdf", Buffer.from("MZ\u0090\u0000 program")), FRIENDLY);
  });

  test("wrong family for the field", async () => {
    await expect400(await post("photo.pdf", "application/pdf", smallPdf, "image"), IMAGE_ONLY);
    await expect400(await post("me.png", "image/png", png, "resume"), RESUME_ONLY);
  });

  test("a disallowed extension", async () => {
    const res = await post("setup.exe", "application/x-msdownload", smallPdf);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/File type \.exe is not allowed/);
  });

  test("a good PDF reaches storage intact", async () => {
    await post("resume.pdf", "application/pdf", realPdf);
    expect(mockInner.stored.resume.equals(realPdf)).toBe(true);
  });
});
