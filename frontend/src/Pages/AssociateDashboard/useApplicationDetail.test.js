import { act, renderHook } from "@testing-library/react";
import dashboardApi from "./api";
import useApplicationDetail from "./useApplicationDetail";
jest.mock("./api", () => ({ __esModule: true, default: { getApplication: jest.fn() } }));
const deferred = () => { let resolve, reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };
beforeEach(() => jest.resetAllMocks());

test("does not request a full record until opened; reopening fetches fresh data", async () => {
  const onLoaded = jest.fn(); dashboardApi.getApplication.mockResolvedValue({ data: { _id: "A", reason: "Full essay" } });
  const { result } = renderHook(() => useApplicationDetail(onLoaded));
  expect(dashboardApi.getApplication).not.toHaveBeenCalled();
  await act(async () => result.current.open("A"));
  expect(result.current.selection.application.reason).toBe("Full essay");
  act(() => result.current.close());
  await act(async () => result.current.open("A"));
  expect(dashboardApi.getApplication).toHaveBeenCalledTimes(2);
});
test("a slow A cannot replace B even if cancellation is ignored", async () => {
  const a = deferred(), b = deferred();
  dashboardApi.getApplication.mockReturnValueOnce(a.promise).mockReturnValueOnce(b.promise);
  const onLoaded = jest.fn(); const { result } = renderHook(() => useApplicationDetail(onLoaded));
  act(() => { result.current.open("A"); });
  const firstSignal = dashboardApi.getApplication.mock.calls[0][1];
  act(() => { result.current.open("B"); });
  expect(firstSignal.aborted).toBe(true);
  await act(async () => b.resolve({ data: { _id: "B" } }));
  await act(async () => a.resolve({ data: { _id: "A" } }));
  expect(result.current.selection.application._id).toBe("B");
  expect(onLoaded).toHaveBeenCalledTimes(1);
});
test("closing a pending request prevents it reopening the modal", async () => {
  const request = deferred(); dashboardApi.getApplication.mockReturnValue(request.promise);
  const onLoaded = jest.fn(); const { result } = renderHook(() => useApplicationDetail(onLoaded));
  act(() => { result.current.open("A"); }); act(() => result.current.close());
  await act(async () => request.resolve({ data: { _id: "A" } }));
  expect(result.current.selection).toBeNull(); expect(onLoaded).not.toHaveBeenCalled();
});
test.each([[404, "no longer available"], [403, "no longer have access"], [500, "Please try again"]])("error %s clears data and can retry", async (status, message) => {
  dashboardApi.getApplication.mockRejectedValueOnce({ response: { status } }).mockResolvedValueOnce({ data: { _id: "A" } });
  const onLoaded = jest.fn(); const { result } = renderHook(() => useApplicationDetail(onLoaded));
  await act(async () => result.current.open("A"));
  expect(result.current.selection.error).toContain(message);
  expect(result.current.selection.application).toBeNull();
  await act(async () => result.current.open("A"));
  expect(result.current.selection.application._id).toBe("A");
});
test("a completed status write supersedes an older pending detail response", async () => {
  const request = deferred(); dashboardApi.getApplication.mockReturnValue(request.promise);
  const onLoaded = jest.fn(); const { result } = renderHook(() => useApplicationDetail(onLoaded));
  act(() => { result.current.open("A"); });
  act(() => result.current.replace({ _id: "A", status: "Accepted" }));
  await act(async () => request.resolve({ data: { _id: "A", status: "Under Review" } }));
  expect(result.current.selection.application.status).toBe("Accepted");
});
test("status responses preserve comments added after the write started", async () => {
  dashboardApi.getApplication.mockResolvedValue({ data: { _id: "A", comments: [] } });
  const onLoaded = jest.fn(); const { result } = renderHook(() => useApplicationDetail(onLoaded));
  await act(async () => result.current.open("A"));
  act(() => result.current.updateComments("A", old => [...old, { _id: "new" }]));
  act(() => result.current.replace({ _id: "A", status: "Accepted", comments: [] }));
  expect(result.current.selection.application.comments).toEqual([{ _id: "new" }]);
});
test("unmount invalidates a pending read", async () => {
  const request = deferred(); dashboardApi.getApplication.mockReturnValue(request.promise);
  const onLoaded = jest.fn(); const { result, unmount } = renderHook(() => useApplicationDetail(onLoaded));
  act(() => { result.current.open("A"); }); unmount();
  await act(async () => request.resolve({ data: { _id: "A" } }));
  expect(onLoaded).not.toHaveBeenCalled();
});

test("a comment response from an old modal cannot duplicate a freshly fetched comment", async () => {
  const comment = { _id: "new" };
  dashboardApi.getApplication.mockResolvedValueOnce({ data: { _id: "A", comments: [] } })
    .mockResolvedValueOnce({ data: { _id: "A", comments: [comment] } });
  const onLoaded = jest.fn(); const { result } = renderHook(() => useApplicationDetail(onLoaded));
  await act(async () => result.current.open("A"));
  const oldView = result.current.selection.viewId;
  act(() => result.current.close());
  await act(async () => result.current.open("A"));
  act(() => { expect(result.current.updateComments("A", old => [...old, comment], oldView)).toBe(false); });
  expect(result.current.selection.application.comments).toEqual([comment]);
});
