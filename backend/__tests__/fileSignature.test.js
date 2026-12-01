const {
  ALLOWED_EXTENSIONS,
  SIGNATURE_BYTES_NEEDED,
  extensionOf,
  familyOf,
  resolveFamily,
  isAllowedExtension,
  matchesSignature,
  detectContentType,
  isFamilyAllowedForField,
  fieldRejectionMessage
} = require("../utils/fileSignature");
const { decodeUploadName } = require("../utils/uploadFilename");

const hex = (...bytes) => Buffer.from(bytes);
const filler = (n) => Buffer.alloc(n, 0x41);
const withBody = (head) => Buffer.concat([head, filler(64)]);

const PDF = Buffer.from("%PDF-1.7\n");
const PNG = hex(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
const JPEG = hex(0xff, 0xd8, 0xff, 0xe0);
const GIF89 = Buffer.from("GIF89a");
const WEBP = Buffer.concat([Buffer.from("RIFF"), hex(0x10, 0, 0, 0), Buffer.from("WEBPVP8 ")]);
const GIF87 = Buffer.from("GIF87a");
const ZIP = hex(0x50, 0x4b, 0x03, 0x04);
const OLE = hex(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1);

test("allowlist is the old set plus the JPEG aliases and the peek is 1024 bytes", () => {
  expect([...ALLOWED_EXTENSIONS].sort()).toEqual(
    [".doc", ".docx", ".jfif", ".jpe", ".jpeg", ".jpg", ".pdf", ".pjp", ".pjpeg", ".png"]
  );
  expect(SIGNATURE_BYTES_NEEDED).toBe(1024);
});

test("familyOf groups extensions", () => {
  expect(familyOf(".pdf")).toBe("pdf");
  expect(familyOf(".DOCX")).toBe("word");
  expect(familyOf(".doc")).toBe("word");
  for (const e of [".jpg", ".jpeg", ".jfif", ".jpe", ".pjpeg", ".pjp", ".png"]) expect(familyOf(e)).toBe("image");
  expect(familyOf(".gif")).toBeNull();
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
  test.each([".jpg", ".jpeg", ".png"])("%s accepts JPEG, PNG and WebP headers", (ext) => {
    for (const head of [JPEG, PNG, WEBP]) expect(matchesSignature(ext, withBody(head))).toBe(true);
  });

  test.each([".jpg", ".png"])("%s no longer accepts GIF bytes", (ext) => {
    for (const head of [GIF87, GIF89]) expect(matchesSignature(ext, withBody(head))).toBe(false);
  });

  test("a PNG saved as .jpg is fine", () => {
    expect(matchesSignature(".jpg", withBody(PNG))).toBe(true);
  });

  test.each([".jpg", ".jpeg", ".png"])("%s rejects non-images", (ext) => {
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

  test.each([".pdf", ".png", ".jpg", ".doc", ".docx"])("%s rejects exe, html, text and script content", (ext) => {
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

describe("resolveFamily", () => {
  test("the extension wins when it is recognised", () => {
    expect(resolveFamily("a.pdf", "image/png")).toBe("pdf");
    expect(resolveFamily("a.JFIF", "")).toBe("image");
  });

  test("falls back to the client MIME type with no or an unknown extension", () => {
    expect(resolveFamily("My Resume", "application/pdf")).toBe("pdf");
    expect(resolveFamily("scan.bin", "application/msword")).toBe("word");
    expect(resolveFamily("photo", "image/webp")).toBe("image");
    expect(resolveFamily("photo", "image/pjpeg; charset=x")).toBe("image");
    expect(resolveFamily("a", "application/vnd.openxmlformats-officedocument.wordprocessingml.document")).toBe("word");
  });

  test("returns null when neither says anything usable", () => {
    expect(resolveFamily("My Resume", "application/octet-stream")).toBeNull();
    expect(resolveFamily("setup.exe", "application/x-msdownload")).toBeNull();
    expect(resolveFamily("", "")).toBeNull();
    expect(resolveFamily(undefined, undefined)).toBeNull();
  });
});

describe("WebP, RTF and HEIC", () => {
  const webp = Buffer.concat([Buffer.from("RIFF"), hex(0x24, 0, 0, 0), Buffer.from("WEBPVP8 "), filler(32)]);
  const wave = Buffer.concat([Buffer.from("RIFF"), hex(0x24, 0, 0, 0), Buffer.from("WAVEfmt "), filler(32)]);
  const heic = Buffer.concat([hex(0, 0, 0, 0x18), Buffer.from("ftypheic"), filler(32)]);
  const rtf = Buffer.from("{\\rtf1\\ansi\\deff0 hello}");

  test("WebP is accepted for any image extension, other RIFF is not", () => {
    for (const ext of [".jpg", ".png"]) expect(matchesSignature(ext, webp)).toBe(true);
    expect(matchesSignature(".jpg", wave)).toBe(false);
    expect(matchesSignature(".jpg", webp.subarray(0, 11))).toBe(false);
    expect(matchesSignature(".pdf", webp)).toBe(false);
  });

  test("RTF is accepted for .doc and .docx only at offset 0", () => {
    expect(matchesSignature(".doc", rtf)).toBe(true);
    expect(matchesSignature(".docx", rtf)).toBe(true);
    expect(matchesSignature(".doc", Buffer.concat([filler(3), rtf]))).toBe(false);
    expect(matchesSignature(".pdf", rtf)).toBe(false);
  });

  test("HEIC stays rejected", () => {
    expect(matchesSignature(".jpg", heic)).toBe(false);
    expect(matchesSignature(".png", heic)).toBe(false);
  });
});

describe("falls back to MIME only for known types", () => {
  test("image/gif no longer resolves", () => {
    expect(resolveFamily("party", "image/gif")).toBeNull();
    expect(resolveFamily("party.gif", "image/gif")).toBeNull();
  });
});

describe("detectContentType", () => {
  const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

  test("reports the type of the bytes", () => {
    expect(detectContentType("pdf", withBody(PDF))).toBe("application/pdf");
    expect(detectContentType("word", withBody(OLE))).toBe("application/msword");
    expect(detectContentType("word", withBody(ZIP))).toBe(DOCX);
    expect(detectContentType("word", Buffer.from("{\\rtf1 hi"))).toBe("application/rtf");
    expect(detectContentType("image", withBody(JPEG))).toBe("image/jpeg");
    expect(detectContentType("image", withBody(PNG))).toBe("image/png");
    expect(detectContentType("image", withBody(WEBP))).toBe("image/webp");
  });

  test("never reports svg or html, and returns null for mismatches", () => {
    for (const family of ["pdf", "word", "image"]) {
      expect(detectContentType(family, Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"))).toBeNull();
      expect(detectContentType(family, Buffer.from("<html></html>"))).toBeNull();
      expect(detectContentType(family, Buffer.alloc(0))).toBeNull();
    }
    expect(detectContentType("image", withBody(PDF))).toBeNull();
    expect(detectContentType("pdf", withBody(PNG))).toBeNull();
    expect(detectContentType(null, withBody(PDF))).toBeNull();
    expect(detectContentType("other", withBody(PDF))).toBeNull();
  });
});

describe("per-field families", () => {
  test("resume and transcript take pdf and word only", () => {
    for (const field of ["resume", "transcript"]) {
      expect(isFamilyAllowedForField(field, "pdf")).toBe(true);
      expect(isFamilyAllowedForField(field, "word")).toBe(true);
      expect(isFamilyAllowedForField(field, "image")).toBe(false);
    }
  });

  test("image takes images only", () => {
    expect(isFamilyAllowedForField("image", "image")).toBe(true);
    expect(isFamilyAllowedForField("image", "pdf")).toBe(false);
    expect(isFamilyAllowedForField("image", "word")).toBe(false);
  });

  test("unknown fields and missing families are never allowed", () => {
    expect(isFamilyAllowedForField("attachment", "pdf")).toBe(false);
    expect(isFamilyAllowedForField("resume", null)).toBe(false);
  });

  test("messages are field specific", () => {
    expect(fieldRejectionMessage("resume")).toBe("❌ Resume must be a PDF or Word document.");
    expect(fieldRejectionMessage("transcript")).toBe("❌ Transcript must be a PDF or Word document.");
    expect(fieldRejectionMessage("image")).toBe("❌ Profile picture must be a JPG or PNG image.");
    expect(fieldRejectionMessage("attachment")).toBeUndefined();
  });
});
