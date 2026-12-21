import React from "react";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { PlayerProvider, usePlayer } from "./PlayerContext";
import { _resetYouTubeApiForTests, YT_STATES } from "../../lib/youtubePlayer";

function createFakeYouTube() {
  const instances = [];
  const iframe = { setAttribute: vi.fn() };
  class FakePlayer {
    constructor(el, options) {
      this.el = el;
      this.options = options;
      this.currentTime = 0;
      this.duration = 180;
      this.state = YT_STATES.UNSTARTED;
      this.loadVideoById = vi.fn((arg) => {
        const videoId = typeof arg === "string" ? arg : arg.videoId;
        this.currentTime = typeof arg === "object" && arg.startSeconds ? arg.startSeconds : 0;
        this.lastLoaded = { videoId, startSeconds: this.currentTime };
      });
      this.cueVideoById = vi.fn((arg) => {
        this.currentTime = typeof arg === "object" && arg.startSeconds ? arg.startSeconds : 0;
      });
      this.playVideo = vi.fn(() => { this.state = YT_STATES.PLAYING; });
      this.pauseVideo = vi.fn(() => { this.state = YT_STATES.PAUSED; });
      this.stopVideo = vi.fn(() => { this.state = YT_STATES.CUED; });
      this.seekTo = vi.fn((t) => { this.currentTime = t; });
      this.getCurrentTime = vi.fn(() => this.currentTime);
      this.getDuration = vi.fn(() => this.duration);
      this.getPlayerState = vi.fn(() => this.state);
      this.setVolume = vi.fn();
      this.mute = vi.fn();
      this.unMute = vi.fn();
      this.getIframe = vi.fn(() => iframe);
      this.destroy = vi.fn();
      instances.push(this);
    }
    triggerReady() {
      this.options.events.onReady({ target: this });
    }
    triggerState(data) {
      this.state = data;
      this.options.events.onStateChange({ target: this, data });
    }
    triggerError(data = 100) {
      this.options.events.onError({ target: this, data });
    }
  }
  return { YT: { Player: FakePlayer }, instances, iframe };
}

function stubMediaSession() {
  const handlers = new Map();
  const setActionHandler = vi.fn((action, fn) => {
    if (fn) handlers.set(action, fn);
    else handlers.delete(action);
  });
  const setPositionState = vi.fn();
  const mediaSession = {
    metadata: null,
    playbackState: "none",
    setActionHandler,
    setPositionState,
  };
  class FakeMediaMetadata {
    constructor(init) {
      Object.assign(this, init);
    }
  }
  Object.defineProperty(navigator, "mediaSession", { value: mediaSession, configurable: true });
  vi.stubGlobal("MediaMetadata", FakeMediaMetadata);
  return { mediaSession, handlers, setActionHandler, setPositionState };
}

function setDocumentHidden(hidden) {
  Object.defineProperty(document, "hidden", { value: hidden, configurable: true });
}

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
  const result = render(
    <MemoryRouter>
      <PlayerProvider room={props}>
        <Probe />
      </PlayerProvider>
    </MemoryRouter>
  );
  return {
    sendMessage,
    rerenderRoom: (overrides) => {
      result.rerender(
        <MemoryRouter>
          <PlayerProvider room={{ ...props, ...overrides }}>
            <Probe />
          </PlayerProvider>
        </MemoryRouter>
      );
    },
    unmount: result.unmount,
  };
}

beforeEach(() => {
  localStorage.clear();
  _resetYouTubeApiForTests();
  delete window.YT;
  setDocumentHidden(false);
  vi.stubGlobal("fetch", vi.fn(async () => new Response("[]")));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete window.YT;
  delete navigator.mediaSession;
  setDocumentHidden(false);
});

test("solo: the queue plays before the list the song came from", () => {
  const QA = { videoId: "qa", title: "QA", artist: "X" };
  const QB = { videoId: "qb", title: "QB", artist: "X" };
  const QC = { videoId: "qc", title: "QC", artist: "X" };
  setup();
  act(() => player.play(QA, [QA, QB, QC]));
  act(() => player.addToQueue(QC));
  act(() => player.next());
  expect(player.currentTrack).toBe(QC);
  expect(player.queue).toEqual([]);
});

