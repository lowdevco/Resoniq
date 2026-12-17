import React from "react";
import { FaPlay, FaPause } from "react-icons/fa";
import TrackImage from "./TrackImage";
import TrackMenu from "./TrackMenu";
import LikeButton from "./LikeButton";
import { AlbumLink, ArtistLink } from "./TrackLinks";
import { usePlayer } from "./PlayerContext";

/** Numbered song rows for albums, playlists and the library. */
function TrackList({ tracks, label, showArt = true, showAlbum = true, extraItems }) {
  const player = usePlayer();

  return (
    <ol aria-label={label} className="flex flex-col">
      {tracks.map((track, index) => {
        const isCurrent = player.currentTrack?.videoId === track.videoId;
        const playing = isCurrent && player.isPlaying;
        return (
          <li
            key={`${track.videoId}-${index}`}
            className={`group grid grid-cols-[2rem_1fr_auto] sm:grid-cols-[2rem_1fr_minmax(0,0.7fr)_auto] items-center gap-3 px-2 py-1.5 rounded-lg hover:bg-white/[0.04] ${
              isCurrent ? "bg-white/[0.06]" : ""
            }`}
          >
            <span className="text-sm text-[#a7a7a7] font-mono text-center tabular-nums" aria-hidden>
              {playing ? <FaPause className="mx-auto text-brand-text text-xs" /> : index + 1}
            </span>

            <div className="flex items-center gap-3 min-w-0">
              {showArt && <TrackImage src={track.thumbnail} seed={track.title} alt="" className="w-10 h-10 rounded object-cover shrink-0" />}
              <div className="min-w-0">
                <button
                  type="button"
                  onClick={() => player.play(track, tracks)}
                  disabled={!player.canControl}
                  aria-label={`${playing ? "Pause" : "Play"} ${track.title} by ${track.artist}`}
                  aria-current={isCurrent ? "true" : undefined}
                  className={`block max-w-full text-left text-sm font-bold truncate enabled:hover:underline disabled:cursor-default ${
                    isCurrent ? "text-brand-text" : "text-white"
                  }`}
                >
                  {track.title}
                </button>
                <ArtistLink track={track} className="block text-xs text-[#a7a7a7] truncate" />
              </div>
            </div>

            {showAlbum && (
              <AlbumLink track={track} className="hidden sm:block text-xs text-[#a7a7a7] truncate" />
            )}
            {!showAlbum && <span className="hidden sm:block" />}

            <div className="flex items-center gap-1">
              <span className="hidden md:block text-xs text-[#a7a7a7] font-mono w-10 text-right tabular-nums">
                {track.duration || ""}
              </span>
              <LikeButton track={track} size="text-sm" />
              <TrackMenu track={track} extraItems={extraItems?.(track, index)} />
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function PlayAllButton({ tracks, label = "Play" }) {
  const player = usePlayer();
  if (!player.canControl || tracks.length === 0) return null;
  return (
    <button
      type="button"
      onClick={() => player.playAll(tracks)}
      className="bg-brand hover:bg-brand-hover hover:scale-105 text-white font-bold rounded-full px-6 py-3 flex items-center gap-2 transition shadow-lg shadow-brand/30"
    >
      <FaPlay aria-hidden className="text-sm" /> {label}
    </button>
  );
}

export default TrackList;
