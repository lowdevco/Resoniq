import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import TrackMenu from "./TrackMenu";
import { PlayerProvider } from "./PlayerContext";
import { RoomStatusContext } from "../Hook/UseRoom";
import { _reload } from "../../lib/library";

vi.mock("react-youtube", () => ({ default: () => null }));

const SONG = { videoId: "v1", title: "Should I Go", artist: "Brandy" };

beforeEach(() => {
  localStorage.setItem("resoniq-library", JSON.stringify({
    liked: [], recent: [],
    playlists: [
      { id: "a", name: "Plaque", tracks: [SONG] },
      { id: "b", name: "Gym", tracks: [] },
    ],
  }));
  _reload();
});
afterEach(() => {
  cleanup();
  localStorage.clear();
});

test("offers to remove from playlists the song is in, add to the others", () => {
  const room = { inRoom: false, isHost: true, mode: "listening", sync: null, sendMessage: vi.fn(), queue: [], votes: 0, memberCount: 1 };
  render(
    <MemoryRouter>
      <PlayerProvider room={room}>
        <TrackMenu track={SONG} />
      </PlayerProvider>
    </MemoryRouter>
  );
  fireEvent.click(screen.getByRole("button", { name: "More options for Should I Go" }));
  const items = screen.getAllByRole("menuitem").map((i) => i.textContent);
  expect(items).toContain("Remove from Plaque");
  expect(items).toContain("Add to Gym");
  expect(items).toContain("Add to new playlist…");

  fireEvent.click(screen.getByRole("menuitem", { name: "Remove from Plaque" }));
  expect(JSON.parse(localStorage.getItem("resoniq-library")).playlists[0].tracks).toEqual([]);
});

test("lists playlists beyond 8, encodes artist/album links, and warns when disconnected", () => {
  const playlists = Array.from({ length: 10 }, (_, i) => ({
    id: `pl-${i + 1}`,
    name: `List ${i + 1}`,
    tracks: i === 9 ? [SONG] : [],
  }));
  localStorage.setItem("resoniq-library", JSON.stringify({ liked: [], recent: [], playlists }));
  _reload();

  let currentLoc;
  function Loc() {
    currentLoc = useLocation();
    return null;
  }

  const specialSong = { ...SONG, artistId: "UC+a/b?x=1", albumId: "MPR/a?b=2" };
  const room = { inRoom: true, isHost: true, mode: "listening", sync: null, sendMessage: vi.fn(() => false), queue: [], votes: 0, memberCount: 1 };
  render(
    <MemoryRouter>
      <RoomStatusContext.Provider value={{ connected: false, authenticated: true, authMemberCount: 1 }}>
        <PlayerProvider room={room}>
          <Routes>
            <Route path="*" element={<><TrackMenu track={specialSong} /><Loc /></>} />
          </Routes>
        </PlayerProvider>
      </RoomStatusContext.Provider>
    </MemoryRouter>
  );

  fireEvent.click(screen.getByRole("button", { name: "More options for Should I Go" }));
  const items = screen.getAllByRole("menuitem").map((i) => i.textContent);
  expect(items).toContain("Remove from List 10");

  fireEvent.click(screen.getByRole("menuitem", { name: "Add to queue" }));
  expect(screen.getAllByRole("status").some((el) => /disconnected/i.test(el.textContent))).toBe(true);

  fireEvent.click(screen.getByRole("button", { name: "More options for Should I Go" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Go to artist" }));
  expect(currentLoc.pathname).toBe("/artist/UC%2Ba%2Fb%3Fx%3D1");
});
