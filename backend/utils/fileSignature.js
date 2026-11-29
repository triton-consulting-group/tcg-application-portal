// Pure helpers for checking that an uploaded file really is what its name says.
// No I/O here: callers pass in the extension and the first bytes of the file.
//
// Checks work by file family (PDF, Word, image) rather than exact extension,
// because mislabelled-but-real files are common (a PNG saved as .jpg, a .docx
// renamed .doc) and Word and image viewers open them fine. The client MIME type
// is not checked at all: the client controls it, so it adds no security.
const path = require("path");

const ALLOWED_EXTENSIONS = [".pdf", ".jpg", ".jpeg", ".png", ".gif", ".doc", ".docx"];

// How many leading bytes the upload wrapper reads before deciding.
const SIGNATURE_BYTES_NEEDED = 1024;

const b = (...bytes) => Buffer.from(bytes);
const ascii = (text) => Buffer.from(text, "latin1");

const PDF_MARKER = ascii("%PDF-"); // may follow some junk, within the first 1024 bytes
const OLE = b(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1); // .doc
const ZIP = b(0x50, 0x4b, 0x03, 0x04); // .docx
const JPEG = b(0xff, 0xd8, 0xff);
const PNG = b(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
const GIF87 = ascii("GIF87a");
const GIF89 = ascii("GIF89a");

const FAMILY_BY_EXTENSION = {
  ".pdf": "pdf",
  ".doc": "word",
  ".docx": "word",
  ".jpg": "image",
  ".jpeg": "image",
  ".png": "image",
  ".gif": "image"
};

const normalizeExtension = (ext) => String(ext || "").toLowerCase();

const extensionOf = (fileName) => path.extname(String(fileName || "")).toLowerCase();

const isAllowedExtension = (ext) => ALLOWED_EXTENSIONS.includes(normalizeExtension(ext));

// "pdf", "word", "image", or null for an extension we do not accept.
const familyOf = (ext) => FAMILY_BY_EXTENSION[normalizeExtension(ext)] || null;

const startsWithAny = (buffer, signatures) =>
  signatures.some((sig) => buffer.length >= sig.length && buffer.subarray(0, sig.length).equals(sig));

// True when the leading bytes fit the family of the extension.
const matchesSignature = (ext, buffer) => {
  const family = familyOf(ext);
  if (!family || !Buffer.isBuffer(buffer)) return false;
  const head = buffer.subarray(0, SIGNATURE_BYTES_NEEDED);
  switch (family) {
    case "pdf":
      return head.indexOf(PDF_MARKER) !== -1;
    case "word":
      return startsWithAny(head, [OLE, ZIP]);
    case "image":
      return startsWithAny(head, [JPEG, PNG, GIF87, GIF89]);
    default:
      return false;
  }
};

module.exports = {
  ALLOWED_EXTENSIONS,
  SIGNATURE_BYTES_NEEDED,
  extensionOf,
  familyOf,
  isAllowedExtension,
  matchesSignature
};
