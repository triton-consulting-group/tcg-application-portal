const { PassThrough } = require("stream");
const { withSignatureCheck, BAD_CONTENT_MESSAGE } = require("../utils/signatureStorage");

const collect = (stream) =>
  new Promise((resolve, reject) => {
    const chunks = [];
    stream.on("data", (c) => chunks.push(c));
    stream.on("end", () => resolve(Buffer.concat(chunks)));
    stream.on("error", reject);
  });

const makeInner = () => {
  const inner = {
    received: null,
    _handleFile: jest.fn((req, file, cb) => {
      inner.received = collect(file.stream);
      inner.received.then(() => cb(null, { ok: true }));
    }),
    _removeFile: jest.fn((req, file, cb) => cb(null))
  };
  return inner;
};

// multer defines file.stream as a read-only property; mirror that.
const makeFile = (name, stream) =>
  Object.defineProperty({ originalname: name }, "stream", { value: stream, enumerable: false });

const run = (storage, name, source) =>
  new Promise((resolve) => {
    storage._handleFile({}, makeFile(name, source), (err, info) => resolve({ err, info }));
  });

test("a real PDF is streamed to the inner storage byte for byte", async () => {
  const inner = makeInner();
  const body = Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(300000, 0x42), Buffer.from("%%EOF")]);
  const source = new PassThrough();
  const pending = run(withSignatureCheck(inner), "résumé.PDF", source);
  // Awkward chunking: the signature is split across the first writes.
  source.write(body.subarray(0, 2));
  source.write(body.subarray(2, 4));
  source.write(body.subarray(4, 100000));
  source.write(body.subarray(100000));
  source.end();
  const { err, info } = await pending;
  expect(err).toBeNull();
  expect(info).toEqual({ ok: true });
  expect((await inner.received).equals(body)).toBe(true);
});

test("hands off after 8 bytes without waiting for the whole upload", async () => {
  const inner = makeInner();
  const source = new PassThrough();
  withSignatureCheck(inner)._handleFile({}, makeFile("a.pdf", source), () => {});
  source.write(Buffer.from("%PDF-1.7"));
  await new Promise((r) => setImmediate(r));
  expect(inner._handleFile).toHaveBeenCalledTimes(1); // source has not ended
  source.end();
});

test("a file shorter than 8 bytes with a valid header still passes", async () => {
  const inner = makeInner();
  const source = new PassThrough();
  const pending = run(withSignatureCheck(inner), "a.pdf", source);
  source.end(Buffer.from("%PDF-"));
  const { err } = await pending;
  expect(err).toBeNull();
  expect((await inner.received).toString()).toBe("%PDF-");
});

test("a renamed text file is rejected, drained, and never reaches the inner storage", async () => {
  const inner = makeInner();
  const source = new PassThrough();
  const pending = run(withSignatureCheck(inner), "notes.pdf", source);
  source.write(Buffer.from("just some text pretending"));
  source.end(Buffer.alloc(100000));
  const { err } = await pending;
  expect(err.code).toBe("UPLOAD_REJECTED");
  expect(err.message).toBe(BAD_CONTENT_MESSAGE);
  expect(inner._handleFile).not.toHaveBeenCalled();
  await new Promise((r) => setImmediate(r));
  expect(source.readableFlowing).toBe(true); // being drained
});

test("an empty file is rejected", async () => {
  const inner = makeInner();
  const source = new PassThrough();
  const pending = run(withSignatureCheck(inner), "a.pdf", source);
  source.end();
  expect((await pending).err.code).toBe("UPLOAD_REJECTED");
});

test("a stream error is passed on", async () => {
  const inner = makeInner();
  const source = new PassThrough();
  const pending = run(withSignatureCheck(inner), "a.pdf", source);
  source.destroy(new Error("boom"));
  expect((await pending).err.message).toBe("boom");
});

test("_removeFile delegates", () => {
  const inner = makeInner();
  const cb = jest.fn();
  withSignatureCheck(inner)._removeFile({}, { a: 1 }, cb);
  expect(inner._removeFile).toHaveBeenCalledWith({}, { a: 1 }, cb);
});