test("solo: after the last song, autoplay continues with similar songs not just played", async () => {
  const D = { videoId: "d", title: "D", artist: "Y" };
  const E = { videoId: "e", title: "E", artist: "Z" };
  const fetchSpy = vi.fn(async (url) => {
    if (String(url).includes("/music/radio/c")) return new Response(JSON.stringify([A, D, E])); // A was just played, so skip it
    return new Response("[]");
  });
  vi.stubGlobal("fetch", fetchSpy);
  setup();
  act(() => player.play(A, [A, B, C]));
  act(() => player.next());
  act(() => player.next());
  expect(player.currentTrack).toBe(C);
  act(() => player.next()); // end of the list: no wrap back to A
  await waitFor(() => expect(player.currentTrack).toEqual(D));
  expect(String(fetchSpy.mock.calls[0][0])).toContain("/music/radio/c");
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
  const { sendMessage: send } = setup({ inRoom: true });
  act(() => player.playAll([A, B, C]));
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: "play_song", track: A }));
  expect(send).toHaveBeenCalledWith({ type: "queue_add", tracks: [B, C], next: true });
});

test("room: next uses the shared queue on the server", () => {
  const { sendMessage: send } = setup({ inRoom: true, queue: [{ id: "1", track: B }] });
  act(() => player.play(A));
  act(() => player.next("a"));
  expect(send).toHaveBeenLastCalledWith({ type: "next_song", replaces: "a" });
});

test("listening-party guests can't change songs or the queue", () => {
  const { sendMessage: send } = setup({ inRoom: true, isHost: false, mode: "listening" });
  act(() => {
    player.play(A);
    player.addToQueue(B);
    player.playAll([A, B]);
  });
  expect(player.currentTrack).toBeNull();
  expect(send).not.toHaveBeenCalled();
});

test("reuses one persistent YT.Player across track changes and renders non-degenerate container", () => {
  const fake = createFakeYouTube();
  window.YT = fake.YT;
  const { unmount } = setup();

  act(() => player.play(A, [A, B, C]));
  expect(fake.instances).toHaveLength(1);
  const yt = fake.instances[0];
  expect(yt.options.videoId).toBe("a");
  expect(yt.options.playerVars.playsinline).toBe(1);
  expect(yt.options.playerVars.enablejsapi).toBe(1);

  // Container is sized 200x200 inside viewport instead of 1x1 offscreen
  const container = yt.el.parentNode;
  expect(container.className).toContain("w-[200px]");
  expect(container.className).toContain("h-[200px]");
  expect(container.className).not.toContain("left-[-9999px]");

  act(() => yt.triggerReady());
  act(() => yt.triggerState(YT_STATES.PLAYING));
  act(() => player.next());

  expect(fake.instances).toHaveLength(1);
  expect(yt.destroy).not.toHaveBeenCalled();
  expect(yt.loadVideoById).toHaveBeenCalledWith("b");
  expect(player.currentTrack).toBe(B);

  // YT_ENDED advances cleanly via the same player without destroying it
  act(() => yt.triggerState(YT_STATES.ENDED));
  expect(fake.instances).toHaveLength(1);
  expect(yt.destroy).not.toHaveBeenCalled();
  expect(yt.loadVideoById).toHaveBeenLastCalledWith("c");
  expect(player.currentTrack).toBe(C);

  unmount();
  expect(yt.destroy).toHaveBeenCalledTimes(1);
});

test("mediaSession handlers are registered once, metadata updates, and playbackState stays playing across track advance", () => {
  const fake = createFakeYouTube();
  window.YT = fake.YT;
  const { mediaSession, setActionHandler, setPositionState } = stubMediaSession();
  const { unmount } = setup();

  const initialRegistrations = setActionHandler.mock.calls.filter(([, fn]) => fn !== null).length;
  expect(initialRegistrations).toBeGreaterThanOrEqual(6);

  act(() => player.play(A, [A, B]));
  const yt = fake.instances[0];
  act(() => yt.triggerReady());
  act(() => yt.triggerState(YT_STATES.PLAYING));
  expect(mediaSession.metadata.title).toBe("A");
  expect(mediaSession.playbackState).toBe("playing");
  expect(setPositionState).toHaveBeenCalled();

  const playbackStates = [];
  let stateVal = mediaSession.playbackState;
  Object.defineProperty(mediaSession, "playbackState", {
    configurable: true,
    get: () => stateVal,
    set: (v) => {
      stateVal = v;
      playbackStates.push(v);
    },
  });

  act(() => yt.triggerState(YT_STATES.ENDED));
  expect(player.currentTrack).toBe(B);
  expect(mediaSession.metadata.title).toBe("B");
  expect(playbackStates).not.toContain("paused");
  expect(stateVal).toBe("playing");

  // Handlers must never have been torn down to null during track change
  expect(setActionHandler.mock.calls.filter(([, fn]) => fn === null)).toHaveLength(0);

  unmount();
  expect(setActionHandler.mock.calls.filter(([, fn]) => fn === null).length).toBe(initialRegistrations);
});

