import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  _resetYouTubeApiForTests,
  createPersistentYouTubePlayer,
  getPlayerVars,
  loadYouTubeIframeApi,
  YT_API_SRC,
} from "./youtubePlayer";

function createFakeYT() {
  const instances = [];
  const iframe = { setAttribute: vi.fn() };
  class FakePlayer {
    constructor(el, options) {
      this.el = el;
      this.options = options;
      this.loadVideoById = vi.fn();
      this.cueVideoById = vi.fn();
      this.pauseVideo = vi.fn();
      this.destroy = vi.fn();
      this.getIframe = vi.fn(() => iframe);
      instances.push(this);
    }
    triggerReady() {
      this.options.events.onReady({ target: this });
    }
    triggerState(data) {
      this.options.events.onStateChange({ target: this, data });
    }
    triggerError(data) {
      this.options.events.onError({ target: this, data });
    }
  }
  return { YT: { Player: FakePlayer }, instances, iframe };
}

beforeEach(() => {
  _resetYouTubeApiForTests();
  document.head.innerHTML = "";
  document.body.innerHTML = "";
  delete window.YT;
  delete window.onYouTubeIframeAPIReady;
});

afterEach(() => {
  _resetYouTubeApiForTests();
  delete window.YT;
  delete window.onYouTubeIframeAPIReady;
});

describe("getPlayerVars", () => {
  test("sets playsinline, enablejsapi, and origin safely", () => {
    const vars = getPlayerVars({ start: 42 });
    expect(vars.playsinline).toBe(1);
    expect(vars.enablejsapi).toBe(1);
    expect(vars.autoplay).toBe(1);
    expect(vars.start).toBe(42);
    if (window.location.origin && window.location.origin !== "null") {
      expect(vars.origin).toBe(window.location.origin);
    } else {
      expect(vars.origin).toBeUndefined();
    }
  });
});

describe("loadYouTubeIframeApi", () => {
  test("loads script once, chains existing callback, and clears cache on error", async () => {
    const prevReady = vi.fn();
    window.onYouTubeIframeAPIReady = prevReady;

    const p1 = loadYouTubeIframeApi();
    const p2 = loadYouTubeIframeApi();
    expect(p1).toBe(p2);

    const scripts = document.querySelectorAll(`script[src="${YT_API_SRC}"]`);
    expect(scripts).toHaveLength(1);

    const fake = createFakeYT();
    window.YT = fake.YT;
    window.onYouTubeIframeAPIReady();

    await expect(p1).resolves.toBe(fake.YT);
    expect(prevReady).toHaveBeenCalledTimes(1);
    expect(window.onYouTubeIframeAPIReady).toBe(prevReady);

    // Retry behavior after load error
    _resetYouTubeApiForTests();
    delete window.YT;
    delete window.onYouTubeIframeAPIReady;
    document.head.innerHTML = "";

    const failing = loadYouTubeIframeApi();
    const badScript = document.querySelector(`script[src="${YT_API_SRC}"]`);
    badScript.dispatchEvent(new Event("error"));
    await expect(failing).rejects.toThrow("Failed to load YouTube IFrame API");
    expect(document.querySelectorAll(`script[src="${YT_API_SRC}"]`)).toHaveLength(0);

    const retry = loadYouTubeIframeApi();
    expect(document.querySelectorAll(`script[src="${YT_API_SRC}"]`)).toHaveLength(1);
    const fake2 = createFakeYT();
    window.YT = fake2.YT;
    window.onYouTubeIframeAPIReady();
    await expect(retry).resolves.toBe(fake2.YT);
  });
});

