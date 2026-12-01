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

test("hands off after 1024 bytes without waiting for the whole upload", async () => {
  const inner = makeInner();
  const source = new PassThrough();
  withSignatureCheck(inner)._handleFile({}, makeFile("a.pdf", source), () => {});
  source.write(Buffer.from("%PDF-1.7"));
  await new Promise((r) => setImmediate(r));
  expect(inner._handleFile).not.toHaveBeenCalled(); // still waiting for more bytes
  source.write(Buffer.alloc(1100, 0x41));
  await new Promise((r) => setImmediate(r));
  expect(inner._handleFile).toHaveBeenCalledTimes(1); // source has not ended
  source.end();
});

test("a PDF with junk before the marker is streamed intact", async () => {
  const inner = makeInner();
  const body = Buffer.concat([Buffer.alloc(90, 0x20), Buffer.from("%PDF-1.4\n"), Buffer.alloc(5000, 0x42)]);
  const source = new PassThrough();
  const pending = run(withSignatureCheck(inner), "a.pdf", source);
  source.end(body);
  expect((await pending).err).toBeNull();
  expect((await inner.received).equals(body)).toBe(true);
});

test("a short real file (300-byte PNG named .jpg) is checked on what exists and streamed intact", async () => {
  const inner = makeInner();
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(292, 7)]);
  const source = new PassThrough();
  const pending = run(withSignatureCheck(inner), "photo.jpg", source);
  source.write(png.subarray(0, 100));
  source.end(png.subarray(100));
  const { err } = await pending;
  expect(err).toBeNull();
  expect((await inner.received).equals(png)).toBe(true);
});

test("%PDF- after the first 1024 bytes is rejected", async () => {
  const inner = makeInner();
  const source = new PassThrough();
  const pending = run(withSignatureCheck(inner), "a.pdf", source);
  source.end(Buffer.concat([Buffer.alloc(1024, 0x41), Buffer.from("%PDF-1.4")]));
  expect((await pending).err.code).toBe("UPLOAD_REJECTED");
  expect(inner._handleFile).not.toHaveBeenCalled();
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

test("an error after the hand-off reaches the inner storage instead of leaving it waiting", async () => {
  // Like multer-s3: consume the stream and report a stream error through the callback.
  const inner = {
    _handleFile: jest.fn((req, file, cb) => {
      file.stream.on("data", () => {});
      file.stream.on("error", (err) => cb(err));
      file.stream.on("end", () => cb(null, { ok: true }));
    }),
    _removeFile: jest.fn()
  };
  const source = new PassThrough();
  const pending = run(withSignatureCheck(inner), "a.pdf", source);
  source.write(Buffer.concat([Buffer.from("%PDF-1.4\n"), Buffer.alloc(2000, 0x41)]));
  await new Promise((r) => setImmediate(r));
  expect(inner._handleFile).toHaveBeenCalled();
  source.destroy(new Error("client aborted"));
  const { err } = await pending;
  expect(err.message).toBe("client aborted");
});

test("_removeFile delegates", () => {
  const inner = makeInner();
  const cb = jest.fn();
  withSignatureCheck(inner)._removeFile({}, { a: 1 }, cb);
  expect(inner._removeFile).toHaveBeenCalledWith({}, { a: 1 }, cb);
});

test("with no usable extension the file's MIME type picks the family, and the bytes are still checked", async () => {
  const mk = (name, mimetype, stream) => Object.defineProperty({ originalname: name, mimetype }, "stream", { value: stream });
  const attempt = (name, mimetype, body) =>
    new Promise((resolve) => {
      const inner = makeInner();
      const source = new PassThrough();
      withSignatureCheck(inner)._handleFile({}, mk(name, mimetype, source), (err) => resolve({ err, inner }));
      source.end(body);
    });
  const ok = await attempt("My Resume", "application/pdf", Buffer.from("%PDF-1.4 hello"));
  expect(ok.err).toBeNull();
  expect((await ok.inner.received).toString()).toBe("%PDF-1.4 hello");
  const exe = await attempt("resume", "application/pdf", Buffer.from("MZ this is a program"));
  expect(exe.err.code).toBe("UPLOAD_REJECTED");
  const none = await attempt("resume", "application/octet-stream", Buffer.from("%PDF-1.4 hello"));
  expect(none.err.code).toBe("UPLOAD_REJECTED");
});

test("the inner storage gets the content type found from the bytes", async () => {
  const mk = (name, mimetype, stream) => Object.defineProperty({ originalname: name, mimetype }, "stream", { value: stream });
  const typeFor = (name, mimetype, body) =>
    new Promise((resolve) => {
      const inner = makeInner();
      const source = new PassThrough();
      withSignatureCheck(inner)._handleFile({}, mk(name, mimetype, source), () => {});
      source.end(body);
      setImmediate(() => setImmediate(() => resolve(inner._handleFile.mock.calls[0] && inner._handleFile.mock.calls[0][1].detectedContentType)));
    });
  const webp = Buffer.concat([Buffer.from("RIFF"), Buffer.from([8, 0, 0, 0]), Buffer.from("WEBPVP8 ")]);
  expect(await typeFor("p.jpg", "image/jpeg", webp)).toBe("image/webp");
  expect(await typeFor("p.pdf", "", Buffer.from("%PDF-1.4"))).toBe("application/pdf");
  expect(await typeFor("c.doc", "", Buffer.from([0x50, 0x4b, 0x03, 0x04, 0]))).toBe(
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  );
});
