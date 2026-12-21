import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch } from "../../api";
import { dayNumber } from "../../lib/recommend";
import { useServer } from "./useServerWake";

const DEFAULT_QUERIES = [
  "Top Global Hits",
  "Viral Pop Songs 2026",
  "Lo-Fi Beats to Relax",
  "Trending Hip Hop",
  "EDM Party Anthems",
  "Acoustic Covers",
  "Chill Vibes",
  "Best RnB Hits",
];

function useTrackSearch(query, enabled = true) {
  const server = useServer();
  const triggerWakeRef = useRef(server.triggerWake);
  triggerWakeRef.current = server.triggerWake;

  const [attempt, setAttempt] = useState(0);
  const [tracks, setTracks] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!enabled) return undefined;
    const trimmed = query?.trim();
    // Trending changes once a day, not on every reload.
    const q = trimmed || DEFAULT_QUERIES[dayNumber() % DEFAULT_QUERIES.length];
    const controller = new AbortController();

    setLoading(true);
    setError("");
    apiFetch(`/music/search?q=${encodeURIComponent(q)}`, { signal: controller.signal })
      .then(async (response) => {
        const data = await response.json().catch(() => null);
        if (controller.signal.aborted) return;
        if (!response.ok) {
          if (response.status >= 502 && response.status <= 504) {
            triggerWakeRef.current?.();
          }
          setError(
            response.status === 429
              ? "Too many searches. Please wait a moment."
              : data?.error || "Search failed."
          );
          return;
        }
        if (!Array.isArray(data)) {
          setError("Unexpected response from the server.");
          return;
        }
        setTracks(data);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        triggerWakeRef.current?.();
        setError("Could not reach the server.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => {
      controller.abort();
    };
  }, [query, enabled, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  return { tracks, loading, error, retry };
}

export default useTrackSearch;
