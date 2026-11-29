// Pure helpers for checking that an uploaded file really is what its name says.
// No I/O here: callers pass in the extension and the first bytes of the file.
//
// Checks work by file family (PDF, Word, image) rather than exact extension,
// because mislabelled-but-real files are common (a PNG saved as .jpg, a .docx
// renamed .doc) and Word and image viewers open them fine. The client MIME type
// is not checked at all: the client controls it, so it adds no security.
const path = require("path");

const ALLOWED_EXTENSIONS = [
  ".pdf",
  ".jpg", ".jpeg", ".jfif", ".jpe", ".pjpeg", ".pjp", ".png", ".gif",
  ".doc", ".docx"
];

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
const RIFF = ascii("RIFF");
const WEBP = ascii("WEBP");
const RTF = ascii("{\\rtf");

const FAMILY_BY_EXTENSION = {
  ".pdf": "pdf",
  ".doc": "word",
  ".docx": "word",
  ".jpg": "image",
  ".jpeg": "image",
  ".jfif": "image",
  ".jpe": "image",
  ".pjpeg": "image",
  ".pjp": "image",
  ".png": "image",
  ".gif": "image"
};

// Client MIME types that identify a family when the extension does not.
const FAMILY_BY_MIME = {
  "application/pdf": "pdf",
  "application/msword": "word",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "word",
  "image/jpeg": "image",
  "image/jpg": "image",
  "image/pjpeg": "image",
  "image/png": "image",
  "image/gif": "image",
  "image/webp": "image"
};

const normalizeExtension = (ext) => String(ext || "").toLowerCase();

const extensionOf = (fileName) => path.extname(String(fileName || "")).toLowerCase();

const isAllowedExtension = (ext) => ALLOWED_EXTENSIONS.includes(normalizeExtension(ext));

// "pdf", "word", "image", or null for an extension we do not recognise.
const familyOf = (ext) => FAMILY_BY_EXTENSION[normalizeExtension(ext)] || null;

// Family for an upload: the extension decides when it is recognised; otherwise
// (no extension, or an unfamiliar one) the client MIME type is used as a hint.
// The bytes are still checked against whichever family this returns.
const resolveFamily = (fileName, mime) => {
  const fromExtension = familyOf(extensionOf(fileName));
  if (fromExtension) return fromExtension;
  const type = String(mime || "").split(";")[0].trim().toLowerCase();
  return FAMILY_BY_MIME[type] || null;
};

// WebP: "RIFF", 4 size bytes, then "WEBP".
const isWebp = (buffer) =>
  buffer.length >= 12 && buffer.subarray(0, 4).equals(RIFF) && buffer.subarray(8, 12).equals(WEBP);

const startsWithAny = (buffer, signatures) =>
  signatures.some((sig) => buffer.length >= sig.length && buffer.subarray(0, sig.length).equals(sig));

// True when the leading bytes fit the family.
const matchesFamily = (family, buffer) => {
  if (!family || !Buffer.isBuffer(buffer)) return false;
  const head = buffer.subarray(0, SIGNATURE_BYTES_NEEDED);
  switch (family) {
    case "pdf":
      return head.indexOf(PDF_MARKER) !== -1;
    case "word":
      return startsWithAny(head, [OLE, ZIP, RTF]);
    case "image":
      return startsWithAny(head, [JPEG, PNG, GIF87, GIF89]) || isWebp(head);
    default:
      return false;
  }
};

// Same check, starting from the file extension.
const matchesSignature = (ext, buffer) => matchesFamily(familyOf(ext), buffer);

module.exports = {
  ALLOWED_EXTENSIONS,
  SIGNATURE_BYTES_NEEDED,
  extensionOf,
  familyOf,
  isAllowedExtension,
  matchesFamily,
  matchesSignature,
  resolveFamily
};
