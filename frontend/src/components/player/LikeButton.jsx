import React from "react";
import { FaHeart, FaRegHeart } from "react-icons/fa";
import { isLiked, toggleLike, useLibrary } from "../../lib/library";

function LikeButton({ track, className = "", size = "text-base" }) {
  const library = useLibrary();
  const liked = isLiked(library, track.videoId);
  return (
    <button
      type="button"
      onClick={() => toggleLike(track)}
      aria-pressed={liked}
      aria-label={liked ? `Remove ${track.title} from liked songs` : `Add ${track.title} to liked songs`}
      title={liked ? "Remove from liked songs" : "Like"}
      className={`p-2 rounded-full transition hover:scale-110 ${liked ? "text-brand-text" : "text-[#b3b3b3] hover:text-white"} ${className}`}
    >
      {liked ? <FaHeart className={size} aria-hidden /> : <FaRegHeart className={size} aria-hidden />}
    </button>
  );
}

export default LikeButton;
