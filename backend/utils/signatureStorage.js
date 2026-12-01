// Multer StorageEngine wrapper that checks a file's leading bytes before
// handing it to the real storage (multer-s3 or disk). Only the first few bytes
// are held in memory; the rest of the upload streams straight through.
const { PassThrough } = require("stream");
const { SIGNATURE_BYTES_NEEDED, detectContentType, resolveFamily } = require("./fileSignature");

const BAD_CONTENT_MESSAGE =
  "❌ That file doesn't look like a real PDF, Word document or image (JPG, PNG, WebP). Please re-export it and try again.";

// code lets the route's upload error handler answer with a 400 and this message.
const uploadRejected = (message) => Object.assign(new Error(message), { code: "UPLOAD_REJECTED" });

// Reads until at least `needed` bytes (or end of stream) and resolves with the
// bytes read so far. The stream is paused afterwards, so nothing is lost.
const peek = (stream, needed) =>
  new Promise((resolve, reject) => {
    const chunks = [];
    let length = 0;
    const done = (ended) => {
      stream.off("data", onData);
      stream.off("end", onEnd);
      stream.off("error", onError);
      stream.pause();
      resolve({ head: Buffer.concat(chunks, length), ended });
    };
    const onData = (chunk) => {
      chunks.push(chunk);
      length += chunk.length;
      if (length >= needed) done(false);
    };
    const onEnd = () => done(true);
    const onError = (err) => {
      stream.off("data", onData);
      stream.off("end", onEnd);
      reject(err);
    };
    stream.on("data", onData);
    stream.once("end", onEnd);
    stream.once("error", onError);
  });

const withSignatureCheck = (inner) => ({
  _handleFile(req, file, cb) {
    const family = resolveFamily(file.originalname, file.mimetype);
    const source = file.stream;
    peek(source, SIGNATURE_BYTES_NEEDED).then(
      ({ head, ended }) => {
        const detectedContentType = detectContentType(family, head);
        if (!detectedContentType) {
          source.resume(); // drain so busboy can finish the request
          return cb(uploadRejected(BAD_CONTENT_MESSAGE));
        }
        // Put the peeked bytes back in front of the rest of the stream.
        const replay = new PassThrough();
        replay.write(head);
        if (ended) replay.end();
        else {
          // pipe() does not forward errors; without this an aborted upload leaves the inner storage waiting forever.
          source.once("error", (err) => replay.destroy(err));
          source.pipe(replay);
        }
        // multer defines file.stream as read-only, so hand the inner storage a copy. The copy also records
        // the content type found from the checked bytes, for the storage to use instead of sniffing.
        inner._handleFile(req, Object.assign({}, file, { stream: replay, detectedContentType }), cb);
      },
      (err) => cb(err)
    );
  },
  _removeFile(req, file, cb) {
    inner._removeFile(req, file, cb);
  }
});

module.exports = { withSignatureCheck, uploadRejected, BAD_CONTENT_MESSAGE };
