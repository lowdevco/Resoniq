import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import SearchBox from "./SearchBox";
import { PlayerProvider } from "./player/PlayerContext";
import { _reload } from "../lib/library";

vi.mock("react-youtube", () => ({ default: () => null }));

let location;
function Where() {
  location = useLocation();
  return null;
}

function setup() {
  const room = { inRoom: false, isHost: true, mode: "listening", sync: null, sendMessage: vi.fn(), queue: [], votes: 0, memberCount: 1 };
  render(
    <MemoryRouter>
      <PlayerProvider room={room}>
        <Routes>
          <Route path="*" element={<><SearchBox base="" enabled /><Where /></>} />
        </Routes>
      </PlayerProvider>
    </MemoryRouter>
  );
  return screen.getByRole("combobox");
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.setItem("resoniq-library", JSON.stringify({ liked: [{ videoId: "v1", title: "Shape of You", artist: "Ed Sheeran" }], recent: [], playlists: [] }));
  _reload();
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(["ed sheeran", "ed sheeran songs"]))));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
});

async function type(input, text) {
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: text } });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(250);
  });
}

test("shows library matches and suggestions, and arrows pick one", async () => {
  const input = setup();
  await type(input, "ed she");
  const options = screen.getAllByRole("option");
  expect(options.map((o) => o.textContent)).toEqual(["Shape of YouSong · Ed Sheeran", "ed sheeran", "ed sheeran songs"]);
  expect(input.getAttribute("aria-expanded")).toBe("true");

  fireEvent.keyDown(input, { key: "ArrowDown" });
  fireEvent.keyDown(input, { key: "ArrowDown" });
  expect(input.getAttribute("aria-activedescendant")).toBe(options[1].id);
  fireEvent.keyDown(input, { key: "Enter" });
  expect(location.search).toBe("?q=ed%20sheeran");
});

test("Escape closes the list, then clears the text", async () => {
  const input = setup();
  await type(input, "ed she");
  fireEvent.keyDown(input, { key: "Escape" });
  expect(input.getAttribute("aria-expanded")).toBe("false");
  fireEvent.keyDown(input, { key: "Escape" });
  expect(input.value).toBe("");
});

test("one-letter queries don't hit the server", async () => {
  const input = setup();
  await type(input, "e");
  expect(fetch).not.toHaveBeenCalled();
});
