import React from "react";
import TrackImage from "./TrackImage";

/** 2×2 mosaic of the first four covers, else generated art from the playlist's name. */
function PlaylistCover({ playlist, className = "" }) {
  const covers = playlist.tracks.filter((t) => t.thumbnail).slice(0, 4);
  if (covers.length < 4) {
    return <TrackImage src={covers[0]?.thumbnail} seed={playlist.name} alt="" className={`object-cover ${className}`} />;
  }
  return (
    <span aria-hidden className={`grid grid-cols-2 grid-rows-2 overflow-hidden ${className}`}>
      {covers.map((t) => (
        <TrackImage key={t.videoId} src={t.thumbnail} seed={t.title} alt="" className="w-full h-full object-cover" />
      ))}
    </span>
  );
}

export default PlaylistCover;
