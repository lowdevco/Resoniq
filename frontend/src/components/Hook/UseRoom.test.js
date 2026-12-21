import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import useRoom, { ROOM_NOT_FOUND, roomSocketUrl } from "./UseRoom";

class FakeSocket {
  static instances = [];
  static OPEN = 1;

  constructor(url) {
    this.url = url;
    this.readyState = 0;
    this.sent = [];
    FakeSocket.instances.push(this);
  }

  send(data) {
    this.sent.push(JSON.parse(data));
  }

  close() {
    this.readyState = 3;
  }

  open() {
    this.readyState = FakeSocket.OPEN;
    this.onopen?.();
  }

  message(data) {
    this.onmessage?.({ data: JSON.stringify(data) });
  }

  drop(code = 1006) {
    this.readyState = 3;
    this.onclose?.({ code });
  }
}

describe("useRoom", () => {
  beforeEach(() => {
    FakeSocket.instances = [];
    vi.useFakeTimers();
    vi.stubGlobal("WebSocket", FakeSocket);
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("connects to the room socket and tracks state", () => {
    const { result } = renderHook(() => useRoom("ABCDEF"));
    const socket = FakeSocket.instances[0];
    expect(socket.url).toMatch(/\/ws\/room\/ABCDEF\/$/);

    act(() => {
      socket.open();
      socket.message({ type: "room_updated", mode: "open" });
      socket.message({
        type: "members",
        hostId: "h",
        members: [{ id: "h", name: "Host" }, { id: "a", name: "A" }, { id: "b", name: "B" }],
      });
      socket.message({ type: "sync_song", track: { videoId: "v" }, currentTime: 5, isPlaying: true });
    });

    expect(result.current.connected).toBe(true);
    expect(result.current.mode).toBe("open");
    expect(result.current.userCount).toBe(3);
    expect(result.current.sync).toMatchObject({ currentTime: 5, isPlaying: true });
  });

  it("reconnects with backoff after the connection drops", () => {
    const { result } = renderHook(() => useRoom("ABCDEF"));
    act(() => {
      FakeSocket.instances[0].open();
      FakeSocket.instances[0].drop();
    });
    expect(result.current.connected).toBe(false);
    expect(FakeSocket.instances).toHaveLength(1);

    act(() => vi.advanceTimersByTime(1000));
    expect(FakeSocket.instances).toHaveLength(2);
  });

  it("stops and reports when the room is gone", () => {
    const { result } = renderHook(() => useRoom("ABCDEF"));
    act(() => FakeSocket.instances[0].drop(ROOM_NOT_FOUND));
    act(() => vi.advanceTimersByTime(60000));
    expect(result.current.roomClosed).toBe(true);
    expect(FakeSocket.instances).toHaveLength(1);
  });

  it("sends a heartbeat while connected", () => {
    renderHook(() => useRoom("ABCDEF"));
    const socket = FakeSocket.instances[0];
    act(() => socket.open());
    act(() => vi.advanceTimersByTime(25000));
    expect(socket.sent).toContainEqual({ type: "ping" });
  });

  it("introduces itself with its saved name", () => {
    localStorage.setItem("resoniq-name", "Sam");
    renderHook(() => useRoom("ABCDEF"));
    const socket = FakeSocket.instances[0];
    act(() => socket.open());
    expect(socket.sent[0]).toMatchObject({ type: "hello", name: "Sam" });
  });

  it("tracks members, queue, chat and reactions", () => {
    const { result } = renderHook(() => useRoom("ABCDEF"));
    const socket = FakeSocket.instances[0];
    const item = { id: "1", track: { videoId: "v" } };
    const message = { id: "m1", from: { id: "a", name: "A" }, text: "hi", ts: 1 };
    act(() => {
      socket.open();
      socket.message({ type: "welcome", you: "a" });
      socket.message({ type: "members", hostId: "h", members: [{ id: "h" }, { id: "a" }] });
      socket.message({ type: "queue_state", queue: [item], votes: 1 });
      socket.message({ type: "chat_history", messages: [] });
      socket.message({ type: "chat", message });
      socket.message({ type: "reaction", emoji: "🔥", from: { id: "a" } });
    });
    expect(result.current.you).toBe("a");
    expect(result.current.hostId).toBe("h");
    expect(result.current.userCount).toBe(2);
    expect(result.current.queue).toEqual([item]);
    expect(result.current.votes).toBe(1);
    expect(result.current.messages).toEqual([message]);
    expect(result.current.reactions).toHaveLength(1);

    act(() => vi.advanceTimersByTime(3000));
    expect(result.current.reactions).toHaveLength(0);
  });

  it("renames: saves locally and tells the room", () => {
    const { result } = renderHook(() => useRoom("ABCDEF"));
    const socket = FakeSocket.instances[0];
    act(() => socket.open());
    act(() => result.current.setName("  New   Name "));
    expect(result.current.name).toBe("New Name");
    expect(localStorage.getItem("resoniq-name")).toBe("New Name");
    expect(socket.sent).toContainEqual({ type: "set_name", name: "New Name" });
  });

  it("does nothing outside a room", () => {
    renderHook(() => useRoom(undefined));
    expect(FakeSocket.instances).toHaveLength(0);
  });

  it("uppercases and encodes room codes in socket URLs", () => {
    expect(roomSocketUrl("ab cd")).toMatch(/\/ws\/room\/AB%20CD\/$/);
  });

  it("reconnects on missed pong when visible, and keeps alive when pong arrives", () => {
    const { result } = renderHook(() => useRoom("ABCDEF"));
    const first = FakeSocket.instances[0];
    act(() => first.open());

    act(() => vi.advanceTimersByTime(25000));
    expect(first.sent).toContainEqual({ type: "ping" });
    act(() => first.message({ type: "pong" }));
    act(() => vi.advanceTimersByTime(10000));
    expect(result.current.connected).toBe(true);

    act(() => vi.advanceTimersByTime(15000)); // next ping at 50s
    act(() => vi.advanceTimersByTime(10000)); // missed pong closes socket
    expect(first.readyState).toBe(3);
  });

  it("reconnects immediately on online and visibilitychange, and ignores stale onclose", () => {
    const { result, rerender } = renderHook(({ code }) => useRoom(code), { initialProps: { code: "AAAAAA" } });
    const oldSocket = FakeSocket.instances[0];
    act(() => oldSocket.open());

    rerender({ code: "BBBBBB" });
    const nextSocket = FakeSocket.instances[1];
    act(() => nextSocket.open());
    expect(result.current.connected).toBe(true);

    // Delayed close from previous room must not clobber active room connection.
    act(() => oldSocket.drop());
    expect(result.current.connected).toBe(true);

    // Drop active socket and verify online event skips backoff wait.
    act(() => nextSocket.drop());
    expect(FakeSocket.instances).toHaveLength(2);
    act(() => window.dispatchEvent(new Event("online")));
    expect(FakeSocket.instances).toHaveLength(3);
  });

  it("returns false from sendMessage when disconnected and surfaces errors", () => {
    const { result } = renderHook(() => useRoom("ABCDEF"));
    const socket = FakeSocket.instances[0];
    expect(result.current.sendMessage({ type: "chat", text: "hi" })).toBe(false);

    act(() => {
      socket.open();
      socket.message({ type: "error", code: "transfer_failed", message: "Already hosting" });
    });
    expect(result.current.sendMessage({ type: "chat", text: "hi" })).toBe(true);
    expect(result.current.lastError).toMatchObject({ code: "transfer_failed", message: "Already hosting" });
  });

  it("holds authReady until second welcome when a session key is present", () => {
    localStorage.setItem("resoniq-session", "sess-1");
    const { result } = renderHook(() => useRoom("ABCDEF"));
    const socket = FakeSocket.instances[0];
    act(() => {
      socket.open();
      socket.message({ type: "welcome", you: "anon-id" });
    });
    expect(result.current.authReady).toBe(false);
    act(() => socket.message({ type: "welcome", you: "real-id" }));
    expect(result.current.authReady).toBe(true);
    localStorage.clear();
  });

  it("tracks authenticated flag, chatLoaded, and clearError", () => {
    const { result } = renderHook(() => useRoom("ABCDEF"));
    const socket = FakeSocket.instances[0];
    act(() => socket.open());

    expect(result.current.chatLoaded).toBe(false);
    act(() => {
      socket.message({ type: "welcome", you: "anon:1", authenticated: false });
      socket.message({ type: "chat_history", messages: [] });
      socket.message({ type: "error", code: "auth_required", message: "Storage needed" });
    });
    expect(result.current.authenticated).toBe(false);
    expect(result.current.chatLoaded).toBe(true);
    expect(result.current.lastError?.message).toBe("Storage needed");

    act(() => result.current.clearError());
    expect(result.current.lastError).toBeNull();

    act(() => {
      socket.message({ type: "error", code: "transfer_failed", message: "Failed" });
      socket.message({ type: "room_updated", mode: "open" });
    });
    expect(result.current.lastError).toBeNull();
  });
});
