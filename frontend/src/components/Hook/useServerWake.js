import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { apiFetch } from "../../api";

export const WAKING_AFTER_MS = 1500;
export const GIVE_UP_AFTER_MS = 90000;
export const STALE_AFTER_MS = 10 * 60 * 1000; // below Render free tier's ~15m sleep
const WAKE_COOLDOWN_MS = 30000;
const REQUEST_TIMEOUT_MS = 15000;
const RETRY_DELAY_MS = 2000;

let serverAwakeAt = 0;

function isServerFresh() {
  return serverAwakeAt > 0 && Date.now() - serverAwakeAt < STALE_AFTER_MS;
}

// Shared so pages and the search box can adapt while the free server is starting.
export const ServerContext = createContext({
  status: "ready",
  elapsed: 0,
  retry: () => {},
  triggerWake: () => {},
});
export const useServer = () => useContext(ServerContext);

function useServerWake() {
  const [status, setStatus] = useState(() => (isServerFresh() ? "ready" : "checking"));
  const [elapsed, setElapsed] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const statusRef = useRef(status);
  statusRef.current = status;

  useEffect(() => {
    if (isServerFresh() && attempt === 0) return undefined;
    let cancelled = false;
    let startedOnce = false;
    let tick = null;
    let wakeTimer = null;
    let retryTimer = null;
    let activeController = null;

    const finish = (result) => {
      if (result === "ready") serverAwakeAt = Date.now();
      clearInterval(tick);
      clearTimeout(wakeTimer);
      if (!cancelled) setStatus(result);
    };

    const startWakeCheck = () => {
      if (cancelled || startedOnce) return;
      startedOnce = true;
      const started = Date.now();
      setStatus("checking");
      setElapsed(0);

      tick = setInterval(() => setElapsed(Math.floor((Date.now() - started) / 1000)), 1000);
      wakeTimer = setTimeout(() => {
        if (!cancelled) setStatus((s) => (s === "checking" ? "waking" : s));
      }, WAKING_AFTER_MS);

      const ping = async () => {
        if (typeof navigator !== "undefined" && navigator.onLine === false) {
          finish("offline");
          return;
        }
        const controller = new AbortController();
        activeController = controller;
        const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
        const response = await apiFetch(`/api/health?t=${Date.now()}`, {
          auth: false,
          signal: controller.signal,
          cache: "no-store",
        }).catch(() => null);
        clearTimeout(timeout);
        if (activeController === controller) activeController = null;
        if (response?.ok) {
          finish("ready");
          return;
        }
        if (cancelled) return;
        if (Date.now() - started >= GIVE_UP_AFTER_MS) {
          finish("offline");
          return;
        }
        retryTimer = setTimeout(ping, RETRY_DELAY_MS);
      };

      ping();
    };

    const onVisibility = () => {
      if (typeof document !== "undefined" && !document.hidden) startWakeCheck();
    };
    const onOnline = () => {
      if (!cancelled && !activeController && !isServerFresh()) {
        setAttempt((n) => n + 1);
      }
    };

    if (typeof window !== "undefined") window.addEventListener("online", onOnline);
    if (typeof document !== "undefined" && document.hidden) {
      document.addEventListener("visibilitychange", onVisibility);
    } else {
      startWakeCheck();
    }

    return () => {
      cancelled = true;
      clearInterval(tick);
      clearTimeout(wakeTimer);
      clearTimeout(retryTimer);
      activeController?.abort();
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisibility);
      if (typeof window !== "undefined") window.removeEventListener("online", onOnline);
    };
  }, [attempt]);

  const retry = useCallback(() => {
    serverAwakeAt = 0;
    setAttempt((n) => n + 1);
  }, []);

  const triggerWake = useCallback(() => {
    if (statusRef.current !== "ready") return;
    // Only re-wake when stale or outside cooldown after a verified /api/health 200.
    if (serverAwakeAt > 0 && Date.now() - serverAwakeAt < WAKE_COOLDOWN_MS) return;
    serverAwakeAt = 0;
    setAttempt((n) => n + 1);
  }, []);

  return { status, elapsed, retry, triggerWake };
}

export default useServerWake;
