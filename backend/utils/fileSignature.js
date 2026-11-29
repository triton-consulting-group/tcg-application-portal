// Pure helpers for checking that an uploaded file really is what its name says.
// No I/O here: callers pass in the extension, the client MIME type and the
// first few bytes of the file.
const path = require("path");

const ALLOWED_EXTENSIONS = [".pdf", ".jpg", ".jpeg", ".png", ".gif", ".doc", ".docx"];

// Longest signature we compare against (PNG and legacy .doc use 8 bytes).
const SIGNATURE_BYTES_NEEDED = 8;

const b = (...bytes) => Buffer.from(bytes);
const ascii = (text) => Buffer.from(text, "latin1");

// Each extension maps to the leading byte sequences a real file may start with.
const SIGNATURES = {
  ".pdf": [ascii("%PDF-")],
  ".png": [b(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)],
  ".jpg": [b(0xff, 0xd8, 0xff)],
  ".jpeg": [b(0xff, 0xd8, 0xff)],
  ".gif": [ascii("GIF87a"), ascii("GIF89a")],
  ".docx": [b(0x50, 0x4b, 0x03, 0x04)],
  ".doc": [b(0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1)]
};

const MIME_BY_EXTENSION = {
  ".pdf": ["application/pdf"],
  ".png": ["image/png", "image/x-png"],
  ".jpg": ["image/jpeg", "image/jpg", "image/pjpeg"],
  ".jpeg": ["image/jpeg", "image/jpg", "image/pjpeg"],
  ".gif": ["image/gif"],
  ".doc": ["application/msword"],
  ".docx": ["application/vnd.openxmlformats-officedocument.wordprocessingml.document"]
};

// Some browsers and phones send these when they do not know the type.
const GENERIC_MIME_TYPES = ["application/octet-stream", ""];

const normalizeExtension = (ext) => String(ext || "").toLowerCase();

const extensionOf = (fileName) => path.extname(String(fileName || "")).toLowerCase();

const isAllowedExtension = (ext) => ALLOWED_EXTENSIONS.includes(normalizeExtension(ext));

// True when the client MIME type is generic/missing, or is one of the types
// that belongs to this extension.
const isMimeAcceptable = (ext, mime) => {
  const key = normalizeExtension(ext);
  if (!isAllowedExtension(key)) return false;
  const type = String(mime || "").split(";")[0].trim().toLowerCase();
  return GENERIC_MIME_TYPES.includes(type) || MIME_BY_EXTENSION[key].includes(type);
};

// True when the buffer starts with a valid signature for the extension.
const matchesSignature = (ext, buffer) => {
  const signatures = SIGNATURES[normalizeExtension(ext)];
  if (!signatures || !Buffer.isBuffer(buffer)) return false;
  return signatures.some((sig) => buffer.length >= sig.length && buffer.subarray(0, sig.length).equals(sig));
};

module.exports = {
  ALLOWED_EXTENSIONS,
  SIGNATURE_BYTES_NEEDED,
  extensionOf,
  isAllowedExtension,
  isMimeAcceptable,
  matchesSignature
};
