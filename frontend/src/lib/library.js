import { useSyncExternalStore } from "react";

// Personal library kept in this browser: liked songs, recently played, playlists.
// shortcut: device-only storage; move to accounts + backend if people want it on every device.
const KEY = "resoniq-library";
const RECENT_LIMIT = 50;
const PLAYLIST_LIMIT = 500;
const EMPTY = { liked: [], recent: [], playlists: [] };
const TRACK_FIELDS = ["videoId", "title", "artist", "artistId", "album", "albumId", "duration", "thumbnail"];

const listeners = new Set();

function isValidTrack(track) {
  return Boolean(track && typeof track === "object" && typeof track.videoId === "string" && track.videoId.trim().length > 0);
}

function slim(track) {
  const out = {};
  for (const field of TRACK_FIELDS) {
    const value = track[field];
    if (typeof value !== "string") continue;
    if (field === "thumbnail" && !/^https?:\/\//i.test(value)) continue;
    out[field] = value;
  }
  return out;
}

function cleanTracks(list) {
  return Array.isArray(list) ? list.filter(isValidTrack).map(slim) : [];
}

function cleanPlaylists(list) {
  if (!Array.isArray(list)) return [];
  return list
    .filter((p) => p && typeof p === "object" && typeof p.id === "string" && p.id)
    .map((p) => ({
      id: p.id,
      name: typeof p.name === "string" && p.name.trim() ? p.name.trim().slice(0, 60) : "My playlist",
      tracks: cleanTracks(p.tracks),
      createdAt: typeof p.createdAt === "number" && Number.isFinite(p.createdAt) ? p.createdAt : 0,
    }));
}

function load() {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return EMPTY;
    return {
      liked: cleanTracks(parsed.liked),
      recent: cleanTracks(parsed.recent),
      playlists: cleanPlaylists(parsed.playlists),
    };
  } catch {
    return EMPTY;
  }
}

let state = load();

function commit(next) {
  state = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Storage full or disabled: keep the change for this visit.
  }
  listeners.forEach((l) => l());
}

function onStorage(e) {
  if (e.key === KEY || e.key === null) {
    state = load();
    listeners.forEach((l) => l());
  }
}

function subscribe(listener) {
  if (listeners.size === 0) window.addEventListener("storage", onStorage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) window.removeEventListener("storage", onStorage);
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
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID().slice(0, 8);
  }
  return Math.random().toString(36).slice(2, 10);
}

export function createPlaylist(name, firstTrack) {
  const playlist = {
    id: newId(),
    name: String(name ?? "").trim().slice(0, 60) || "My playlist",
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
  const clean = String(name ?? "").trim().slice(0, 60);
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
