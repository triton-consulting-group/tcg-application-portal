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
  ".jpg", ".jpeg", ".jfif", ".jpe", ".pjpeg", ".pjp", ".png",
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
  ".png": "image"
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

const DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

// The Content-Type to store for a file whose leading bytes fit the family, or
// null when they do not. Taken from the checked bytes, never from the client.
const detectContentType = (family, buffer) => {
  if (!family || !Buffer.isBuffer(buffer)) return null;
  const head = buffer.subarray(0, SIGNATURE_BYTES_NEEDED);
  switch (family) {
    case "pdf":
      return head.indexOf(PDF_MARKER) !== -1 ? "application/pdf" : null;
    case "word":
      if (startsWithAny(head, [OLE])) return "application/msword";
      if (startsWithAny(head, [ZIP])) return DOCX_TYPE;
      if (startsWithAny(head, [RTF])) return "application/rtf";
      return null;
    case "image":
      if (startsWithAny(head, [JPEG])) return "image/jpeg";
      if (startsWithAny(head, [PNG])) return "image/png";
      if (isWebp(head)) return "image/webp";
      return null;
    default:
      return null;
  }
};

// True when the leading bytes fit the family.
const matchesFamily = (family, buffer) => detectContentType(family, buffer) !== null;

// Which families each upload field takes (matches the frontend file pickers),
// and what to tell the applicant when a file does not fit.
const FIELD_RULES = {
  resume: { families: ["pdf", "word"], message: "❌ Resume must be a PDF or Word document." },
  transcript: { families: ["pdf", "word"], message: "❌ Transcript must be a PDF or Word document." },
  image: { families: ["image"], message: "❌ Profile picture must be a JPG or PNG image." }
};

const isFamilyAllowedForField = (fieldName, family) =>
  Boolean(family) && Boolean(FIELD_RULES[fieldName]) && FIELD_RULES[fieldName].families.includes(family);

const fieldRejectionMessage = (fieldName) => (FIELD_RULES[fieldName] || {}).message;

// Same check, starting from the file extension.
const matchesSignature = (ext, buffer) => matchesFamily(familyOf(ext), buffer);

module.exports = {
  ALLOWED_EXTENSIONS,
  SIGNATURE_BYTES_NEEDED,
  detectContentType,
  extensionOf,
  familyOf,
  fieldRejectionMessage,
  isAllowedExtension,
  isFamilyAllowedForField,
  matchesFamily,
  matchesSignature,
  resolveFamily
};
