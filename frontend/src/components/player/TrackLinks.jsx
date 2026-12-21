import React from "react";
import { Link } from "react-router-dom";
import useBasePath from "../Hook/useBasePath";

const LINK = "hover:underline hover:text-white focus-visible:underline";

export function ArtistLink({ track, className = "" }) {
  const base = useBasePath();
  if (!track.artistId) return <span className={className}>{track.artist}</span>;
  return (
    <Link to={`${base}/artist/${encodeURIComponent(track.artistId)}`} className={`${LINK} ${className}`}>
      {track.artist}
    </Link>
  );
}

export function AlbumLink({ track, className = "" }) {
  const base = useBasePath();
  if (!track.album) return null;
  if (!track.albumId) return <span className={className}>{track.album}</span>;
  return (
    <Link to={`${base}/album/${encodeURIComponent(track.albumId)}`} className={`${LINK} ${className}`}>
      {track.album}
    </Link>
  );
}
