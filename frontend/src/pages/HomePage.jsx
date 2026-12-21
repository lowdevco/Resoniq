import React from "react";
import { Link, useSearchParams } from "react-router-dom";
import TrackGrid from "../components/player/TrackGrid";
import TrackImage from "../components/player/TrackImage";
import useTrackSearch from "../components/Hook/useTrackSearch";
import useRecommendations from "../components/Hook/useRecommendations";
import usePageMeta from "../components/Hook/usePageMeta";
import useBasePath from "../components/Hook/useBasePath";
import { usePlayer } from "../components/player/PlayerContext";
import { useLibrary } from "../lib/library";
import { useServer } from "../components/Hook/useServerWake";
import { useRoomStatus } from "../components/Hook/UseRoom";
import ServerWake from "../components/ServerWake";

function RecentStrip() {
  const { recent } = useLibrary();
  const player = usePlayer();
  const roomStatus = useRoomStatus();
  const base = useBasePath();
  if (recent.length === 0) return null;
  const tracks = recent.slice(0, 8);
  const locked = !player.canControl || (player.inRoom && !roomStatus.authenticated);
  return (
    <section aria-labelledby="recent-heading" className="mb-10">
      <div className="flex items-baseline justify-between mb-4">
        <h2 id="recent-heading" className="text-white font-bold text-xl tracking-tight">Recently played</h2>
        <Link to={`${base}/library#recent`} className="text-xs font-bold text-[#b3b3b3] hover:text-white hover:underline">
          Show all
        </Link>
      </div>
      <ul className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2">
        {tracks.map((track) => (
          <li key={track.videoId}>
            <button
              type="button"
              onClick={() => player.play(track, tracks)}
              disabled={locked}
              className="w-full flex items-center gap-3 bg-white/[0.04] enabled:hover:bg-white/[0.08] rounded-lg overflow-hidden text-left transition"
              aria-label={`Play ${track.title} by ${track.artist}`}
            >
              <TrackImage src={track.thumbnail} seed={track.title} alt="" className="w-14 h-14 object-cover shrink-0" />
              <span className="min-w-0 pr-3">
                <span className="block text-sm font-bold text-white truncate">{track.title}</span>
                <span className="block text-xs text-[#a7a7a7] truncate">{track.artist}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function HomePage() {
  const [params] = useSearchParams();
  const query = (params.get("q") || "").trim();
  const server = useServer();
  const ready = server.status === "ready";
  const { tracks, loading, error, retry } = useTrackSearch(query, ready);
  const recs = useRecommendations(ready && !query);
  const showRecs = !query && recs.hasTaste && (recs.loading || recs.tracks.length > 0);
  const base = useBasePath();

  usePageMeta({
    title: query ? `Search results for “${query}”` : null,
    path: query ? `/?q=${encodeURIComponent(query)}` : "/",
    noindex: Boolean(base) || Boolean(query),
  });

  if (!ready) return <ServerWake status={server.status} elapsed={server.elapsed} onRetry={server.retry} />;

  return (
    <>
      {!query && <RecentStrip />}
      {showRecs && (
        <div className="mb-12">
          <TrackGrid
            title="Made for you"
            tracks={recs.tracks}
            loading={recs.loading}
            loadingCount={6}
            error=""
            headingLevel={1}
            headingId="page-title"
            banner={recs.reason && <p className="text-sm text-[#a7a7a7] -mt-4 mb-6">{recs.reason}</p>}
          />
        </div>
      )}
      <TrackGrid
        title={query ? `Results for “${query}”` : "Trending now"}
        tracks={tracks}
        loading={loading}
        error={error}
        onRetry={retry}
        headingLevel={showRecs ? 2 : 1}
        headingId={showRecs ? "trending-heading" : "page-title"}
        showGuestNotice={!showRecs}
      />
    </>
  );
}

export default HomePage;
