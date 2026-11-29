const {
  ALLOWED_EXTENSIONS,
  SIGNATURE_BYTES_NEEDED,
  extensionOf,
  familyOf,
  isAllowedExtension,
  matchesSignature
} = require("../utils/fileSignature");
const { decodeUploadName } = require("../utils/uploadFilename");

const hex = (...bytes) => Buffer.from(bytes);
const filler = (n) => Buffer.alloc(n, 0x41);
const withBody = (head) => Buffer.concat([head, filler(64)]);

const PDF = Buffer.from("%PDF-1.7\n");
const PNG = hex(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
const JPEG = hex(0xff, 0xd8, 0xff, 0xe0);
const GIF89 = Buffer.from("GIF89a");
const GIF87 = Buffer.from("GIF87a");
const ZIP = hex(0x50, 0x4b, 0x03, 0x04);
const OLE = hex(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1);

test("allowlist is the same set as before and the peek is 1024 bytes", () => {
  expect([...ALLOWED_EXTENSIONS].sort()).toEqual([".doc", ".docx", ".gif", ".jpeg", ".jpg", ".pdf", ".png"]);
  expect(SIGNATURE_BYTES_NEEDED).toBe(1024);
});

test("familyOf groups extensions", () => {
  expect(familyOf(".pdf")).toBe("pdf");
  expect(familyOf(".DOCX")).toBe("word");
  expect(familyOf(".doc")).toBe("word");
  for (const e of [".jpg", ".jpeg", ".png", ".gif"]) expect(familyOf(e)).toBe("image");
  expect(familyOf(".exe")).toBeNull();
  expect(familyOf("")).toBeNull();
});

describe("pdf family", () => {
  test("accepts %PDF- at the start", () => {
    expect(matchesSignature(".pdf", withBody(PDF))).toBe(true);
  });

  test("accepts %PDF- after up to ~100 junk bytes", () => {
    expect(matchesSignature(".pdf", Buffer.concat([filler(100), PDF, filler(64)]))).toBe(true);
  });

  test("accepts %PDF- that ends exactly at byte 1024", () => {
    expect(matchesSignature(".pdf", Buffer.concat([filler(1024 - 5), Buffer.from("%PDF-")]))).toBe(true);
  });

  test("rejects %PDF- that starts after the first 1024 bytes", () => {
    expect(matchesSignature(".pdf", Buffer.concat([filler(1024), PDF]))).toBe(false);
    expect(matchesSignature(".pdf", Buffer.concat([filler(1022), PDF]))).toBe(false);
  });

  test("rejects a truncated marker, empty input, and other formats", () => {
    expect(matchesSignature(".pdf", Buffer.from("%PDF"))).toBe(false);
    expect(matchesSignature(".pdf", Buffer.alloc(0))).toBe(false);
    expect(matchesSignature(".pdf", withBody(PNG))).toBe(false);
    expect(matchesSignature(".pdf", withBody(ZIP))).toBe(false);
  });

  test("a small real PDF (under 1024 bytes) is accepted", () => {
    expect(matchesSignature(".pdf", Buffer.from("%PDF-1.4\n%%EOF"))).toBe(true);
  });
});

describe("word family (.doc and .docx)", () => {
  test.each([".doc", ".docx"])("%s accepts both OLE and ZIP headers", (ext) => {
    expect(matchesSignature(ext, withBody(OLE))).toBe(true);
    expect(matchesSignature(ext, withBody(ZIP))).toBe(true);
  });

  test.each([".doc", ".docx"])("%s rejects other formats and truncated headers", (ext) => {
    expect(matchesSignature(ext, withBody(PDF))).toBe(false);
    expect(matchesSignature(ext, withBody(PNG))).toBe(false);
    expect(matchesSignature(ext, OLE.subarray(0, 7))).toBe(false);
    expect(matchesSignature(ext, ZIP.subarray(0, 3))).toBe(false);
    expect(matchesSignature(ext, Buffer.alloc(0))).toBe(false);
  });

  test("signatures must be at offset 0", () => {
    expect(matchesSignature(".docx", Buffer.concat([filler(4), ZIP]))).toBe(false);
  });
});

describe("image family", () => {
  test.each([".jpg", ".jpeg", ".png", ".gif"])("%s accepts any of the image headers", (ext) => {
    for (const head of [JPEG, PNG, GIF87, GIF89]) expect(matchesSignature(ext, withBody(head))).toBe(true);
  });

  test("a PNG saved as .jpg is fine", () => {
    expect(matchesSignature(".jpg", withBody(PNG))).toBe(true);
  });

  test.each([".jpg", ".jpeg", ".png", ".gif"])("%s rejects non-images", (ext) => {
    expect(matchesSignature(ext, Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'></svg>"))).toBe(false);
    expect(matchesSignature(ext, withBody(PDF))).toBe(false);
    expect(matchesSignature(ext, withBody(ZIP))).toBe(false);
    expect(matchesSignature(ext, PNG.subarray(0, 7))).toBe(false);
    expect(matchesSignature(ext, JPEG.subarray(0, 2))).toBe(false);
    expect(matchesSignature(ext, Buffer.alloc(0))).toBe(false);
  });

  test("a PDF marker later in the file does not make an image", () => {
    expect(matchesSignature(".png", Buffer.concat([filler(10), PDF]))).toBe(false);
  });
});

describe("things that must still be rejected", () => {
  const exe = Buffer.from("MZ\u0090\u0000\u0003\u0000\u0000\u0000 This program cannot be run in DOS mode");
  const html = Buffer.from("<!DOCTYPE html><html><body>hi</body></html>");
  const text = Buffer.from("hello world, plain text");
  const script = Buffer.from("#!/bin/sh\necho hi\n");

  test.each([".pdf", ".png", ".jpg", ".gif", ".doc", ".docx"])("%s rejects exe, html, text and script content", (ext) => {
    for (const body of [exe, html, text, script]) expect(matchesSignature(ext, body)).toBe(false);
  });
});

describe("file names", () => {
  test("extension case does not matter", () => {
    expect(matchesSignature(extensionOf("RESUME.PDF"), withBody(PDF))).toBe(true);
    expect(matchesSignature(".JPG", withBody(JPEG))).toBe(true);
  });

  test("accented and non-English names from the upload helper keep their extension", () => {
    const raw = Buffer.from("Résumé_José.pdf", "utf8").toString("latin1"); // what multer hands us
    const ext = extensionOf(decodeUploadName(raw));
    expect(ext).toBe(".pdf");
    expect(matchesSignature(ext, withBody(PDF))).toBe(true);
    expect(extensionOf(decodeUploadName(Buffer.from("简历.PDF", "utf8").toString("latin1")))).toBe(".pdf");
  });

  test("unknown extensions and non-buffers never match", () => {
    expect(isAllowedExtension(".exe")).toBe(false);
    expect(isAllowedExtension(".PDF")).toBe(true);
    expect(matchesSignature(".exe", Buffer.from("MZ"))).toBe(false);
    expect(matchesSignature(".pdf", "%PDF-1.4")).toBe(false);
    expect(matchesSignature(".pdf", undefined)).toBe(false);
  });
});