test("proactively prefetches radio once when playing the last track with an empty queue", async () => {
  const P1 = { videoId: "pf1", title: "PF1", artist: "X" };
  const P2 = { videoId: "pf2", title: "PF2", artist: "X" };
  const P3 = { videoId: "pf3", title: "PF3", artist: "Y" };
  const fetchSpy = vi.fn(async (url) => new Response(JSON.stringify(String(url).includes("/music/radio/pf2") ? [P3] : [])));
  vi.stubGlobal("fetch", fetchSpy);
  setup();

  act(() => player.play(P1, [P1, P2]));
  expect(fetchSpy).not.toHaveBeenCalled();

  act(() => player.next()); // now on P2 (last track, empty queue)
  await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
  expect(String(fetchSpy.mock.calls[0][0])).toContain("/music/radio/pf2");

  // Advancing via autoplay hits cache for pf2 without a second network request for pf2
  act(() => player.next());
  await waitFor(() => expect(player.currentTrack).toEqual(P3));
  const pf2Calls = fetchSpy.mock.calls.filter(([url]) => String(url).includes("/music/radio/pf2"));
  expect(pf2Calls).toHaveLength(1);
});

test("solo: playAll clears stale local queue and rapid double-next advances through distinct queued items", () => {
  const fake = createFakeYouTube();
  window.YT = fake.YT;
  setup();
  act(() => {
    player.addToQueue([B, C]);
    player.next();
    player.next();
  });
  expect(player.currentTrack).toBe(C);
  expect(player.queue).toEqual([]);

  act(() => player.addToQueue(A));
  act(() => player.playAll([B, C]));
  expect(player.currentTrack).toBe(B);
  expect(player.queue).toEqual([]);
});

test("does not prefetch radio when queue is non-empty, repeat is on, or guest is not host", () => {
  const Q1 = { videoId: "q1", title: "Q1", artist: "X" };
  const fetchSpy = vi.fn(async () => new Response("[]"));
  vi.stubGlobal("fetch", fetchSpy);

  const { rerenderRoom } = setup();
  act(() => player.addToQueue(B));
  act(() => player.play(Q1, [Q1]));
  expect(fetchSpy).not.toHaveBeenCalled();

  act(() => player.toggleRepeat());
  act(() => player.removeFromQueue(player.queue[0].id));
  expect(fetchSpy).not.toHaveBeenCalled();

  rerenderRoom({ inRoom: true, isHost: false, mode: "open" });
  act(() => player.toggleRepeat()); // repeat off, still non-host in room
  expect(fetchSpy).not.toHaveBeenCalled();
});

test("autoplay check skips pausing while document.hidden is true and re-checks when visible", () => {
  vi.useFakeTimers();
  const fake = createFakeYouTube();
  window.YT = fake.YT;
  setup();

  act(() => player.play(A));
  const yt = fake.instances[0];
  setDocumentHidden(true);
  act(() => yt.triggerReady());

  act(() => vi.advanceTimersByTime(7000));
  expect(player.isPlaying).toBe(true);
  expect(player.notice).toBe("");

  setDocumentHidden(false);
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
  expect(player.isPlaying).toBe(true);

  // Still not playing/buffering after returning to foreground for AUTOPLAY_CHECK_MS
  act(() => vi.advanceTimersByTime(6500));
  expect(player.isPlaying).toBe(false);
  expect(player.notice).toContain("paused autoplay");
});

