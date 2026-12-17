import React, { useEffect, useId, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { FaEllipsisH } from "react-icons/fa";
import { usePlayer } from "./PlayerContext";
import useBasePath from "../Hook/useBasePath";
import { addToPlaylist, createPlaylist, isLiked, toggleLike, useLibrary } from "../../lib/library";

/**
 * "More options" for a song. Follows the WAI-ARIA menu button pattern:
 * arrow keys move, Home/End jump, Escape closes and returns focus.
 */
function TrackMenu({ track, extraItems = [], className = "" }) {
  const [open, setOpen] = useState(false);
  const [announce, setAnnounce] = useState("");
  const player = usePlayer();
  const library = useLibrary();
  const navigate = useNavigate();
  const base = useBasePath();
  const menuId = useId();
  const buttonRef = useRef(null);
  const menuRef = useRef(null);

  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) buttonRef.current?.focus();
  };

  const done = (message) => {
    setAnnounce(message);
    close();
  };

  const items = [
    player.canControl && {
      label: "Play next",
      run: () => {
        player.addToQueue(track, true);
        done(`${track.title} will play next`);
      },
    },
    player.canControl && {
      label: "Add to queue",
      run: () => {
        player.addToQueue(track);
        done(`Added ${track.title} to the queue`);
      },
    },
    {
      label: isLiked(library, track.videoId) ? "Remove from liked songs" : "Add to liked songs",
      run: () => {
        const liked = isLiked(library, track.videoId);
        toggleLike(track);
        done(liked ? "Removed from liked songs" : "Added to liked songs");
      },
    },
    ...library.playlists.slice(0, 8).map((p) => ({
      label: `Add to ${p.name}`,
      run: () => {
        addToPlaylist(p.id, track);
        done(`Added to ${p.name}`);
      },
    })),
    {
      label: "Add to new playlist…",
      run: () => {
        const name = window.prompt("Name your new playlist", track.title);
        if (name === null) return close();
        createPlaylist(name, track);
        done(`Created playlist ${name.trim() || "My playlist"}`);
      },
    },
    track.artistId && { label: "Go to artist", run: () => navigate(`${base}/artist/${track.artistId}`) },
    track.albumId && { label: "Go to album", run: () => navigate(`${base}/album/${track.albumId}`) },
    ...extraItems.map((item) => ({ ...item, run: () => (item.run(), close()) })),
  ].filter(Boolean);

  useEffect(() => {
    if (!open) return undefined;
    menuRef.current?.querySelector('[role="menuitem"]')?.focus();
    const onPointer = (e) => {
      if (!menuRef.current?.contains(e.target) && !buttonRef.current?.contains(e.target)) close(false);
    };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [open]);

  const onKeyDown = (e) => {
    const nodes = [...menuRef.current.querySelectorAll('[role="menuitem"]')];
    const index = nodes.indexOf(document.activeElement);
    const focus = (i) => nodes[(i + nodes.length) % nodes.length]?.focus();
    if (e.key === "ArrowDown") focus(index + 1);
    else if (e.key === "ArrowUp") focus(index - 1);
    else if (e.key === "Home") focus(0);
    else if (e.key === "End") focus(nodes.length - 1);
    else if (e.key === "Escape" || e.key === "Tab") close(e.key === "Escape");
    else return;
    if (e.key !== "Tab") e.preventDefault();
  };

  return (
    <div className={`relative ${className}`}>
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={`More options for ${track.title}`}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && !open) {
            e.preventDefault();
            setOpen(true);
          }
        }}
        className="p-2 rounded-full text-[#b3b3b3] hover:text-white hover:bg-white/10 transition"
      >
        <FaEllipsisH aria-hidden />
      </button>
      {open && (
        <ul
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label={`Options for ${track.title}`}
          onKeyDown={onKeyDown}
          className="absolute right-0 top-full mt-1 z-40 min-w-[200px] max-w-[260px] bg-[#1c1c1c] border border-white/10 rounded-xl shadow-2xl py-1.5"
        >
          {items.map((item) => (
            <li key={item.label} role="none">
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                onClick={item.run}
                className="w-full text-left px-3.5 py-2 text-sm text-[#e5e5e5] hover:bg-white/10 focus:bg-white/10 outline-none truncate"
              >
                {item.label}
              </button>
            </li>
          ))}
        </ul>
      )}
      <span className="sr-only" role="status">
        {announce}
      </span>
    </div>
  );
}

export default TrackMenu;
