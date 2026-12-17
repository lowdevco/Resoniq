import { useEffect, useState } from "react";
import { apiFetch } from "../../api";

/** GET a JSON endpoint; refetches when the path changes. */
export default function useApi(path) {
  const [state, setState] = useState({ data: null, error: "", loading: Boolean(path), status: 0 });

  useEffect(() => {
    if (!path) return undefined;
    let cancelled = false;
    setState({ data: null, error: "", loading: true, status: 0 });
    apiFetch(path)
      .then(async (response) => {
        const data = await response.json().catch(() => null);
        if (cancelled) return;
        setState(
          response.ok
            ? { data, error: "", loading: false, status: response.status }
            : { data: null, error: data?.error || "Something went wrong.", loading: false, status: response.status }
        );
      })
      .catch(() => {
        if (!cancelled) setState({ data: null, error: "Could not reach the server.", loading: false, status: 0 });
      });
    return () => {
      cancelled = true;
    };
  }, [path]);

  return state;
}