test("onStateChange and onError read latest state without stale closures", () => {
  vi.useFakeTimers();
  const fake = createFakeYouTube();
  window.YT = fake.YT;
  const { sendMessage: send, rerenderRoom } = setup({ inRoom: true, isHost: true, mode: "listening" });

  act(() => player.play(A, [A, B, C]));
  const yt = fake.instances[0];
  act(() => yt.triggerReady());
  act(() => yt.triggerState(YT_STATES.PLAYING));

  // Toggle repeat and switch to track B AFTER player was created
  act(() => player.toggleRepeat());
  act(() => player.next());
  expect(player.currentTrack).toBe(B);

  act(() => yt.triggerState(YT_STATES.ENDED));
  expect(yt.seekTo).toHaveBeenCalledWith(0, true);
  expect(yt.playVideo).toHaveBeenCalled();
  expect(send).toHaveBeenLastCalledWith({ type: "play_song", track: B, currentTime: 0, isPlaying: true });

  // Switch volume & mute after mount and verify guest cannot trigger error auto-skip
  act(() => player.setVolume(80));
  act(() => player.toggleMute());
  rerenderRoom({ inRoom: true, isHost: false, mode: "listening" });
  act(() => yt.triggerError(101));
  expect(player.notice).toContain("“B” can’t be played here.");
  act(() => vi.advanceTimersByTime(3000));
  expect(player.currentTrack).toBe(B);
});

test("room sync: late join uses startSeconds and paused room uses cueVideoById; guest local pause holds until track changes", () => {
  const fake = createFakeYouTube();
  window.YT = fake.YT;
  const now = Date.now();
  const { rerenderRoom } = setup({
    inRoom: true,
    isHost: false,
    mode: "listening",
    sync: { track: A, currentTime: 45, isPlaying: true, receivedAt: now },
  });

  expect(fake.instances).toHaveLength(1);
  const yt = fake.instances[0];
  expect(yt.options.videoId).toBe("a");
  expect(yt.options.playerVars.start).toBe(45);
  expect(yt.options.playerVars.autoplay).toBe(1);

  act(() => yt.triggerReady());
  act(() => yt.triggerState(YT_STATES.PLAYING));

  // Guest pauses locally; host seek on the same song does not unpause them
  act(() => player.toggle());
  expect(player.isPlaying).toBe(false);
  rerenderRoom({
    inRoom: true,
    isHost: false,
    mode: "listening",
    sync: { track: A, currentTime: 80, isPlaying: true, receivedAt: Date.now() },
  });
  expect(player.isPlaying).toBe(false);

  // Host changes track while paused: guest switches on the same iframe via cueVideoById
  rerenderRoom({
    inRoom: true,
    isHost: false,
    mode: "listening",
    sync: { track: B, currentTime: 22, isPlaying: false, receivedAt: Date.now() },
  });
  expect(fake.instances).toHaveLength(1);
  expect(player.currentTrack).toBe(B);
  expect(player.isPlaying).toBe(false);
  expect(yt.cueVideoById).toHaveBeenLastCalledWith({ videoId: "b", startSeconds: 22 });
});

