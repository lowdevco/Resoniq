import React, { useEffect, useState } from "react";
import { FaChevronDown } from "react-icons/fa";
import TrackImage from "./TrackImage";
import LikeButton from "./LikeButton";
import { AlbumLink, ArtistLink } from "./TrackLinks";
import { usePlayer } from "./PlayerContext";
import useApi from "../Hook/useApi";

function Lyrics({ videoId }) {
  const { data, error, loading, status, retry } = useApi(`/music/lyrics/${encodeURIComponent(videoId)}`);
  if (loading) return <p className="text-[#a7a7a7] text-sm" role="status">Loading lyrics…</p>;
  if (status === 404) return <p className="text-[#a7a7a7] text-sm">No lyrics available for this song.</p>;
  if (error) {
    return (
      <div className="flex flex-col items-start gap-2">
        <p className="text-red-400 text-sm" role="alert">{error}</p>
        <button type="button" onClick={retry} className="text-xs font-bold text-white underline hover:text-brand-text">
          Try again
        </button>
      </div>
    );
  }
  return (
    <div>
      <p className="whitespace-pre-line text-lg sm:text-xl leading-relaxed text-white font-semibold">{data.lyrics}</p>
      {data.source && <p className="text-[11px] text-[#a7a7a7] mt-6">{data.source}</p>}
    </div>
  );
}

function NowPlaying() {
  const player = usePlayer();
  const track = player.currentTrack;
  const [showLyrics, setShowLyrics] = useState(false);
  const close = player.closeNowPlaying;

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === "Escape" && !e.defaultPrevented && !document.querySelector('dialog[open], [role="dialog"]')) close();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [close]);

  if (!track) return null;

  return (
    <section
      aria-labelledby="now-playing-title"
      className="absolute inset-0 flex flex-col lg:flex-row items-center [justify-content:safe_center] gap-6 lg:gap-12 px-6 pt-4 lg:pt-16 pb-[calc(7rem+var(--safe-bottom))] lg:pb-12 overflow-y-auto animate-fade-in"
    >
      <button
        onClick={close}
        className="sticky top-0 self-start shrink-0 lg:absolute lg:top-6 lg:left-8 text-white hover:text-brand transition p-2 bg-[#1f1f1f] shadow-lg rounded-full hover:bg-[#2a2a2a] z-10"
        aria-label="Close now playing"
        title="Close (Esc)"
      >
        <FaChevronDown className="text-xl" aria-hidden />
      </button>

      <div className="flex flex-col items-center gap-5 shrink-0 max-w-full">
        <span className="text-[11px] sm:text-xs text-brand-text uppercase tracking-widest font-bold" aria-hidden>
          Now Playing
        </span>
        <div className="w-[min(78vw,380px,40dvh)] aspect-square">
          <TrackImage
            src={track.thumbnail}
            seed={track.title}
            alt={track.album ? `Cover of ${track.album}` : ""}
            className="w-full h-full rounded-2xl shadow-[0_20px_50px_rgba(0,0,0,0.5)] object-cover"
          />
        </div>
        <div className="w-[min(78vw,380px)] text-center">
          <h2 id="now-playing-title" className="text-2xl sm:text-3xl text-white font-bold line-clamp-2 break-words tracking-tight">
            {track.title}
          </h2>
          <p className="text-base sm:text-lg text-[#b3b3b3] mt-1 font-medium truncate">
            <ArtistLink track={track} />
            {track.album && (
              <>
                <span aria-hidden> · </span>
                <AlbumLink track={track} />
              </>
            )}
          </p>
          <div className="flex items-center justify-center gap-2 mt-3">
            <LikeButton track={track} size="text-xl" />
            <button
              type="button"
              aria-expanded={showLyrics}
              aria-controls="lyrics-panel"
              onClick={() => setShowLyrics((v) => !v)}
              className={`px-4 py-1.5 rounded-full text-sm font-bold border transition ${
                showLyrics ? "bg-white text-black border-white" : "text-white border-white/20 hover:border-white/50"
              }`}
            >
              Lyrics
            </button>
          </div>
        </div>
      </div>

      {showLyrics && (
        <div
          id="lyrics-panel"
          role="region"
          aria-label={`Lyrics for ${track.title}`}
          tabIndex={0}
          className="w-full lg:flex-1 lg:w-auto min-w-0 max-w-xl max-h-[45dvh] lg:max-h-[60dvh] overflow-y-auto bg-black/30 border border-white/[0.06] rounded-2xl p-6"
        >
          <Lyrics key={track.videoId} videoId={track.videoId} />
        </div>
      )}
    </section>
  );
}

export default NowPlaying;
