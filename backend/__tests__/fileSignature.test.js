const {
  ALLOWED_EXTENSIONS,
  SIGNATURE_BYTES_NEEDED,
  extensionOf,
  isAllowedExtension,
  isMimeAcceptable,
  matchesSignature
} = require("../utils/fileSignature");
const { decodeUploadName } = require("../utils/uploadFilename");

const hex = (...bytes) => Buffer.from(bytes);
const pad = (head) => Buffer.concat([head, Buffer.alloc(16, 0x41)]);

const VALID = {
  ".pdf": Buffer.from("%PDF-1.7\n"),
  ".png": hex(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
  ".jpg": hex(0xff, 0xd8, 0xff, 0xe0),
  ".jpeg": hex(0xff, 0xd8, 0xff, 0xdb),
  ".gif": Buffer.from("GIF89a"),
  ".docx": hex(0x50, 0x4b, 0x03, 0x04),
  ".doc": hex(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1)
};

test("allowlist is the same set as before", () => {
  expect([...ALLOWED_EXTENSIONS].sort()).toEqual([".doc", ".docx", ".gif", ".jpeg", ".jpg", ".pdf", ".png"]);
  expect(SIGNATURE_BYTES_NEEDED).toBe(8);
});

describe("matchesSignature", () => {
  test.each(Object.keys(VALID))("%s accepts its own header", (ext) => {
    expect(matchesSignature(ext, pad(VALID[ext]))).toBe(true);
  });

  test("GIF87a is accepted too", () => {
    expect(matchesSignature(".gif", pad(Buffer.from("GIF87a")))).toBe(true);
  });

  test.each(Object.keys(VALID))("%s rejects a text or exe header", (ext) => {
    expect(matchesSignature(ext, Buffer.from("MZ\u0090\u0000 not a real file"))).toBe(false);
    expect(matchesSignature(ext, Buffer.from("hello world, plain text"))).toBe(false);
  });

  test("a header for a different type is rejected", () => {
    expect(matchesSignature(".pdf", pad(VALID[".png"]))).toBe(false);
    expect(matchesSignature(".png", pad(VALID[".pdf"]))).toBe(false);
    expect(matchesSignature(".docx", pad(VALID[".doc"]))).toBe(false);
    expect(matchesSignature(".doc", pad(VALID[".docx"]))).toBe(false);
  });

  test.each([".pdf", ".png", ".gif", ".doc", ".docx", ".jpg"])("%s rejects a truncated header", (ext) => {
    const sigLength = { ".pdf": 5, ".png": 8, ".gif": 6, ".doc": 8, ".docx": 4, ".jpg": 3 }[ext];
    const truncated = VALID[ext].subarray(0, sigLength - 1);
    expect(matchesSignature(ext, truncated)).toBe(false);
    expect(matchesSignature(ext, Buffer.alloc(0))).toBe(false);
  });

  test("fewer than 8 bytes still passes when the whole signature is present", () => {
    expect(matchesSignature(".pdf", Buffer.from("%PDF-"))).toBe(true);
    expect(matchesSignature(".jpg", hex(0xff, 0xd8, 0xff))).toBe(true);
  });

  test("extension case does not matter", () => {
    expect(matchesSignature(extensionOf("RESUME.PDF"), pad(VALID[".pdf"]))).toBe(true);
    expect(matchesSignature(".JPG", pad(VALID[".jpg"]))).toBe(true);
  });

  test("accented file names from the upload helper keep their extension", () => {
    const raw = Buffer.from("Résumé_José.pdf", "utf8").toString("latin1"); // what multer hands us
    const ext = extensionOf(decodeUploadName(raw));
    expect(ext).toBe(".pdf");
    expect(matchesSignature(ext, pad(VALID[".pdf"]))).toBe(true);
    expect(extensionOf(decodeUploadName(Buffer.from("简历.PDF", "utf8").toString("latin1")))).toBe(".pdf");
  });

  test("unknown extensions and non-buffers never match", () => {
    expect(matchesSignature(".exe", Buffer.from("MZ"))).toBe(false);
    expect(matchesSignature(".pdf", "%PDF-1.4")).toBe(false);
    expect(matchesSignature(".pdf", undefined)).toBe(false);
  });
});

describe("isMimeAcceptable", () => {
  test("accepts the matching MIME type", () => {
    expect(isMimeAcceptable(".pdf", "application/pdf")).toBe(true);
    expect(isMimeAcceptable(".JPG", "image/jpeg")).toBe(true);
    expect(isMimeAcceptable(".docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document")).toBe(true);
    expect(isMimeAcceptable(".doc", "application/msword")).toBe(true);
  });

  test("accepts generic or missing MIME types", () => {
    for (const ext of ALLOWED_EXTENSIONS) {
      expect(isMimeAcceptable(ext, "application/octet-stream")).toBe(true);
      expect(isMimeAcceptable(ext, "")).toBe(true);
      expect(isMimeAcceptable(ext, undefined)).toBe(true);
    }
  });

  test("rejects a MIME type that belongs to another extension", () => {
    expect(isMimeAcceptable(".pdf", "image/png")).toBe(false);
    expect(isMimeAcceptable(".png", "application/pdf")).toBe(false);
    expect(isMimeAcceptable(".pdf", "text/plain")).toBe(false);
    expect(isMimeAcceptable(".docx", "application/msword")).toBe(false);
  });

  test("rejects extensions outside the allowlist", () => {
    expect(isAllowedExtension(".exe")).toBe(false);
    expect(isMimeAcceptable(".exe", "application/octet-stream")).toBe(false);
    expect(isMimeAcceptable("", "")).toBe(false);
  });
});
