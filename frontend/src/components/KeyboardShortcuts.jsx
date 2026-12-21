import React, { useEffect, useRef } from "react";
import { usePlayer } from "./player/PlayerContext";
import { toggleLike } from "../lib/library";

export const SHORTCUTS = [
  ["Space or K", "Play / pause"],
  ["Shift + →", "Next song"],
  ["Shift + ←", "Previous song"],
  ["→ / ←", "Skip forward / back 5 seconds"],
  ["M", "Mute / unmute"],
  ["L", "Like / unlike the current song"],
  ["F", "Open or close Now Playing"],
  ["/", "Search"],
  ["?", "Show these shortcuts"],
];

function isTyping(target) {
  return Boolean(
    target?.isContentEditable ||
      target?.closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"], [role="textbox"], [role="menu"], [role="slider"]')
  );
}

/** Global player shortcuts. Ignored while typing, in menus, dialogs, and on sliders. */
export function useKeyboardShortcuts(onHelp) {
  const player = usePlayer();
  const latest = useRef(player);
  latest.current = player;

  useEffect(() => {
    const onKey = (e) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target)) return;
      if (document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) return;
      const p = latest.current;
      const onButton = e.target.closest?.("button, a");
      const inScrollablePanel = e.target.closest?.('#lyrics-panel, [role="log"]');
      const run = {
        " ": !onButton && !inScrollablePanel && p.toggle,
        k: p.toggle,
        m: p.toggleMute,
        l: () => p.currentTrack && toggleLike(p.currentTrack),
        f: () => p.currentTrack && (p.nowPlayingOpen ? p.closeNowPlaying() : p.openNowPlaying()),
        "/": () => document.getElementById("song-search")?.focus(),
        "?": onHelp,
        ArrowRight: e.shiftKey ? () => p.next(p.currentTrack?.videoId) : () => p.seekBy(5),
        ArrowLeft: e.shiftKey ? p.prev : () => p.seekBy(-5),
      }[e.key.length === 1 ? e.key.toLowerCase() : e.key];
      if (!run || !p.currentTrack && !["/", "?"].includes(e.key)) return;
      e.preventDefault();
      run();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onHelp]);
}

export function ShortcutsDialog({ open, onClose }) {
  const ref = useRef(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal?.();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      aria-labelledby="shortcuts-title"
      className="bg-[#141414] text-white rounded-2xl border border-white/10 p-0 w-[min(92vw,440px)] backdrop:bg-black/70"
    >
      <div className="p-6">
        <div className="flex items-center justify-between mb-4">
          <h2 id="shortcuts-title" className="text-lg font-bold">Keyboard shortcuts</h2>
          <button type="button" onClick={onClose} className="text-sm font-bold text-[#b3b3b3] hover:text-white px-2 py-1 rounded-md">
            Close
          </button>
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2.5 text-sm">
          {SHORTCUTS.map(([keys, action]) => (
            <React.Fragment key={keys}>
              <dt>
                <kbd className="font-mono text-xs bg-white/10 border border-white/10 rounded px-1.5 py-0.5">{keys}</kbd>
              </dt>
              <dd className="text-[#d4d4d4]">{action}</dd>
            </React.Fragment>
          ))}
        </dl>
      </div>
    </dialog>
  );
}
