import React from "react";
import { Link, useParams } from "react-router-dom";
import TrackList, { PlayAllButton } from "../components/player/TrackList";
import TrackImage from "../components/player/TrackImage";
import useApi from "../components/Hook/useApi";
import usePageMeta from "../components/Hook/usePageMeta";
import useBasePath from "../components/Hook/useBasePath";
import { useServer } from "../components/Hook/useServerWake";
import ServerWake from "../components/ServerWake";
import { PageError, PageLoading } from "./PageState";
import { albumPage } from "../../seo/render";

function AlbumPage() {
  const { albumId } = useParams();
  const base = useBasePath();
  const server = useServer();
  const ready = server.status === "ready";
  const { data, error, loading, status, retry } = useApi(ready ? `/music/album/${encodeURIComponent(albumId)}` : null);

  usePageMeta({
    title: data ? `${data.title} by ${data.artist}` : !ready || loading ? "Loading album" : "Album",
    description: data
      ? `Listen to ${data.title}${data.year ? ` (${data.year})` : ""} by ${data.artist} free on Resoniq: ${(data.tracks || []).length} songs, lyrics, and listening parties with friends.`
      : undefined,
    image: data?.thumbnail,
    path: `/album/${encodeURIComponent(albumId)}`,
    noindex: Boolean(base) || Boolean(error),
    jsonLd: data ? albumPage(data, albumId).jsonLd : null,
  });

  if (!ready) return <ServerWake status={server.status} elapsed={server.elapsed} onRetry={server.retry} />;
  if (loading || (!data && !error)) return <PageLoading label="Loading album…" />;
  if (error) return <PageError title="Couldn't load this album" message={error} onRetry={status !== 404 ? retry : undefined} />;

  const tracks = data.tracks || [];

  return (
    <article>
      <header className="flex flex-col sm:flex-row sm:items-end gap-6 mb-8">
        <TrackImage
          src={data.thumbnail}
          seed={data.title}
          alt={`Cover of ${data.title}`}
          className="w-48 h-48 sm:w-56 sm:h-56 rounded-xl object-cover shadow-[0_20px_50px_rgba(0,0,0,0.5)] shrink-0"
        />
        <div className="min-w-0">
          <p className="text-xs font-bold uppercase tracking-widest text-[#b3b3b3]">{data.type || "Album"}</p>
          <h1 id="page-title" tabIndex={-1} className="text-3xl sm:text-5xl font-extrabold text-white tracking-tight break-words outline-none">
            {data.title}
          </h1>
          <p className="mt-3 text-sm text-[#b3b3b3]">
            {data.artistId ? (
              <Link to={`${base}/artist/${encodeURIComponent(data.artistId)}`} className="font-bold text-white hover:underline">
                {data.artist}
              </Link>
            ) : (
              <span className="font-bold text-white">{data.artist}</span>
            )}
            {data.year && <> · {data.year}</>} · {tracks.length} {tracks.length === 1 ? "song" : "songs"}
          </p>
        </div>
      </header>

      <div className="mb-6">
        <PlayAllButton tracks={tracks} />
      </div>

      <TrackList tracks={tracks} label={`Songs on ${data.title}`} showArt={false} showAlbum={false} />
    </article>
  );
}

export default AlbumPage;
