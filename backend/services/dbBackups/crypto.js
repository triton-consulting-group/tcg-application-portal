// age encryption via the official JavaScript implementation (same file format as the `age` CLI).
// The package is ESM-only, so it is loaded with a dynamic import; tests mock this module.
let agePromise;
const loadAge = () => {
  agePromise = agePromise || import("age-encryption");
  return agePromise;
};

// Encrypts bytes to an age public key (age1...). The server only ever holds the public key.
const encryptForRecipient = async (bytes, recipient) => {
  const { Encrypter } = await loadAge();
  const encrypter = new Encrypter();
  encrypter.addRecipient(recipient.trim());
  return Buffer.from(await encrypter.encrypt(new Uint8Array(bytes)));
};

// Decrypts with a private key (AGE-SECRET-KEY-1...). Used only by offline tools, never the server.
const decryptWithIdentity = async (bytes, identity) => {
  const { Decrypter } = await loadAge();
  const decrypter = new Decrypter();
  try {
    decrypter.addIdentity(identity.trim());
  } catch {
    // The library's message repeats the key, so never pass it on
    throw new Error("The private key isn't valid (check for a typo or a missing part)");
  }
  try {
    return Buffer.from(await decrypter.decrypt(new Uint8Array(bytes)));
  } catch {
    throw new Error("Couldn't decrypt: wrong key, or the file is damaged");
  }
};

module.exports = { encryptForRecipient, decryptWithIdentity };
