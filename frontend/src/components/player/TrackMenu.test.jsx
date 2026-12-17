import React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import TrackMenu from "./TrackMenu";
import { PlayerProvider } from "./PlayerContext";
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
