import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fetchHealth = vi.fn();
vi.mock("../../api", () => ({ apiFetch: (...args) => fetchHealth(...args) }));

async function loadHook() {
  vi.resetModules();
  const { default: useServerWake } = await import("./useServerWake");
  return renderHook(() => useServerWake());
}

const ok = () => Promise.resolve({ ok: true });
const unavailable = () => Promise.resolve({ ok: false });
const never = (_url, { signal }) =>
  new Promise((_resolve, reject) => {
    signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
  });

describe("useServerWake", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    fetchHealth.mockReset();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("is ready straight away when the server answers quickly", async () => {
    fetchHealth.mockImplementation(ok);
    const { result } = await loadHook();
    await act(async () => {});
    expect(result.current.status).toBe("ready");
  });

  it("shows waking after a delay, then becomes ready", async () => {
    let wake;
    fetchHealth.mockImplementationOnce(() => new Promise((resolve) => (wake = resolve)));
    const { result } = await loadHook();
    expect(result.current.status).toBe("checking");

    await act(async () => vi.advanceTimersByTime(1500));
    expect(result.current.status).toBe("waking");

    await act(async () => vi.advanceTimersByTime(3000));
    expect(result.current.elapsed).toBe(4);

    await act(async () => wake({ ok: true }));
    expect(result.current.status).toBe("ready");
  });

  it("retries while the server returns errors", async () => {
    fetchHealth.mockImplementationOnce(unavailable).mockImplementationOnce(unavailable).mockImplementation(ok);
    const { result } = await loadHook();
    await act(async () => {});
    await act(async () => vi.advanceTimersByTime(2000));
    await act(async () => vi.advanceTimersByTime(2000));
    expect(fetchHealth).toHaveBeenCalledTimes(3);
    expect(result.current.status).toBe("ready");
  });

  it("gives up after 90 seconds and can try again", async () => {
    fetchHealth.mockImplementation(never);
    const { result } = await loadHook();
    for (let i = 0; i < 7; i += 1) {
      await act(async () => vi.advanceTimersByTime(15000));
      await act(async () => vi.advanceTimersByTime(2000));
    }
    expect(result.current.status).toBe("offline");

    fetchHealth.mockImplementation(ok);
    await act(async () => result.current.retry());
    expect(result.current.status).toBe("ready");
  });

  it("re-checks the server after staleness TTL expires", async () => {
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    fetchHealth.mockImplementation(ok);
    const { result, unmount } = await loadHook();
    await act(async () => {});
    expect(result.current.status).toBe("ready");
    expect(fetchHealth).toHaveBeenCalledTimes(1);
    expect(fetchHealth.mock.calls[0][1]).toMatchObject({ auth: false });
    unmount();

    const { default: useServerWake } = await import("./useServerWake");
    vi.setSystemTime(new Date("2026-01-01T00:11:00Z"));
    const second = renderHook(() => useServerWake());
    await act(async () => {});
    expect(fetchHealth).toHaveBeenCalledTimes(2);
    expect(second.result.current.status).toBe("ready");
  });

  it("fails fast when offline and retries on online event", async () => {
    const original = navigator.onLine;
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    try {
      fetchHealth.mockImplementation(ok);
      const { result } = await loadHook();
      await act(async () => {});
      expect(result.current.status).toBe("offline");
      expect(fetchHealth).not.toHaveBeenCalled();

      Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
      await act(async () => {
        window.dispatchEvent(new Event("online"));
      });
      await act(async () => {});
      expect(fetchHealth).toHaveBeenCalledTimes(1);
      expect(result.current.status).toBe("ready");
    } finally {
      Object.defineProperty(navigator, "onLine", { configurable: true, value: original });
    }
  });

  it("defers initial health check while document.hidden until visible", async () => {
    const original = Object.getOwnPropertyDescriptor(document, "hidden");
    let hidden = true;
    Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
    try {
      fetchHealth.mockImplementation(ok);
      const { result } = await loadHook();
      await act(async () => vi.advanceTimersByTime(5000));
      expect(fetchHealth).not.toHaveBeenCalled();

      hidden = false;
      await act(async () => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await act(async () => {});
      expect(fetchHealth).toHaveBeenCalledTimes(1);
      expect(result.current.status).toBe("ready");
    } finally {
      if (original) Object.defineProperty(document, "hidden", original);
      else delete document.hidden;
    }
  });

  it("triggerWake re-checks after cooldown/staleness and ignores loops within cooldown", async () => {
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    fetchHealth.mockImplementation(ok);
    const { result } = await loadHook();
    await act(async () => {});
    expect(fetchHealth).toHaveBeenCalledTimes(1);

    // Within 30s cooldown: triggerWake is a no-op.
    await act(async () => result.current.triggerWake());
    expect(fetchHealth).toHaveBeenCalledTimes(1);

    // Past cooldown: triggerWake re-checks /api/health.
    vi.setSystemTime(new Date("2026-01-01T00:01:00Z"));
    await act(async () => result.current.triggerWake());
    await act(async () => {});
    expect(fetchHealth).toHaveBeenCalledTimes(2);
    expect(result.current.status).toBe("ready");
  });
});
