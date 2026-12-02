const loadWithEnv = (env) => {
  const saved = { ...process.env };
  Object.assign(process.env, env);
  let mod;
  jest.isolateModules(() => {
    jest.spyOn(console, "log").mockImplementation(() => {});
    // keep the startup HeadBucket probe off the network
    jest.spyOn(require("@aws-sdk/client-s3").S3Client.prototype, "send").mockResolvedValue({});
    mod = require("../config/s3Config");
  });
  process.env = saved;
  return mod;
};

const S3_ENV = {
  AWS_ACCESS_KEY_ID: "AKIDEXAMPLE",
  AWS_SECRET_ACCESS_KEY: "secret",
  S3_BUCKET_NAME: "test-bucket",
  AWS_REGION: "us-west-1"
};

afterEach(() => jest.restoreAllMocks());

test("getSignedUrl resolves to a presigned GET URL for the key", async () => {
  const cfg = loadWithEnv(S3_ENV);
  jest.spyOn(console, "error").mockImplementation(() => {});
  const url = await cfg.getSignedUrl("resumes/1-a.pdf", 600);
  expect(url).toMatch(/^https:\/\/.*test-bucket.*resumes\/1-a\.pdf\?/);
  expect(url).toContain("X-Amz-Expires=600");
  expect(url).toContain("X-Amz-Signature=");
});

test("deleteFile sends a DeleteObject command and reports success or failure", async () => {
  const cfg = loadWithEnv(S3_ENV);
  jest.spyOn(console, "error").mockImplementation(() => {});
  const send = jest.spyOn(cfg.s3Client, "send").mockResolvedValue({});
  expect(await cfg.deleteFile("resumes/1-a.pdf")).toBe(true);
  expect(send.mock.calls.at(-1)[0].input).toEqual({ Bucket: "test-bucket", Key: "resumes/1-a.pdf" });
  send.mockRejectedValue(new Error("nope"));
  expect(await cfg.deleteFile("resumes/1-a.pdf")).toBe(false);
});

test("loads without AWS env vars and exposes no client", () => {
  const cfg = loadWithEnv({ AWS_ACCESS_KEY_ID: "", AWS_SECRET_ACCESS_KEY: "", S3_BUCKET_NAME: "" });
  expect(cfg.isS3Configured()).toBe(false);
  expect(cfg.s3Client).toBeNull();
  expect(cfg.s3).toBeUndefined();
});
