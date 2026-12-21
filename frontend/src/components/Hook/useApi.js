import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch } from "../../api";
import { useServer } from "./useServerWake";

/** GET a JSON endpoint; refetches when the path changes or retry is called. */
export default function useApi(path) {
  const server = useServer();
  const triggerWakeRef = useRef(server.triggerWake);
  triggerWakeRef.current = server.triggerWake;

  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState({ data: null, error: "", loading: Boolean(path), status: 0 });

  useEffect(() => {
    if (!path) {
      setState({ data: null, error: "", loading: false, status: 0 });
      return undefined;
    }
    const controller = new AbortController();
    setState({ data: null, error: "", loading: true, status: 0 });
    apiFetch(path, { signal: controller.signal })
      .then(async (response) => {
        const data = await response.json().catch(() => null);
        if (controller.signal.aborted) return;
        if (!response.ok) {
          if (response.status >= 502 && response.status <= 504) {
            triggerWakeRef.current?.();
          }
          setState({ data: null, error: data?.error || "Something went wrong.", loading: false, status: response.status });
          return;
        }
        if (!data || typeof data !== "object") {
          setState({ data: null, error: "Unexpected response from the server.", loading: false, status: response.status });
          return;
        }
        setState({ data, error: "", loading: false, status: response.status });
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        triggerWakeRef.current?.();
        setState({ data: null, error: "Could not reach the server.", loading: false, status: 0 });
      });
    return () => {
      controller.abort();
    };
  }, [path, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  return { ...state, retry };
}
