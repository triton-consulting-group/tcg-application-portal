// Decrypting backups in the browser. The private key never leaves this page: it is only
// handed to the age library here and is never sent to the server.

// The private key from pasted text or a key file. It's found anywhere in the text, so age-keygen's
// comment lines don't matter, even when pasting a whole key file into a one-line box joins the lines.
const IDENTITY = /AGE-SECRET-KEY-(?:PQ-)?1[0-9A-Z]+/;
export const readIdentity = (text) => {
  const match = IDENTITY.exec(String(text || ""));
  if (!match) throw new Error("That doesn't contain an age private key (it starts with AGE-SECRET-KEY-).");
  return match[0];
};

const decryptBytes = async (bytes, identity) => {
  const { Decrypter } = await import("age-encryption");
  const decrypter = new Decrypter();
  try {
    decrypter.addIdentity(identity);
  } catch {
    // The library's message repeats the key, so never pass it on
    throw new Error("That private key isn't valid (check for a typo or a missing part).");
  }
  try {
    return await decrypter.decrypt(new Uint8Array(bytes));
  } catch {
    throw new Error("Couldn't decrypt: wrong key, or the file is damaged.");
  }
};

const gunzip = async (bytes) => {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
};

// Encrypted backup bytes -> the backup payload { version, meta, collections }
export const decryptBackup = async (bytes, identity) => {
  const payload = JSON.parse(new TextDecoder().decode(await gunzip(await decryptBytes(bytes, identity))));
  if (!payload || payload.version !== 1 || !payload.collections) throw new Error("Unrecognized backup format.");
  return payload;
};

// Encrypted text (e.g. the version a restore replaced) -> the original text
export const decryptText = async (bytes, identity) => new TextDecoder().decode(await decryptBytes(bytes, identity));
