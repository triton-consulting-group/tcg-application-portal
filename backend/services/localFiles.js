const crypto = require("crypto");
const path = require("path");

// Local development has the same short-lived capability links as private S3.
// Restarting the server invalidates old local links. Deployments use private S3.
const secret = crypto.randomBytes(32);
const lifetime = 5 * 60 * 1000;
const validKey = key => typeof key === "string" && key.startsWith("uploads/") &&
  key === `uploads/${path.basename(key)}` && !/[\\\x00-\x1f]/.test(key);
const signature = (key, expires) => crypto.createHmac("sha256", secret).update(`${expires}\n${key}`).digest("hex");

function createLocalFileUrl(key, now = Date.now()) {
  if (!validKey(key)) throw new Error("Invalid local file reference");
  const expires = String(now + lifetime);
  const base = (process.env.BACKEND_URL || "http://localhost:5002").replace(/\/$/, "");
  return `${base}/api/applications/local-file/${encodeURIComponent(key)}?expires=${expires}&signature=${signature(key, expires)}`;
}

function serveLocalFile(req, res, next) {
  const key = req.params.key;
  const { expires, signature: supplied } = req.query;
  const now = Date.now();
  if (!validKey(key) || typeof expires !== "string" || !/^\d+$/.test(expires) ||
      +expires < now || +expires > now + lifetime || typeof supplied !== "string" || !/^[a-f0-9]{64}$/.test(supplied) ||
      !crypto.timingSafeEqual(Buffer.from(supplied, "hex"), Buffer.from(signature(key, expires), "hex"))) {
    return res.status(403).json({ error: "This file link is invalid or has expired." });
  }
  res.set("Cache-Control", "private, no-store");
  res.set("Cross-Origin-Resource-Policy", "cross-origin");
  res.sendFile(path.basename(key), { root: path.resolve("uploads"), dotfiles: "deny" }, error => {
    if (error) next(error);
  });
}

module.exports = { createLocalFileUrl, serveLocalFile };
