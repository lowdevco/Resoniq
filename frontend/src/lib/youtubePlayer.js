export const YT_API_SRC = "https://www.youtube.com/iframe_api";

export const YT_STATES = {
  UNSTARTED: -1,
  ENDED: 0,
  PLAYING: 1,
  PAUSED: 2,
  BUFFERING: 3,
  CUED: 5,
};

let apiPromise = null;

export function _resetYouTubeApiForTests() {
  apiPromise = null;
}

export function getPlayerOrigin() {
  if (typeof window === "undefined") return "";
  const origin = window.location?.origin;
  return origin && origin !== "null" ? origin : "";
}

export function getPlayerVars(overrides = {}) {
  const origin = getPlayerOrigin();
  return {
    autoplay: 1,
    controls: 0,
    disablekb: 1,
    fs: 0,
    modestbranding: 1,
    rel: 0,
    showinfo: 0,
    playsinline: 1,
    enablejsapi: 1,
    ...(origin ? { origin } : {}),
    ...overrides,
  };
}

export function loadYouTubeIframeApi() {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return Promise.reject(new Error("YouTube IFrame API requires a browser environment"));
  }
  if (typeof window.YT?.Player === "function") {
    return Promise.resolve(window.YT);
  }
  if (apiPromise) return apiPromise;

  apiPromise = new Promise((resolve, reject) => {
    const prevReady = window.onYouTubeIframeAPIReady;
    let settled = false;
    let script = document.querySelector(`script[src="${YT_API_SRC}"]`);
    let created = false;

    const finish = (error, YT) => {
      if (settled) return;
      settled = true;
      if (window.onYouTubeIframeAPIReady === readyHandler) {
        window.onYouTubeIframeAPIReady = prevReady;
      }
      if (error) {
        apiPromise = null;
        if (created && script?.parentNode) script.parentNode.removeChild(script);
        reject(error);
      } else {
        resolve(YT);
      }
    };

    const readyHandler = () => {
      if (typeof prevReady === "function") prevReady();
      if (typeof window.YT?.Player === "function") finish(null, window.YT);
      else finish(new Error("YouTube IFrame API failed to initialize"));
    };

    window.onYouTubeIframeAPIReady = readyHandler;

    if (!script) {
      script = document.createElement("script");
      script.src = YT_API_SRC;
      script.async = true;
      created = true;
      script.addEventListener("error", () => finish(new Error("Failed to load YouTube IFrame API")), { once: true });
      (document.head || document.body).appendChild(script);
    } else {
      script.addEventListener("error", () => finish(new Error("Failed to load YouTube IFrame API")), { once: true });
    }
  });

  return apiPromise;
}

/**
 * Mounts a single persistent YT.Player iframe and switches tracks via loadVideoById/cueVideoById
 * so mobile browsers and PWAs preserve the user-gesture audio blessing across track changes.
 */
export function createPersistentYouTubePlayer({
  container,
  videoId,
  startSeconds = 0,
  autoplay = true,
  title = "",
  onReady,
  onStateChange,
  onError,
  onLoadError,
}) {
  let destroyed = false;
  let ready = false;
  let player = null;
  let currentVideoId = videoId || null;
  let pendingTitle = title || "";
  let pendingLoad = videoId
    ? { videoId, startSeconds: Math.max(0, Number(startSeconds) || 0), autoplay: autoplay !== false, title: pendingTitle }
    : null;

  const setTitle = (nextTitle) => {
    pendingTitle = nextTitle || "";
    const iframe = player?.getIframe?.();
    if (!iframe) return;
    if (pendingTitle) iframe.setAttribute?.("title", pendingTitle);
    iframe.setAttribute?.("tabindex", "-1");
  };

  const applyLoad = (spec) => {
    if (!player || !spec?.videoId) return;
    const start = Math.max(0, Number(spec.startSeconds) || 0);
    const args = start > 0 ? { videoId: spec.videoId, startSeconds: start } : spec.videoId;
    if (spec.autoplay !== false) {
      player.loadVideoById?.(args);
    } else if (typeof player.cueVideoById === "function") {
      player.cueVideoById(args);
    } else {
      player.loadVideoById?.(args);
      player.pauseVideo?.();
    }
    currentVideoId = spec.videoId;
    if (spec.title !== undefined) setTitle(spec.title);
  };

  const initPlayer = (YT) => {
    if (destroyed || !container) return;
    const spec = pendingLoad || { videoId: "", startSeconds: 0, autoplay: true, title: pendingTitle };
    const initialStart = Math.max(0, Number(spec.startSeconds) || 0);
    const loadedAtInit = {
      videoId: spec.videoId,
      startSeconds: initialStart,
      autoplay: spec.autoplay !== false,
    };
    currentVideoId = loadedAtInit.videoId || null;
    pendingLoad = null;

    container.innerHTML = "";
    const mountNode = document.createElement("div");
    mountNode.className = "w-full h-full";
    container.appendChild(mountNode);

    const options = {
      height: "100%",
      width: "100%",
      ...(loadedAtInit.videoId ? { videoId: loadedAtInit.videoId } : {}),
      playerVars: getPlayerVars({
        autoplay: loadedAtInit.autoplay ? 1 : 0,
        ...(initialStart > 0 ? { start: Math.floor(initialStart) } : {}),
      }),
      events: {
        onReady: (event) => {
          if (destroyed) return;
          ready = true;
          if (event?.target) player = event.target;
          setTitle(pendingTitle || spec.title);
          if (pendingLoad) {
            const next = pendingLoad;
            pendingLoad = null;
            if (
              next.videoId !== loadedAtInit.videoId ||
              next.startSeconds !== loadedAtInit.startSeconds ||
              next.autoplay !== loadedAtInit.autoplay
            ) {
              applyLoad(next);
            }
          }
          onReady?.(event);
        },
        onStateChange: (event) => {
          if (destroyed) return;
          onStateChange?.(event);
        },
        onError: (event) => {
          if (destroyed) return;
          onError?.(event);
        },
      },
    };

    player = new YT.Player(mountNode, options);
    setTitle(pendingTitle || spec.title);
  };

  if (typeof window !== "undefined" && typeof window.YT?.Player === "function") {
    initPlayer(window.YT);
  } else {
    loadYouTubeIframeApi()
      .then((YT) => initPlayer(YT))
      .catch((err) => {
        if (!destroyed) onLoadError?.(err);
      });
  }

  return {
    load(nextVideoId, { startSeconds: nextStart = 0, autoplay: nextAutoplay = true, title: nextTitle } = {}) {
      if (destroyed || !nextVideoId) return;
      const spec = {
        videoId: nextVideoId,
        startSeconds: Math.max(0, Number(nextStart) || 0),
        autoplay: nextAutoplay !== false,
        title: nextTitle !== undefined ? nextTitle : pendingTitle,
      };
      currentVideoId = spec.videoId;
      pendingTitle = spec.title;
      if (ready && player) {
        pendingLoad = null;
        applyLoad(spec);
      } else {
        pendingLoad = spec;
      }
    },
    setTitle,
    getPlayer: () => (ready ? player : null),
    getVideoId: () => currentVideoId,
    isReady: () => ready,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      ready = false;
      pendingLoad = null;
      try {
        player?.destroy?.();
      } catch {
        // ignore teardown errors from partially initialized iframes
      }
      player = null;
      if (container) container.innerHTML = "";
    },
  };
}