test("loadVideoById failure on API script error notifies user cleanly", async () => {
  const { unmount } = setup();
  act(() => player.play(A));
  const script = document.querySelector('script[src="https://www.youtube.com/iframe_api"]');
  expect(script).not.toBeNull();
  await act(async () => {
    script.dispatchEvent(new Event("error"));
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(player.isPlaying).toBe(false);
  expect(player.notice).toContain("Couldn’t load the YouTube player");
  unmount();
});

test("roomLoading suppresses NowPlaying auto-open until room metadata finishes loading", () => {
  const fake = createFakeYouTube();
  window.YT = fake.YT;
  const { rerenderRoom } = setup({
    inRoom: true,
    roomCode: "ROOM1",
    loading: true,
    isHost: false,
    mode: "listening",
    sync: { track: A, currentTime: 0, isPlaying: true, receivedAt: Date.now() },
  });

  expect(player.currentTrack).toBe(A);
  expect(player.nowPlayingOpen).toBe(false);

  // Resolves as host: stays closed
  rerenderRoom({
    inRoom: true,
    roomCode: "ROOM1",
    loading: false,
    isHost: true,
    mode: "listening",
    sync: { track: A, currentTime: 0, isPlaying: true, receivedAt: Date.now() },
  });
  expect(player.nowPlayingOpen).toBe(false);

  // Resolves as listening-party guest: opens automatically
  rerenderRoom({
    inRoom: true,
    roomCode: "ROOM1",
    loading: false,
    isHost: false,
    mode: "listening",
    sync: { track: A, currentTime: 0, isPlaying: true, receivedAt: Date.now() },
  });
  expect(player.nowPlayingOpen).toBe(true);
});

test("entering an empty room or switching rooms stops solo playback and clears queue/context", () => {
  const fake = createFakeYouTube();
  window.YT = fake.YT;
  const { rerenderRoom } = setup();

  act(() => {
    player.play(A, [A, B]);
    player.addToQueue(C);
    player.openNowPlaying();
  });
  const yt = fake.instances[0];
  act(() => yt.triggerReady());
  act(() => yt.triggerState(YT_STATES.PLAYING));
  expect(player.isPlaying).toBe(true);
  expect(player.nowPlayingOpen).toBe(true);

  // Transition solo -> empty room
  rerenderRoom({ inRoom: true, roomCode: "ROOM1", loading: true, isHost: false, mode: "listening", sync: null });
  expect(yt.stopVideo).toHaveBeenCalledTimes(1);
  expect(player.currentTrack).toBeNull();
  expect(player.isPlaying).toBe(false);
  expect(player.nowPlayingOpen).toBe(false);
  expect(player.queue).toEqual([]);

  // Room plays a track via sync, then user switches to a different room while sync still holds old room track
  const sync1 = { track: B, currentTime: 5, isPlaying: true, receivedAt: Date.now() };
  rerenderRoom({ inRoom: true, roomCode: "ROOM1", loading: false, isHost: true, mode: "listening", sync: sync1 });
  expect(player.currentTrack).toBe(B);

  rerenderRoom({ inRoom: true, roomCode: "ROOM2", loading: true, isHost: false, mode: "listening", sync: sync1 });
  expect(yt.stopVideo).toHaveBeenCalledTimes(2);
  expect(player.currentTrack).toBeNull();
  expect(player.isPlaying).toBe(false);
});

test("solo playback cleared before onReady stops orphan audio when YT player finishes initializing", () => {
  const fake = createFakeYouTube();
  window.YT = fake.YT;
  const { rerenderRoom } = setup();

  act(() => player.play(A));
  const yt = fake.instances[0];

  // Enter room before YT onReady fires
  rerenderRoom({ inRoom: true, roomCode: "ROOM1", isHost: true, mode: "listening", sync: null });
  expect(player.currentTrack).toBeNull();

  act(() => yt.triggerReady());
  expect(yt.stopVideo).toHaveBeenCalled();
  expect(player.isPlaying).toBe(false);

  // Stray PLAYING state when no track is active stops immediately
  act(() => yt.triggerState(YT_STATES.PLAYING));
  expect(player.isPlaying).toBe(false);
});

test("unauthenticated open-party guests cannot mutate room state and addToQueue returns send status", () => {
  const sendMessage = vi.fn(() => true);
  const { rerenderRoom } = setup({
    inRoom: true,
    roomCode: "OPEN1",
    isHost: false,
    mode: "open",
    authenticated: false,
    connected: false,
    sendMessage,
    sync: { track: A, currentTime: 0, isPlaying: true, receivedAt: Date.now() },
  });

  expect(player.authenticated).toBe(false);
  expect(player.connected).toBe(false);

  let queued;
  act(() => {
    queued = player.addToQueue(B);
    player.next("a");
    player.play(B);
  });
  expect(queued).toBe(false);
  expect(sendMessage).not.toHaveBeenCalled();
  expect(player.currentTrack).toBe(A);
  expect(player.notice).toContain("Enable cookies or site storage");

  // Once authenticated, sendMessage return boolean is forwarded by addToQueue
  sendMessage.mockReturnValueOnce(false);
  rerenderRoom({
    inRoom: true,
    roomCode: "OPEN1",
    isHost: false,
    mode: "open",
    authenticated: true,
    connected: false,
    sendMessage,
    sync: { track: A, currentTime: 0, isPlaying: true, receivedAt: Date.now() },
  });
  act(() => {
    queued = player.addToQueue(B);
  });
  expect(queued).toBe(false);

  sendMessage.mockReturnValueOnce(true);
  act(() => {
    queued = player.addToQueue(B);
  });
  expect(queued).toBe(true);
});
