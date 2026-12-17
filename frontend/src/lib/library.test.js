import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, test } from "vitest";
import {
  _reload,
  addRecent,
  addToPlaylist,
  createPlaylist,
  deletePlaylist,
  isLiked,
  moveInPlaylist,
  removeFromPlaylist,
  toggleLike,
  useLibrary,
} from "./library";

const A = { videoId: "a", title: "A", junk: "x" };
const B = { videoId: "b", title: "B" };
const C = { videoId: "c", title: "C" };

beforeEach(() => {
  localStorage.clear();
  _reload();
});

test("likes toggle, persist and drop unknown fields", () => {
  const { result } = renderHook(() => useLibrary());
  act(() => toggleLike(A));
  expect(isLiked(result.current, "a")).toBe(true);
  expect(result.current.liked[0]).toEqual({ videoId: "a", title: "A" });
  expect(JSON.parse(localStorage.getItem("resoniq-library")).liked).toHaveLength(1);
  act(() => toggleLike(A));
  expect(isLiked(result.current, "a")).toBe(false);
});

test("recently played moves repeats to the front", () => {
  const { result } = renderHook(() => useLibrary());
  act(() => {
    addRecent(A);
    addRecent(B);
    addRecent(A);
  });
  expect(result.current.recent.map((t) => t.videoId)).toEqual(["a", "b"]);
});

test("playlists: create, add without duplicates, reorder, remove, delete", () => {
  const { result } = renderHook(() => useLibrary());
  let id;
  act(() => {
    id = createPlaylist("  Road trip  ", A);
  });
  act(() => {
    addToPlaylist(id, B);
    addToPlaylist(id, B);
    addToPlaylist(id, C);
  });
  const tracks = () => result.current.playlists[0].tracks.map((t) => t.videoId);
  expect(result.current.playlists[0].name).toBe("Road trip");
  expect(tracks()).toEqual(["a", "b", "c"]);
  act(() => moveInPlaylist(id, "c", 0));
  expect(tracks()).toEqual(["c", "a", "b"]);
  act(() => removeFromPlaylist(id, "a"));
  expect(tracks()).toEqual(["c", "b"]);
  act(() => deletePlaylist(id));
  expect(result.current.playlists).toEqual([]);
});

test("survives corrupt storage", () => {
  localStorage.setItem("resoniq-library", "{nope");
  _reload();
  const { result } = renderHook(() => useLibrary());
  expect(result.current.liked).toEqual([]);
});
