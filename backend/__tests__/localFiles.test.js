const { createLocalFileUrl, serveLocalFile } = require("../services/localFiles");

function request(url) {
  const parsed = new URL(url);
  return { params: { key: decodeURIComponent(parsed.pathname.split("/").pop()) }, query: Object.fromEntries(parsed.searchParams) };
}
function response() {
  const res = { set: jest.fn(), sendFile: jest.fn(), status: jest.fn(), json: jest.fn() };
  res.status.mockReturnValue(res);
  return res;
}
test("a valid capability serves the local file with private caching", () => {
  const req = request(createLocalFileUrl("uploads/synthetic.pdf"));
  const res = response();
  serveLocalFile(req, res, jest.fn());
  expect(res.sendFile).toHaveBeenCalledWith("synthetic.pdf", expect.objectContaining({ dotfiles: "deny" }), expect.any(Function));
  expect(res.set).toHaveBeenCalledWith("Cache-Control", "private, no-store");
});
test.each(["missing", "tampered", "expired", "traversal"])("rejects %s capabilities", kind => {
  const req = request(createLocalFileUrl("uploads/synthetic.pdf"));
  if (kind === "missing") req.query = {};
  if (kind === "tampered") req.params.key = "uploads/another.pdf";
  if (kind === "expired") req.query.expires = "1";
  if (kind === "traversal") req.params.key = "uploads/../.env";
  const res = response(); serveLocalFile(req, res, jest.fn());
  expect(res.status).toHaveBeenCalledWith(403);
  expect(res.sendFile).not.toHaveBeenCalled();
});
test("cannot issue a local link outside the uploads directory", () => {
  expect(() => createLocalFileUrl("uploads/../.env")).toThrow();
});
