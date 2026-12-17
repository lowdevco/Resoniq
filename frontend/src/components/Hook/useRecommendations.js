import { useEffect, useMemo, useState } from "react";
import { apiFetch } from "../../api";
import { useLibrary } from "../../lib/library";
import { blend, dayNumber, pickSeeds, reasonFor, tasteProfile } from "../../lib/recommend";

const radioCache = new Map();

export function loadRadio(videoId) {
  if (!radioCache.has(videoId)) {
    const request = apiFetch(`/music/radio/${encodeURIComponent(videoId)}`)
      .then((r) => (r.ok ? r.json() : []))
      .catch(() => [])
      .then((list) => {
        if (!Array.isArray(list) || list.length === 0) radioCache.delete(videoId); // retry next time
        return Array.isArray(list) ? list : [];
      });
    radioCache.set(videoId, request);
  }
  return radioCache.get(videoId);
}

/** "Made for you" picks. The library is read once per visit to Home so liking a pick doesn't reshuffle the list. */
export default function useRecommendations(enabled) {
  const library = useLibrary();
  const [snapshot] = useState(library);
  const day = dayNumber();
  const profile = useMemo(() => tasteProfile(snapshot), [snapshot]);
  const seeds = useMemo(() => pickSeeds(profile, day), [profile, day]);
  const seedKey = seeds.map((s) => s.videoId).join(",");
  const [state, setState] = useState({ tracks: [], loading: false });

  useEffect(() => {
    if (!enabled || seeds.length === 0) return undefined;
    let cancelled = false;
    setState((s) => ({ ...s, loading: true }));
    Promise.all(seeds.map((s) => loadRadio(s.videoId))).then((radios) => {
      if (!cancelled) setState({ tracks: blend({ seeds, radios, library: snapshot, profile }), loading: false });
    });
    return () => {
      cancelled = true;
    };
  }, [enabled, seedKey]); // eslint-disable-line react-hooks/exhaustive-deps

  return { ...state, hasTaste: seeds.length > 0, reason: reasonFor(seeds) };
}
