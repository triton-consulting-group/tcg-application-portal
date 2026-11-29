import { useCallback, useEffect, useRef, useState } from "react";
import dashboardApi from "./api";

export default function useApplicationDetail(onLoaded, cycleRef) {
  const [selection, setSelection] = useState(null);
  const current = useRef(null);
  const request = useRef({ version: 0, controller: null });
  const store = useCallback(value => { current.current = value; setSelection(value); }, []);
  const invalidate = useCallback(() => {
    request.current.controller?.abort();
    return ++request.current.version;
  }, []);
  const close = useCallback(() => { invalidate(); store(null); }, [invalidate, store]);
  const open = useCallback(async id => {
    const version = invalidate();
    const controller = new AbortController();
    request.current.controller = controller;
    store({ id, viewId: version, loading: true, application: null, error: null });
    try {
      const { data } = await dashboardApi.getApplication(id, controller.signal, cycleRef?.current);
      if (version !== request.current.version) return;
      if (!data || data._id !== id) throw new Error("Unexpected application response");
      store({ id, viewId: version, loading: false, application: data, error: null });
      onLoaded(data);
    } catch (failure) {
      if (version !== request.current.version) return;
      const status = failure.response?.status;
      const error = status === 404 ? "This application is no longer available." :
        status === 401 || status === 403 ? "You no longer have access to this application." :
          "Could not load this application. Please try again.";
      store({ id, viewId: version, loading: false, application: null, error });
    }
  }, [invalidate, onLoaded, store, cycleRef]);
  const replace = useCallback(application => {
    if (current.current?.id !== application._id) return;
    // A completed write supersedes any older detail read still in flight.
    invalidate();
    const existing = current.current.application;
    const changed = Object.fromEntries(["status", "statusHistory", "updatedAt", "phoneNumber", "emailSent", "emailSentAt", "emailError"]
      .filter(key => application[key] !== undefined).map(key => [key, application[key]]));
    const next = existing ? { ...existing, ...changed } : application;
    store({ id: application._id, viewId: current.current.viewId, application: next, loading: false, error: null });
  }, [invalidate, store]);
  const updateComments = useCallback((id, updater, viewId) => {
    // A response from a closed modal must not append an already-fetched comment
    // to a newly opened view of the same applicant.
    if (current.current?.id === id && viewId !== undefined && current.current.viewId !== viewId) return false;
    const application = current.current?.application;
    if (application?._id !== id) return true;
    const updated = { ...application, comments: updater(application.comments || []) };
    store({ ...current.current, application: updated });
    onLoaded(updated);
    return true;
  }, [onLoaded, store]);
  useEffect(() => {
    const pending = request;
    return () => { pending.current.version++; pending.current.controller?.abort(); };
  }, []);
  return { selection, open, close, replace, updateComments };
}
