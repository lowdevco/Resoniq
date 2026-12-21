import React, { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { FaEllipsisH } from "react-icons/fa";
import { usePlayer } from "./PlayerContext";
import useBasePath from "../Hook/useBasePath";
import { useRoomStatus } from "../Hook/UseRoom";
import { addToPlaylist, createPlaylist, isLiked, removeFromPlaylist, toggleLike, useLibrary } from "../../lib/library";

/**
 * "More options" for a song. Follows the WAI-ARIA menu button pattern:
 * arrow keys move, Home/End jump, Escape closes and returns focus.
 */
function TrackMenu({ track, extraItems = [], className = "", queueActions = true }) {
  const [open, setOpen] = useState(false);
  const [naming, setNaming] = useState(false); // "Add to new playlist" asks for a name in place
  const [placement, setPlacement] = useState({ left: false, up: false });
  const [announce, setAnnounce] = useState("");
  const player = usePlayer();
  const roomStatus = useRoomStatus();
  const library = useLibrary();
  const navigate = useNavigate();
  const base = useBasePath();
  const menuId = useId();
  const buttonRef = useRef(null);
  const menuRef = useRef(null);

  const close = (refocus = true) => {
    setOpen(false);
    setNaming(false);
    if (refocus) buttonRef.current?.focus();
  };

  const done = (message) => {
    setAnnounce(message);
    close();
  };

  const items = [
    // The row's own actions (move, remove) first: they're what you came for.
    ...extraItems.map((item) => ({ ...item, run: () => (item.run(), close()) })),
    player.canControl && queueActions && {
      label: "Play next",
      run: () => {
        if (player.inRoom && !roomStatus.authenticated) {
          done("Enable cookies or site storage to update the queue");
          return;
        }
        if (player.inRoom && !roomStatus.connected) {
          done("Disconnected — couldn't update queue");
          return;
        }
        const ok = player.addToQueue(track, true);
        done(ok === false ? "Disconnected — couldn't update queue" : `${track.title} will play next`);
      },
    },
    player.canControl && queueActions && {
      label: "Add to queue",
      run: () => {
        if (player.inRoom && !roomStatus.authenticated) {
          done("Enable cookies or site storage to update the queue");
          return;
        }
        if (player.inRoom && !roomStatus.connected) {
          done("Disconnected — couldn't update queue");
          return;
        }
        const ok = player.addToQueue(track);
        done(ok === false ? "Disconnected — couldn't update queue" : `Added ${track.title} to the queue`);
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
    // Same toggle as liked songs: offer to remove it from playlists it's already in.
    ...library.playlists.map((p) =>
      p.tracks.some((t) => t.videoId === track.videoId)
        ? {
            key: `playlist-${p.id}`,
            label: `Remove from ${p.name}`,
            run: () => {
              removeFromPlaylist(p.id, track.videoId);
              done(`Removed from ${p.name}`);
            },
          }
        : {
            key: `playlist-${p.id}`,
            label: `Add to ${p.name}`,
            run: () => {
              addToPlaylist(p.id, track);
              done(`Added to ${p.name}`);
            },
          }
    ),
    {
      label: "Add to new playlist…",
      run: () => setNaming(true),
    },
    track.artistId && { label: "Go to artist", run: () => navigate(`${base}/artist/${encodeURIComponent(track.artistId)}`) },
    track.albumId && { label: "Go to album", run: () => navigate(`${base}/album/${encodeURIComponent(track.albumId)}`) },
  ].filter(Boolean);

  // Open towards whichever side has room, so the clipping container (main, sidebar, drawer) never cuts it off.
  useLayoutEffect(() => {
    if (!open) return;
    setPlacement({ left: false, up: false });
  }, [open]);
  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!open || !menu || placement.left || placement.up) return;
    const box = (buttonRef.current.closest("main, aside, [role=dialog]") ?? document.documentElement).getBoundingClientRect();
    const m = menu.getBoundingClientRect();
    const b = buttonRef.current.getBoundingClientRect();
    const left = m.left < box.left + 4;
    const up = m.bottom > box.bottom - 4 && (b.top - box.top) > (box.bottom - b.bottom);
    if (left || up) setPlacement({ left, up });
  }, [open, naming, placement]);

  useEffect(() => {
    if (!open) return undefined;
    menuRef.current?.querySelector('[role="menuitem"], input')?.focus();
    const onPointer = (e) => {
      if (!menuRef.current?.contains(e.target) && !buttonRef.current?.contains(e.target)) close(false);
    };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [open, naming]);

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
      {open && naming && (
        <form
          ref={menuRef}
          id={menuId}
          aria-label={`New playlist with ${track.title}`}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              close();
            }
          }}
          onSubmit={(e) => {
            e.preventDefault();
            const name = new FormData(e.currentTarget).get("name");
            createPlaylist(String(name), track);
            done(`Created playlist ${String(name).trim() || "My playlist"}`);
          }}
          className={`absolute ${placement.left ? "left-0" : "right-0"} ${placement.up ? "bottom-full mb-1" : "top-full mt-1"} z-40 w-[240px] bg-[#1c1c1c] border border-white/10 rounded-xl shadow-2xl p-3 pop-in`}
        >
          <label htmlFor={`${menuId}-name`} className="block text-[11px] font-bold uppercase tracking-wider text-[#b3b3b3] mb-1.5">
            New playlist
          </label>
          <input
            id={`${menuId}-name`}
            name="name"
            defaultValue={track.title}
            maxLength={60}
            onFocus={(e) => e.target.select()}
            className="w-full bg-[#111] border border-white/10 focus:border-brand/60 rounded-lg px-3 py-2 text-sm text-white"
          />
          <div className="flex gap-2 mt-2.5">
            <button type="button" onClick={() => close()} className="flex-1 text-sm font-bold text-[#b3b3b3] hover:text-white py-1.5 rounded-full">
              Cancel
            </button>
            <button type="submit" className="flex-1 bg-brand hover:bg-brand-hover text-white text-sm font-bold py-1.5 rounded-full">
              Create
            </button>
          </div>
        </form>
      )}
      {open && !naming && (
        <ul
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label={`Options for ${track.title}`}
          onKeyDown={onKeyDown}
          className={`absolute ${placement.left ? "left-0" : "right-0"} ${placement.up ? "bottom-full mb-1" : "top-full mt-1"} z-40 min-w-[200px] max-w-[260px] max-h-[min(60dvh,320px)] overflow-y-auto bg-[#1c1c1c] border border-white/10 rounded-xl shadow-2xl py-1.5`}
        >
          {items.map((item) => (
            <li key={item.key || item.label} role="none">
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
