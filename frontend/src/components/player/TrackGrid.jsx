import React from "react";
import { FaPlay, FaPause, FaMusic } from "react-icons/fa";
import TrackImage from "./TrackImage";
import TrackMenu from "./TrackMenu";
import { ArtistLink } from "./TrackLinks";
import { usePlayer } from "./PlayerContext";
import { useRoomStatus } from "../Hook/UseRoom";

const GRID = "grid max-[450px]:grid-cols-1 max-[450px]:gap-1 grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4 sm:gap-6";

function LoadingGrid({ count = 24 }) {
  return (
    <div className={GRID} aria-hidden>
      {[...Array(count)].map((_, i) => (
        <div key={i} className="animate-pulse flex max-[450px]:flex-row max-[450px]:items-center flex-col gap-3">
          <div className="max-[450px]:w-14 max-[450px]:h-14 max-[450px]:shrink-0 w-full aspect-square bg-white/5 rounded-md"></div>
          <div className="flex flex-col gap-2 w-full">
            <div className="h-4 bg-white/5 rounded w-3/4"></div>
            <div className="h-3 bg-white/5 rounded w-1/2"></div>
          </div>
        </div>
      ))}
    </div>
  );
}

function TrackCard({ track, list, guest }) {
  const player = usePlayer();
  const isCurrent = player.currentTrack?.videoId === track.videoId;
  const showPause = isCurrent && player.isPlaying;
  const action = showPause ? "Pause" : "Play";
  return (
    <li className="relative group/card flex flex-col max-[450px]:flex-row max-[450px]:items-center p-3 max-[450px]:px-2 max-[450px]:py-1.5 sm:p-4 rounded-xl transition-colors hover:bg-white/[0.04] focus-within:bg-white/[0.04] data-[current=true]:bg-white/[0.08]" data-current={isCurrent}>
      <button
        type="button"
        onClick={() => player.play(track, list)}
        disabled={guest}
        aria-label={`${action} ${track.title} by ${track.artist}`}
        aria-current={isCurrent ? "true" : undefined}
        className="group text-left flex max-[450px]:flex-row max-[450px]:items-center flex-col enabled:cursor-pointer disabled:cursor-default max-[450px]:flex-1 min-w-0"
      >
        <span className="relative block max-[450px]:w-14 max-[450px]:h-14 max-[450px]:mb-0 max-[450px]:mr-4 max-[450px]:shrink-0 w-full aspect-square mb-3 sm:mb-4 shadow-lg overflow-hidden rounded-md bg-black border border-white/5">
          <TrackImage
            src={track.thumbnail}
            seed={track.title}
            alt=""
            className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105"
          />
          {!guest && (
            <span
              aria-hidden
              className={`absolute bottom-2 right-2 max-[450px]:hidden bg-brand text-white w-10 sm:w-12 h-10 sm:h-12 rounded-full flex items-center justify-center shadow-xl shadow-brand/40 transition-all duration-300 transform ${
                showPause
                  ? "opacity-100 translate-y-0"
                  : "opacity-0 translate-y-2 group-hover:opacity-100 group-hover:translate-y-0 group-focus-visible:opacity-100 group-focus-visible:translate-y-0"
              }`}
            >
              {showPause ? <FaPause className="text-sm sm:text-lg" /> : <FaPlay className="text-sm sm:text-lg ml-1" />}
            </span>
          )}
          <span aria-hidden className={`absolute inset-0 bg-black/60 hidden max-[450px]:flex items-center justify-center transition-opacity duration-300 ${isCurrent ? "opacity-100" : "opacity-0"}`}>
            {showPause ? <FaPause className="text-brand text-xl" /> : <FaPlay className="text-brand text-xl ml-1" />}
          </span>
        </span>
        <span className="flex flex-col min-w-0">
          <span
            className={`font-bold text-sm sm:text-base line-clamp-2 break-words transition-colors max-[450px]:truncate max-[450px]:block ${
              isCurrent ? "text-brand-text" : "text-white"
            }`}
          >
            {track.title}
          </span>
          <span className="hidden max-[450px]:block text-xs text-[#a7a7a7] truncate">{track.artist}</span>
        </span>
      </button>

      <span className="flex items-center gap-1 min-w-0 max-[450px]:hidden">
        <ArtistLink track={track} className="text-[#a7a7a7] text-xs sm:text-sm font-medium truncate" />
      </span>
      {isCurrent && (
        <span className="text-[11px] font-bold uppercase tracking-wider text-[#b3b3b3] mt-1 max-[450px]:hidden" aria-hidden>
          {player.isPlaying ? "Now playing" : "Paused"}
        </span>
      )}

      {/* Positioned wrapper: TrackMenu is itself "relative" for its dropdown. */}
      <span className="absolute top-5 right-5 z-10 focus-within:z-50 max-[450px]:static max-[450px]:ml-2 opacity-0 group-hover/card:opacity-100 focus-within:opacity-100 max-sm:opacity-100">
        <TrackMenu track={track} className="[&>button]:bg-black/70 [&>button]:backdrop-blur-sm" />
      </span>
    </li>
  );
}

function TrackGrid({ title, tracks, loading, error, onRetry, banner, headingLevel = 2, headingId = "track-grid-heading", showGuestNotice = true, loadingCount }) {
  const player = usePlayer();
  const roomStatus = useRoomStatus();
  const guest = player.inRoom && !player.canControl;
  const unauthedOpen = player.inRoom && player.canControl && !roomStatus.authenticated;
  const locked = guest || unauthedOpen;
  const Heading = `h${headingLevel}`;

  return (
    <section aria-labelledby={headingId} aria-busy={loading} className="flex-1">
      <Heading id={headingId} tabIndex={-1} className="text-white font-bold text-2xl mb-6 tracking-tight outline-none">
        {title}
      </Heading>

      {guest && showGuestNotice && (
        <div className="bg-black/30 border border-white/[0.04] rounded-xl px-4 py-3 flex items-center gap-3 mb-6 w-max max-w-full">
          <FaMusic className="text-brand text-sm shrink-0" aria-hidden />
          <p className="text-[#b3b3b3] text-sm font-medium">Listening Party — only the host can change songs</p>
        </div>
      )}

      {unauthedOpen && showGuestNotice && (
        <div className="bg-amber-500/10 border border-amber-500/20 rounded-xl px-4 py-3 flex items-center gap-3 mb-6 w-max max-w-full">
          <FaMusic className="text-amber-400 text-sm shrink-0" aria-hidden />
          <p className="text-amber-200 text-sm font-medium">Open Party — enable cookies or site storage to change songs and queue</p>
        </div>
      )}

      {banner}

      {loading ? (
        <>
          <p className="sr-only" role="status">Loading songs…</p>
          <LoadingGrid count={loadingCount} />
        </>
      ) : error ? (
        <div className="py-8 flex flex-wrap items-center gap-3">
          <p role="alert" className="text-red-400 text-sm">{error}</p>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="text-xs font-bold bg-white/10 hover:bg-white/20 text-white rounded-full px-4 py-1.5 transition"
            >
              Try again
            </button>
          )}
        </div>
      ) : tracks.length > 0 ? (
        <ul className={GRID}>
          {tracks.map((track) => (
            <TrackCard key={track.videoId} track={track} list={tracks} guest={locked} />
          ))}
        </ul>
      ) : (
        <p className="text-[#b3b3b3] text-sm py-8">No songs found. Try a different song or artist name.</p>
      )}
    </section>
  );
}

export default TrackGrid;
