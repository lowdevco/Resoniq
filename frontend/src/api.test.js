import { afterEach, expect, test, vi } from "vitest";
import { apiFetch, getSessionKey } from "./api";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  localStorage.clear();
});

test("stores the session key from a response and sends it back on /api/*", async () => {
  const fetchMock = vi.fn(async () => new Response("{}", { headers: { "X-Session-Key": "abc123" } }));
  vi.stubGlobal("fetch", fetchMock);

  await apiFetch("/api/get-room?code=X");
  expect(getSessionKey()).toBe("abc123");

  await apiFetch("/api/join-room", { method: "POST", headers: { "Content-Type": "application/json" } });
  const [, options] = fetchMock.mock.calls[1];
  expect(options.headers.get("X-Session-Key")).toBe("abc123");
  expect(options.headers.get("Content-Type")).toBe("application/json");
  expect(options.credentials).toBe("include");
});

test("omits X-Session-Key and credentials on /api/health and /music/* GETs", async () => {
  localStorage.setItem("resoniq-session", "abc123");
  const fetchMock = vi.fn(async () => new Response("{}"));
  vi.stubGlobal("fetch", fetchMock);

  await apiFetch("/api/health?t=1");
  await apiFetch("/music/search?q=test");

  for (const [, options] of fetchMock.mock.calls) {
    expect(options.headers.get("X-Session-Key")).toBeNull();
    expect(options.credentials).toBe("omit");
  }
});

test("collapses duplicate path slashes without mangling query strings", async () => {
  const fetchMock = vi.fn(async () => new Response("{}"));
  vi.stubGlobal("fetch", fetchMock);

  await apiFetch("//music//search?ref=http://example.com//a");
  expect(fetchMock.mock.calls[0][0]).toContain("/music/search?ref=http://example.com//a");
});

test("falls back to in-memory session key when localStorage throws", async () => {
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new Error("blocked");
  });
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("blocked");
  });
  const fetchMock = vi.fn(async () => new Response("{}", { headers: { "X-Session-Key": "mem-key" } }));
  vi.stubGlobal("fetch", fetchMock);

  await apiFetch("/api/get-room?code=ABC");
  expect(getSessionKey()).toBe("mem-key");

  await apiFetch("/api/leave-room", { method: "POST" });
  expect(fetchMock.mock.calls[1][1].headers.get("X-Session-Key")).toBe("mem-key");
  vi.restoreAllMocks();
});

test("aborts requests that exceed timeoutMs", async () => {
  vi.useFakeTimers();
  const fetchMock = vi.fn(
    (_url, { signal }) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason));
      })
  );
  vi.stubGlobal("fetch", fetchMock);

  const pending = apiFetch("/api/health", { timeoutMs: 50 });
  const assertion = expect(pending).rejects.toThrow(/timed out/i);
  await vi.advanceTimersByTimeAsync(50);
  await assertion;
});
