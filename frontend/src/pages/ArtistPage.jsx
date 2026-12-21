import React, { useState } from "react";
import { useParams } from "react-router-dom";
import TrackList, { PlayAllButton } from "../components/player/TrackList";
import TrackImage from "../components/player/TrackImage";
import useApi from "../components/Hook/useApi";
import usePageMeta from "../components/Hook/usePageMeta";
import useBasePath from "../components/Hook/useBasePath";
import { useServer } from "../components/Hook/useServerWake";
import ServerWake from "../components/ServerWake";
import ReleaseGrid from "./ReleaseGrid";
import { PageError, PageLoading } from "./PageState";
import { artistPage } from "../../seo/render";

function ArtistPage() {
  const { artistId } = useParams();
  const base = useBasePath();
  const server = useServer();
  const ready = server.status === "ready";
  const { data, error, loading, status, retry } = useApi(ready ? `/music/artist/${encodeURIComponent(artistId)}` : null);
  const [expanded, setExpanded] = useState(false);

  usePageMeta({
    title: data ? `${data.name} — songs, albums & lyrics` : !ready || loading ? "Loading artist" : "Artist",
    description: data
      ? data.description || `Listen to ${data.name}'s top songs and albums free on Resoniq, and play them with friends in a listening party.`
      : undefined,
    image: data?.thumbnail,
    path: `/artist/${encodeURIComponent(artistId)}`,
    noindex: Boolean(base) || Boolean(error),
    jsonLd: data ? artistPage(data, artistId).jsonLd : null,
  });

  if (!ready) return <ServerWake status={server.status} elapsed={server.elapsed} onRetry={server.retry} />;
  if (loading || (!data && !error)) return <PageLoading label="Loading artist…" />;
  if (error) return <PageError title="Couldn't load this artist" message={error} onRetry={status !== 404 ? retry : undefined} />;

  const songs = data.songs || [];
  const description = data.description || "";
  const long = description.length > 280;

  return (
    <article>
      <header className="relative -mx-4 -mt-4 sm:-mx-6 sm:-mt-6 mb-8 h-64 sm:h-80 overflow-hidden rounded-t-xl">
        <TrackImage src={data.thumbnail} seed={data.name} alt="" className="absolute inset-0 w-full h-full object-cover object-top" />
        <div className="absolute inset-0 bg-gradient-to-t from-[#0a0a0a] via-[#0a0a0a]/50 to-transparent" />
        <div className="absolute bottom-6 left-6 right-6">
          <p className="text-xs font-bold uppercase tracking-widest text-[#e5e5e5]">Artist</p>
          <h1 id="page-title" tabIndex={-1} className="text-4xl sm:text-6xl font-extrabold text-white tracking-tight outline-none drop-shadow-lg">
            {data.name}
          </h1>
        </div>
      </header>

      <div className="flex items-center gap-4 mb-8">
        <PlayAllButton tracks={songs} label="Play top songs" />
      </div>

      {songs.length > 0 && (
        <section aria-labelledby="top-songs">
          <h2 id="top-songs" className="text-white font-bold text-xl tracking-tight mb-3">Popular songs</h2>
          <TrackList tracks={songs} label={`Popular songs by ${data.name}`} />
        </section>
      )}

      <ReleaseGrid id="albums" title="Albums" releases={data.albums} />
      <ReleaseGrid id="singles" title="Singles & EPs" releases={data.singles} />

      {description && (
        <section aria-labelledby="about" className="mt-10 max-w-3xl">
          <h2 id="about" className="text-white font-bold text-xl tracking-tight mb-3">About</h2>
          <p id="about-text" className="text-[#b3b3b3] leading-relaxed whitespace-pre-line">
            {long && !expanded ? `${description.slice(0, 280).trimEnd()}…` : description}
          </p>
          {long && (
            <button
              type="button"
              aria-expanded={expanded}
              aria-controls="about-text"
              onClick={() => setExpanded((v) => !v)}
              className="mt-2 text-sm font-bold text-white hover:underline"
            >
              {expanded ? "Show less" : "Read more"}
            </button>
          )}
        </section>
      )}
    </article>
  );
}

export default ArtistPage;
