import React from "react";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { PlayerProvider, usePlayer } from "./PlayerContext";

vi.mock("react-youtube", () => ({ default: () => null }));

const A = { videoId: "a", title: "A", artist: "X" };
const B = { videoId: "b", title: "B", artist: "X" };
const C = { videoId: "c", title: "C", artist: "X" };

let player;
function Probe() {
  player = usePlayer();
  return null;
}

function setup(room = {}) {
  const sendMessage = vi.fn();
  const props = { inRoom: false, isHost: true, mode: "listening", sync: null, sendMessage, queue: [], votes: 0, memberCount: 1, ...room };
  render(
    <MemoryRouter>
      <PlayerProvider room={props}>
        <Probe />
      </PlayerProvider>
    </MemoryRouter>
  );
  return sendMessage;
}

beforeEach(() => localStorage.clear());
afterEach(cleanup);

test("solo: the queue plays before the list the song came from", () => {
  setup();
  act(() => player.play(A, [A, B, C]));
  act(() => player.addToQueue(C));
  act(() => player.next());
  expect(player.currentTrack).toBe(C);
  expect(player.queue).toEqual([]);
});

test("solo: after the last song, autoplay continues with similar songs not just played", async () => {
  const D = { videoId: "d", title: "D", artist: "Y" };
  const E = { videoId: "e", title: "E", artist: "Z" };
  vi.stubGlobal("fetch", vi.fn(async (url) => {
    expect(String(url)).toContain("/music/radio/c");
    return new Response(JSON.stringify([A, D, E])); // A was just played, so skip it
  }));
  setup();
  act(() => player.play(A, [A, B, C]));
  act(() => player.next());
  act(() => player.next());
  expect(player.currentTrack).toBe(C);
  act(() => player.next()); // end of the list: no wrap back to A
  await waitFor(() => expect(player.currentTrack).toEqual(D));
  expect(player.notice).toContain("songs like");
  act(() => player.next()); // the similar songs become the new list
  expect(player.currentTrack).toEqual(E);
  vi.unstubAllGlobals();
});

test("autoplay falls back to looping the list if no similar songs load", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("[]")));
  setup();
  act(() => player.play(A, [A, B]));
  act(() => player.next());
  act(() => player.next());
  await waitFor(() => expect(player.currentTrack).toBe(A));
  vi.unstubAllGlobals();
});

test("solo: play next jumps the queue; remove and reorder work", () => {
  setup();
  act(() => player.play(A));
  act(() => player.addToQueue([B, C]));
  act(() => player.addToQueue(A, true));
  expect(player.queue.map((i) => i.track.videoId)).toEqual(["a", "b", "c"]);
  act(() => player.moveInQueue(player.queue[2].id, 0));
  expect(player.queue.map((i) => i.track.videoId)).toEqual(["c", "a", "b"]);
  act(() => player.removeFromQueue(player.queue[1].id));
  expect(player.queue.map((i) => i.track.videoId)).toEqual(["c", "b"]);
});

test("playing a song records it in recently played", () => {
  setup();
  act(() => player.play(B));
  expect(JSON.parse(localStorage.getItem("resoniq-library")).recent[0].videoId).toBe("b");
});

test("room: play all starts the first song and queues the rest for everyone", () => {
  const send = setup({ inRoom: true });
  act(() => player.playAll([A, B, C]));
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: "play_song", track: A }));
  expect(send).toHaveBeenCalledWith({ type: "queue_add", tracks: [B, C], next: true });
});

test("room: next uses the shared queue on the server", () => {
  const send = setup({ inRoom: true, queue: [{ id: "1", track: B }] });
  act(() => player.play(A));
  act(() => player.next("a"));
  expect(send).toHaveBeenLastCalledWith({ type: "next_song", replaces: "a" });
});

test("listening-party guests can't change songs or the queue", () => {
  const send = setup({ inRoom: true, isHost: false, mode: "listening" });
  act(() => {
    player.play(A);
    player.addToQueue(B);
    player.playAll([A, B]);
  });
  expect(player.currentTrack).toBeNull();
  expect(send).not.toHaveBeenCalled();
});
