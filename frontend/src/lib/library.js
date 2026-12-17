import { useSyncExternalStore } from "react";

// Personal library kept in this browser: liked songs, recently played, playlists.
// shortcut: device-only storage; move to accounts + backend if people want it on every device.
const KEY = "resoniq-library";
const RECENT_LIMIT = 50;
const PLAYLIST_LIMIT = 500;
const EMPTY = { liked: [], recent: [], playlists: [] };
const TRACK_FIELDS = ["videoId", "title", "artist", "artistId", "album", "albumId", "duration", "thumbnail"];

let state = load();
const listeners = new Set();

function load() {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY));
    return parsed && typeof parsed === "object" ? { ...EMPTY, ...parsed } : EMPTY;
  } catch {
    return EMPTY;
  }
}

function commit(next) {
  state = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Storage full or disabled: keep the change for this visit.
  }
  listeners.forEach((l) => l());
}

function slim(track) {
  return Object.fromEntries(TRACK_FIELDS.filter((f) => track[f] != null).map((f) => [f, track[f]]));
}

function subscribe(listener) {
  listeners.add(listener);
  const onStorage = (e) => {
    if (e.key === KEY) {
      state = load();
      listener();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export const getLibrary = () => state;

export function useLibrary() {
  return useSyncExternalStore(subscribe, () => state);
}

export function isLiked(lib, videoId) {
  return lib.liked.some((t) => t.videoId === videoId);
}

export function toggleLike(track) {
  const liked = isLiked(state, track.videoId)
    ? state.liked.filter((t) => t.videoId !== track.videoId)
    : [slim(track), ...state.liked];
  commit({ ...state, liked });
}

export function addRecent(track) {
  const recent = [slim(track), ...state.recent.filter((t) => t.videoId !== track.videoId)].slice(0, RECENT_LIMIT);
  commit({ ...state, recent });
}

export function clearRecent() {
  commit({ ...state, recent: [] });
}

function newId() {
  return Math.random().toString(36).slice(2, 10);
}

export function createPlaylist(name, firstTrack) {
  const playlist = {
    id: newId(),
    name: name.trim().slice(0, 60) || "My playlist",
    tracks: firstTrack ? [slim(firstTrack)] : [],
    createdAt: Date.now(),
  };
  commit({ ...state, playlists: [playlist, ...state.playlists] });
  return playlist.id;
}

function updatePlaylist(id, change) {
  commit({ ...state, playlists: state.playlists.map((p) => (p.id === id ? { ...p, ...change(p) } : p)) });
}

export function renamePlaylist(id, name) {
  const clean = name.trim().slice(0, 60);
  if (clean) updatePlaylist(id, () => ({ name: clean }));
}

export function deletePlaylist(id) {
  commit({ ...state, playlists: state.playlists.filter((p) => p.id !== id) });
}

export function addToPlaylist(id, track) {
  updatePlaylist(id, (p) =>
    p.tracks.some((t) => t.videoId === track.videoId) || p.tracks.length >= PLAYLIST_LIMIT
      ? {}
      : { tracks: [...p.tracks, slim(track)] }
  );
}

export function removeFromPlaylist(id, videoId) {
  updatePlaylist(id, (p) => ({ tracks: p.tracks.filter((t) => t.videoId !== videoId) }));
}

export function moveInPlaylist(id, videoId, to) {
  updatePlaylist(id, (p) => {
    const tracks = [...p.tracks];
    const from = tracks.findIndex((t) => t.videoId === videoId);
    if (from === -1) return {};
    const [track] = tracks.splice(from, 1);
    tracks.splice(Math.max(0, Math.min(to, tracks.length)), 0, track);
    return { tracks };
  });
}

// Test hook: reset in-memory state from storage.
export function _reload() {
  state = load();
}