describe("createPersistentYouTubePlayer", () => {
  test("reuses one YT.Player across track changes with loadVideoById and cueVideoById", () => {
    const fake = createFakeYT();
    window.YT = fake.YT;
    const container = document.createElement("div");
    const onReady = vi.fn();

    const controller = createPersistentYouTubePlayer({
      container,
      videoId: "a",
      startSeconds: 0,
      autoplay: true,
      title: "Song A",
      onReady,
    });

    expect(fake.instances).toHaveLength(1);
    const yt = fake.instances[0];
    expect(yt.el.parentNode).toBe(container);
    expect(yt.options.videoId).toBe("a");
    expect(yt.options.playerVars.playsinline).toBe(1);
    expect(yt.options.playerVars.enablejsapi).toBe(1);

    yt.triggerReady();
    expect(onReady).toHaveBeenCalledTimes(1);
    expect(fake.iframe.setAttribute).toHaveBeenCalledWith("title", "Song A");
    expect(fake.iframe.setAttribute).toHaveBeenCalledWith("tabindex", "-1");

    controller.load("b", { startSeconds: 0, autoplay: true, title: "Song B" });
    expect(fake.instances).toHaveLength(1);
    expect(yt.destroy).not.toHaveBeenCalled();
    expect(yt.loadVideoById).toHaveBeenLastCalledWith("b");
    expect(fake.iframe.setAttribute).toHaveBeenCalledWith("title", "Song B");

    controller.load("c", { startSeconds: 37.5, autoplay: true, title: "Song C" });
    expect(yt.loadVideoById).toHaveBeenLastCalledWith({ videoId: "c", startSeconds: 37.5 });

    controller.load("d", { startSeconds: 12, autoplay: false, title: "Song D" });
    expect(yt.cueVideoById).toHaveBeenLastCalledWith({ videoId: "d", startSeconds: 12 });

    controller.destroy();
    expect(yt.destroy).toHaveBeenCalledTimes(1);
    expect(container.innerHTML).toBe("");
  });

  test("queues track switches before onReady and applies only the latest once ready", () => {
    const fake = createFakeYT();
    window.YT = fake.YT;
    const container = document.createElement("div");

    const controller = createPersistentYouTubePlayer({
      container,
      videoId: "a",
      startSeconds: 0,
      autoplay: true,
      title: "Song A",
    });

    const yt = fake.instances[0];
    controller.load("b", { startSeconds: 10, autoplay: true, title: "Song B" });
    controller.load("c", { startSeconds: 25, autoplay: true, title: "Song C" });
    expect(yt.loadVideoById).not.toHaveBeenCalled();

    yt.triggerReady();
    expect(yt.loadVideoById).toHaveBeenCalledTimes(1);
    expect(yt.loadVideoById).toHaveBeenCalledWith({ videoId: "c", startSeconds: 25 });
    expect(fake.iframe.setAttribute).toHaveBeenCalledWith("title", "Song C");
  });

  test("uses the latest pending track if changed while the API script is loading", async () => {
    const container = document.createElement("div");
    const controller = createPersistentYouTubePlayer({
      container,
      videoId: "a",
      startSeconds: 0,
      autoplay: true,
      title: "Song A",
    });

    controller.load("z", { startSeconds: 42.9, autoplay: false, title: "Song Z" });
    const fake = createFakeYT();
    window.YT = fake.YT;
    window.onYouTubeIframeAPIReady();
    await Promise.resolve();
    await Promise.resolve();

    expect(fake.instances).toHaveLength(1);
    expect(fake.instances[0].options.videoId).toBe("z");
    expect(fake.instances[0].options.playerVars.autoplay).toBe(0);
    expect(fake.instances[0].options.playerVars.start).toBe(42);
    expect(controller.getVideoId()).toBe("z");
  });

  test("reports API load failure via onLoadError and ignores creation after destroy", async () => {
    const onLoadError = vi.fn();
    createPersistentYouTubePlayer({
      container: document.createElement("div"),
      videoId: "a",
      onLoadError,
    });
    document.querySelector(`script[src="${YT_API_SRC}"]`).dispatchEvent(new Event("error"));
    await Promise.resolve();
    await Promise.resolve();
    expect(onLoadError).toHaveBeenCalledTimes(1);

    const destroyedController = createPersistentYouTubePlayer({
      container: document.createElement("div"),
      videoId: "a",
    });
    destroyedController.destroy();
    const fake = createFakeYT();
    window.YT = fake.YT;
    window.onYouTubeIframeAPIReady();
    await Promise.resolve();
    await Promise.resolve();
    expect(fake.instances).toHaveLength(0);
  });
});
