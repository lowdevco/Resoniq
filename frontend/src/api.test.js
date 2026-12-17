import { afterEach, expect, test, vi } from "vitest";
import { apiFetch, getSessionKey } from "./api";

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

test("stores the session key from a response and sends it back", async () => {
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
