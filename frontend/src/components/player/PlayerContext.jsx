import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import PlayerBar from "./PlayerBar";
import { expectedPosition, needsSeek } from "../../lib/sync";
import { canControl as canControlRoom } from "../../lib/roomModes";
import { addRecent, getLibrary } from "../../lib/library";
import { createPersistentYouTubePlayer, YT_STATES } from "../../lib/youtubePlayer";
import { loadRadio } from "../Hook/useRecommendations";

const AUTOPLAY_CHECK_MS = 6000;
const SKIP_AFTER_ERROR_MS = 2000;
const MAX_ERROR_SKIPS = 3;
const NOTICE_MS = 5000;
const AUTOPLAY_SKIP_RECENT = 30;
const AUTOPLAY_NOTICE = "Autoplay:";
const RESTART_THRESHOLD = 3;
const SEEK_STEP = 5;
const MAX_PREFETCHED_RADIOS = 100;
const AUTH_REQUIRED_NOTICE = "Enable cookies or site storage to control room playback.";

function updateMediaSessionPosition(position, dur) {
  const session = typeof navigator !== "undefined" ? navigator.mediaSession : null;
  if (!session || typeof session.setPositionState !== "function") return;
  if (!Number.isFinite(dur) || dur <= 0) return;
  const clamped = Math.max(0, Math.min(dur, Number.isFinite(position) ? position : 0));
  try {
    session.setPositionState({ duration: dur, playbackRate: 1, position: clamped });
  } catch {
    // Some browsers reject position updates during transitions or lack full support.
  }
}

const PlayerContext = createContext(null);
// Position changes twice a second; only the player bar needs it, so it lives apart.
const PlayerTimeContext = createContext({ currentTime: 0, duration: 0 });

export function usePlayer() {
  return useContext(PlayerContext);
}

export function usePlayerTime() {
  return useContext(PlayerTimeContext);
}

let localId = 0;
const queueItem = (track) => ({ id: `local-${++localId}`, track, addedBy: null });

export function PlayerProvider({ room, children }) {
  const {
    inRoom,
    roomCode = null,
    loading: roomLoading = false,
    isHost,
    mode,
    sync,
    sendMessage,
    queue: roomQueue,
    votes,
    memberCount,
    authenticated: rawAuthenticated = true,
    connected = true,
    members = [],
  } = room;
  const authenticated = !inRoom || rawAuthenticated;
  const canControl = canControlRoom({ inRoom, isHost, mode });

  const [currentTrack, setCurrentTrack] = useState(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(50);
  const [isMuted, setIsMuted] = useState(false);
  const [isShuffle, setIsShuffle] = useState(false);
  const [isRepeat, setIsRepeat] = useState(false);
  const [nowPlayingOpen, setNowPlayingOpen] = useState(false);
  const [context, setContext] = useState([]); // the list the current song was started from
  const [localQueue, setLocalQueue] = useState([]);
  const [isLoading, setIsLoading] = useState(false);
  const [notice, setNotice] = useState("");
  const errorSkips = useRef(0);

  const queue = inRoom ? roomQueue : localQueue;
  const playerRef = useRef(null);
  const controllerRef = useRef(null);
  const mountContainerRef = useRef(null);
  const pendingTrackOptionsRef = useRef(null);
  const autoplayCheckTimerRef = useRef(null);
  const pendingAutoplayRecheckRef = useRef(null);
  const errorSkipTimerRef = useRef(null);
  const prefetchedRadioIdsRef = useRef(new Set());
  const handlersRef = useRef({});
  const syncRef = useRef(sync);
  const localPauseRef = useRef(false);
  syncRef.current = sync;

  // Every action and persistent YouTube callback reads the newest state through this ref.
  const latest = useRef({});
  latest.current = {
    inRoom, roomCode, isHost, canControl, authenticated, connected, sendMessage, currentTrack, isPlaying,
    currentTime, duration, volume, isMuted, isShuffle, isRepeat, context, queue,
  };

  const clearAutoplayCheckRef = useRef(null);
  const ensurePlayerRef = useRef(null);
  const clearAutoplayCheck = () => {
    clearTimeout(autoplayCheckTimerRef.current);
    autoplayCheckTimerRef.current = null;
    pendingAutoplayRecheckRef.current = null;
  };
  clearAutoplayCheckRef.current = clearAutoplayCheck;

  const scheduleAutoplayCheck = (target, videoId) => {
    clearAutoplayCheck();
    if (!target || !videoId) return;
    autoplayCheckTimerRef.current = setTimeout(() => {
      autoplayCheckTimerRef.current = null;
      if (playerRef.current !== target || latest.current.currentTrack?.videoId !== videoId) return;
      if (!latest.current.isPlaying) return;
      // Background-throttled tabs often delay iframe startup; defer the check until visible again.
      if (typeof document !== "undefined" && document.hidden) {
        pendingAutoplayRecheckRef.current = { target, videoId };
        return;
      }
      const state = target.getPlayerState?.();
      if (state !== YT_STATES.PLAYING && state !== YT_STATES.BUFFERING) {
        setIsPlaying(false);
        setIsLoading(false);
        setNotice("Your browser paused autoplay. Press play to start.");
      }
    }, AUTOPLAY_CHECK_MS);
  };

  const ensurePlayer = (track, { startSeconds = 0, autoplay: shouldAutoplay = true } = {}) => {
    if (!track?.videoId) return;
    const title = `YouTube player: ${track.title}`;
    if (!controllerRef.current) {
      if (!mountContainerRef.current) return;
      controllerRef.current = createPersistentYouTubePlayer({
        container: mountContainerRef.current,
        videoId: track.videoId,
        startSeconds,
        autoplay: shouldAutoplay,
        title,
        onReady: (e) => handlersRef.current.onReady?.(e),
        onStateChange: (e) => handlersRef.current.onStateChange?.(e),
        onError: (e) => handlersRef.current.onError?.(e),
        onLoadError: (e) => handlersRef.current.onLoadError?.(e),
      });
      return;
    }
    controllerRef.current.load(track.videoId, { startSeconds, autoplay: shouldAutoplay, title });
    if (shouldAutoplay && playerRef.current) {
      scheduleAutoplayCheck(playerRef.current, track.videoId);
    } else {
      clearAutoplayCheck();
    }
  };
  ensurePlayerRef.current = ensurePlayer;

  const actions = useMemo(() => {
    const s = () => latest.current;
    const broadcast = (type, track, time, playing, replaces) => {
      if (s().inRoom) s().sendMessage({ type, track, currentTime: time, isPlaying: playing, replaces });
    };
    const requireRoomAuth = () => {
      if (s().inRoom && !s().authenticated) {
        setNotice(AUTH_REQUIRED_NOTICE);
        return false;
      }
      return true;
    };

    const applySync = () => {
      const target = syncRef.current;
      const player = playerRef.current;
      if (!target?.track || !player || localPauseRef.current) return;
      if (controllerRef.current && controllerRef.current.getVideoId?.() !== target.track.videoId) return;
      const position = Math.max(0, expectedPosition(target));
      const actual = typeof player.getCurrentTime === "function" ? player.getCurrentTime() : 0;
      if (needsSeek(actual, position)) {
        player.seekTo(position, true);
        setCurrentTime(position);
        updateMediaSessionPosition(position, player.getDuration?.() || s().duration);
      }
      if (target.isPlaying) player.playVideo();
      else {
        player.pauseVideo();
        setIsLoading(false);
      }
      setIsPlaying(Boolean(target.isPlaying));
    };

    const updateLocalQueue = (updater) => {
      const nextQueue = updater(latest.current.queue);
      latest.current.queue = nextQueue;
      setLocalQueue(nextQueue);
      return nextQueue;
    };

    const start = (track, replaces) => {
      pendingTrackOptionsRef.current = { videoId: track.videoId, startSeconds: 0, autoplay: true };
      latest.current.currentTrack = track;
      latest.current.isPlaying = true;
      setCurrentTrack(track);
      setCurrentTime(0);
      setDuration(0);
      setIsPlaying(true);
      setIsLoading(true);
      broadcast("play_song", track, 0, true, replaces);
    };

    const toggle = () => {
      const player = playerRef.current;
      const { canControl: can, isPlaying: playing, currentTrack: track } = s();
      if (!player) {
        // Retry loading the player if the initial IFrame API script fetch failed while offline.
        if (track && !controllerRef.current) {
          latest.current.isPlaying = true;
          setIsPlaying(true);
          setIsLoading(true);
          setNotice("");
          ensurePlayerRef.current?.(track, { startSeconds: 0, autoplay: true });
        }
        return;
      }
      const position = typeof player.getCurrentTime === "function" ? player.getCurrentTime() : 0;
      if (!can) {
        // Listeners can pause for themselves; resuming jumps back to the room.
        localPauseRef.current = playing;
        if (playing) {
          player.pauseVideo();
          latest.current.isPlaying = false;
          setIsPlaying(false);
        } else if (syncRef.current?.track) {
          applySync();
        } else {
          player.playVideo();
          latest.current.isPlaying = true;
          setIsPlaying(true);
        }
        return;
      }
      if (!requireRoomAuth()) return;
      if (playing) player.pauseVideo();
      else player.playVideo();
      latest.current.isPlaying = !playing;
      setIsPlaying(!playing);
      setNotice("");
      broadcast(playing ? "pause_song" : "play_song", track, position, !playing);
    };

    const play = (track, list) => {
      if (!s().canControl || !track) return;
      if (!requireRoomAuth()) return;
      if (list) setContext(list);
      if (s().currentTrack?.videoId === track.videoId) toggle();
      else start(track);
    };

    // The song before/after the current one in the list it came from; null past either end.
    const neighbour = (step) => {
      const { context: list, currentTrack: track, isShuffle: shuffle } = s();
      if (step > 0 && shuffle) {
        const others = list.filter((t) => t.videoId !== track?.videoId);
        return others.length ? others[Math.floor(Math.random() * others.length)] : null;
      }
      const index = track ? list.findIndex((t) => t.videoId === track.videoId) : -1;
      if (index === -1) return null;
      return list[index + step] ?? null;
    };

    // Out of songs: keep going with similar ones (YouTube Music's radio for this song),
    // skipping what was just played, instead of looping or stopping.
    const autoplay = (replaces) => {
      const seed = s().currentTrack;
      if (!seed) return;
      const startInRoom = s().inRoom;
      const startRoomCode = s().roomCode;
      loadRadio(seed.videoId).then((radio) => {
        if (s().inRoom !== startInRoom || s().roomCode !== startRoomCode) return;
        if (s().currentTrack?.videoId !== seed.videoId) return; // moved on while loading
        const played = new Set([seed.videoId, ...getLibrary().recent.slice(0, AUTOPLAY_SKIP_RECENT).map((t) => t.videoId)]);
        const fresh = radio.filter((t) => !played.has(t.videoId));
        const list = fresh.length ? fresh : radio.filter((t) => t.videoId !== seed.videoId);
        if (list.length === 0) {
          // No similar songs (offline or none found): fall back to looping the list we had.
          const first = s().context.find((t) => t.videoId !== seed.videoId);
          if (first) start(first, replaces);
          else setIsPlaying(false);
          return;
        }
        setContext(list);
        setNotice(`${AUTOPLAY_NOTICE} songs like “${seed.title}”`);
        start(list[0], replaces);
      });
    };

    const next = (replaces) => {
      const { canControl: can, inRoom: room, queue: q } = s();
      if (!can) return;
      if (!requireRoomAuth()) return;
      if (q.length > 0) {
        if (room) {
          s().sendMessage({ type: "next_song", replaces }); // the server pops the shared queue
        } else {
          const [first] = q;
          updateLocalQueue((items) => items.slice(1));
          start(first.track);
        }
        return;
      }
      const track = neighbour(1);
      if (track) start(track, replaces);
      else autoplay(replaces);
    };

    const seek = (time) => {
      const player = playerRef.current;
      if (!s().canControl || !player) return;
      if (!requireRoomAuth()) return;
      const pos = Math.max(0, time);
      player.seekTo(pos, true);
      setCurrentTime(pos);
      updateMediaSessionPosition(pos, player.getDuration?.() || s().duration);
      broadcast("seek_song", s().currentTrack, pos, s().isPlaying);
    };

    const prev = () => {
      if (!s().canControl) return;
      if (!requireRoomAuth()) return;
      if ((playerRef.current?.getCurrentTime?.() ?? 0) > RESTART_THRESHOLD) {
        seek(0);
        return;
      }
      const track = neighbour(-1);
      if (track) start(track);
    };

    const addToQueue = (tracks, playNext = false) => {
      const list = (Array.isArray(tracks) ? tracks : [tracks]).filter(Boolean);
      if (!s().canControl || list.length === 0) return false;
      if (!requireRoomAuth()) return false;
      if (s().inRoom) {
        return s().sendMessage({ type: "queue_add", tracks: list, next: playNext }) !== false;
      }
      const items = list.map(queueItem);
      updateLocalQueue((q) => (playNext ? [...items, ...q] : [...q, ...items]));
      return true;
    };

    const playAll = (tracks, startIndex = 0) => {
      if (!s().canControl || tracks.length === 0) return;
      if (!requireRoomAuth()) return;
      const first = tracks[startIndex];
      setContext(tracks);
      latest.current.context = tracks;
      if (!s().inRoom) updateLocalQueue(() => []);
      start(first);
      // In a room the rest goes into the shared queue so everyone's player agrees on what's next.
      if (s().inRoom) addToQueue(tracks.slice(startIndex + 1), true);
    };

    return {
      applySync,
      toggle,
      play,
      playAll,
      next,
      prev,
      seek,
      seekBy: (delta) => {
        const player = playerRef.current;
        if (player && typeof player.getCurrentTime === "function") seek(Math.max(0, player.getCurrentTime() + delta));
      },
      addToQueue,
      removeFromQueue: (id) => {
        if (!s().canControl) return;
        if (!requireRoomAuth()) return;
        if (s().inRoom) s().sendMessage({ type: "queue_remove", id });
        else updateLocalQueue((q) => q.filter((item) => item.id !== id));
      },
      moveInQueue: (id, to) => {
        if (!s().canControl) return;
        if (!requireRoomAuth()) return;
        if (s().inRoom) {
          s().sendMessage({ type: "queue_move", id, to });
          return;
        }
        updateLocalQueue((q) => {
          const items = [...q];
          const from = items.findIndex((item) => item.id === id);
          if (from === -1) return q;
          const [item] = items.splice(from, 1);
          items.splice(Math.max(0, Math.min(to, items.length)), 0, item);
          return items;
        });
      },
      voteSkip: () => {
        if (!requireRoomAuth()) return false;
        return s().sendMessage({ type: "vote_skip" }) !== false;
      },
      setVolume: (value) => {
        setVolume(value);
        const player = playerRef.current;
        if (!player) return;
        player.setVolume(value);
        if (value > 0 && s().isMuted) {
          player.unMute();
          setIsMuted(false);
        }
      },
      toggleMute: () => {
        const player = playerRef.current;
        if (!player) return;
        if (s().isMuted || s().volume === 0) {
          player.unMute();
          player.setVolume(s().volume || 50);
          if (!s().volume) setVolume(50);
          setIsMuted(false);
        } else {
          player.mute();
          setIsMuted(true);
        }
      },
      toggleShuffle: () => setIsShuffle((v) => !v),
      toggleRepeat: () => setIsRepeat((v) => !v),
      openNowPlaying: () => setNowPlayingOpen(true),
      closeNowPlaying: () => setNowPlayingOpen(false),
    };
  }, []);

  // --- room sync ------------------------------------------------------------

  // Stop solo (or prior room) playback when entering or switching rooms unless fresh room sync arrived.
  const prevRoomRef = useRef({ inRoom, roomCode });
  const prevSyncRef = useRef(sync);
  useEffect(() => {
    const prev = prevRoomRef.current;
    const prevSync = prevSyncRef.current;
    prevRoomRef.current = { inRoom, roomCode };
    const enteringRoom = !prev.inRoom && inRoom;
    const switchingRoom = prev.inRoom && inRoom && roomCode !== prev.roomCode;
    if (!enteringRoom && !switchingRoom) return;

    const hasRoomSync = Boolean(sync?.track) && (enteringRoom || sync !== prevSync);
    localPauseRef.current = false;
    errorSkips.current = 0;
    setContext([]);
    setLocalQueue([]);
    latest.current.context = [];
    latest.current.queue = [];

    if (hasRoomSync) {
      setNowPlayingOpen(false);
      return;
    }

    clearAutoplayCheck();
    clearTimeout(errorSkipTimerRef.current);
    errorSkipTimerRef.current = null;
    pendingTrackOptionsRef.current = null;
    latest.current.currentTrack = null;
    latest.current.isPlaying = false;
    setCurrentTrack(null);
    setIsPlaying(false);
    setIsLoading(false);
    setCurrentTime(0);
    setDuration(0);
    setNowPlayingOpen(false);
    setNotice("");
    const yt = playerRef.current;
    if (yt) {
      if (typeof yt.stopVideo === "function") yt.stopVideo();
      else yt.pauseVideo?.();
    }
  }, [inRoom, roomCode]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    prevSyncRef.current = sync;
  }, [sync]);

  useEffect(() => {
    if (canControl) localPauseRef.current = false;
  }, [canControl]);

  useEffect(() => {
    // Listening-party guests land on the big now-playing view whenever the song changes.
    if (!roomLoading && !canControl && currentTrack) setNowPlayingOpen(true);
  }, [roomLoading, canControl, currentTrack?.videoId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep one persistent YouTube iframe across all track changes (never recreate it per song);
  // loadVideoById preserves the browser's audio gesture permission while keeping dynamic React/room
  // queues, shuffle, repeat, prev, seek, and autoplay filtering fully under app control.
  useEffect(() => {
    if (!currentTrack) return;
    clearTimeout(errorSkipTimerRef.current);
    errorSkipTimerRef.current = null;
    addRecent(currentTrack);
    const pending = pendingTrackOptionsRef.current;
    const opts = pending?.videoId === currentTrack.videoId
      ? pending
      : { startSeconds: 0, autoplay: latest.current.isPlaying };
    pendingTrackOptionsRef.current = null;
    ensurePlayer(currentTrack, opts);
  }, [currentTrack?.videoId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onVisibilityChange = () => {
      if (typeof document === "undefined" || document.hidden) return;
      const pending = pendingAutoplayRecheckRef.current;
      if (!pending) return;
      pendingAutoplayRecheckRef.current = null;
      if (
        playerRef.current === pending.target &&
        latest.current.currentTrack?.videoId === pending.videoId &&
        latest.current.isPlaying
      ) {
        scheduleAutoplayCheck(pending.target, pending.videoId);
      }
    };
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibilityChange);
    }
    return () => {
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibilityChange);
      }
      clearAutoplayCheck();
      clearTimeout(errorSkipTimerRef.current);
      errorSkipTimerRef.current = null;
      controllerRef.current?.destroy();
      controllerRef.current = null;
      playerRef.current = null;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!inRoom) {
      setLocalQueue([]);
      localPauseRef.current = false;
    }
  }, [inRoom]);

  useEffect(() => {
    if (!inRoom || !sync?.track) return;
    if (sync.track.videoId !== latest.current.currentTrack?.videoId) {
      localPauseRef.current = false;
      const startSeconds = Math.max(0, expectedPosition(sync));
      pendingTrackOptionsRef.current = {
        videoId: sync.track.videoId,
        startSeconds,
        autoplay: Boolean(sync.isPlaying),
      };
      setCurrentTrack(sync.track);
      setCurrentTime(startSeconds);
      setDuration(0);
      setIsPlaying(Boolean(sync.isPlaying));
      setIsLoading(Boolean(sync.isPlaying));
      return;
    }
    actions.applySync();
  }, [sync, inRoom, actions]);

  // Prefetch autoplay radio while the last track is playing so YT_ENDED resolves immediately from cache.
  // In rooms only the host prefetches so open parties don't multiply requests to the backend.
  useEffect(() => {
    if (!currentTrack?.videoId || !isPlaying || !canControl || isRepeat) return;
    if (inRoom && !isHost) return;
    if (queue.length > 0) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;

    const index = context.findIndex((t) => t.videoId === currentTrack.videoId);
    const hasNext = isShuffle
      ? context.some((t) => t.videoId !== currentTrack.videoId)
      : index !== -1 && index < context.length - 1;
    if (hasNext) return;

    const seedId = currentTrack.videoId;
    if (prefetchedRadioIdsRef.current.has(seedId)) return;
    if (prefetchedRadioIdsRef.current.size >= MAX_PREFETCHED_RADIOS) {
      const oldest = prefetchedRadioIdsRef.current.values().next().value;
      prefetchedRadioIdsRef.current.delete(oldest);
    }
    prefetchedRadioIdsRef.current.add(seedId);
    Promise.resolve(loadRadio(seedId)).catch(() => {});
  }, [currentTrack?.videoId, isPlaying, canControl, isRepeat, inRoom, isHost, queue.length, context, isShuffle]);

  useEffect(() => {
    if (!isPlaying) return undefined;
    const sample = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      const player = playerRef.current;
      if (player && typeof player.getCurrentTime === "function") setCurrentTime(player.getCurrentTime());
    };
    const interval = setInterval(sample, 500);
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", sample);
    return () => {
      clearInterval(interval);
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", sample);
    };
  }, [isPlaying]);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(""), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  // --- lock screen / media keys --------------------------------------------

  // Register handlers once so track transitions never tear them down to null.
  useEffect(() => {
    const session = typeof navigator !== "undefined" ? navigator.mediaSession : null;
    if (!session || typeof session.setActionHandler !== "function") return undefined;
    const handlers = {
      play: () => { if (!latest.current.isPlaying) actions.toggle(); },
      pause: () => { if (latest.current.isPlaying) actions.toggle(); },
      nexttrack: () => actions.next(latest.current.currentTrack?.videoId),
      previoustrack: actions.prev,
      seekforward: () => actions.seekBy(SEEK_STEP * 2),
      seekbackward: () => actions.seekBy(-SEEK_STEP * 2),
      seekto: (details) => {
        if (typeof details?.seekTime === "number") actions.seek(details.seekTime);
      },
    };
    Object.entries(handlers).forEach(([action, handler]) => {
      try {
        session.setActionHandler(action, handler);
      } catch {
        // Not every browser supports every action.
      }
    });
    return () => Object.keys(handlers).forEach((action) => {
      try {
        session.setActionHandler(action, null);
      } catch {
        // ignore
      }
    });
  }, [actions]);

  useEffect(() => {
    const session = typeof navigator !== "undefined" ? navigator.mediaSession : null;
    if (!session || typeof window === "undefined" || typeof window.MediaMetadata === "undefined") return;
    session.metadata = currentTrack
      ? new window.MediaMetadata({
          title: currentTrack.title,
          artist: currentTrack.artist,
          album: currentTrack.album || "Resoniq",
          artwork: currentTrack.thumbnail ? [{ src: currentTrack.thumbnail, sizes: "544x544" }] : [],
        })
      : null;
  }, [currentTrack]);

  useEffect(() => {
    if (!currentTrack || duration <= 0) return;
    updateMediaSessionPosition(playerRef.current?.getCurrentTime?.() ?? latest.current.currentTime, duration);
  }, [currentTrack?.videoId, duration]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const session = typeof navigator !== "undefined" ? navigator.mediaSession : null;
    if (session) session.playbackState = currentTrack ? (isPlaying ? "playing" : "paused") : "none";
  }, [isPlaying, currentTrack]);

  // --- YouTube iframe events -------------------------------------------------
  // Bound via handlersRef because the iframe is created once and never remounted.

  handlersRef.current.onReady = (event) => {
    const target = event.target;
    playerRef.current = target;
    const { isMuted: muted, volume: vol, inRoom: roomNow, currentTrack: track, isPlaying: playing } = latest.current;
    target.setVolume?.(muted ? 0 : vol);
    if (muted) target.mute?.();
    else target.unMute?.();
    if (!track?.videoId) {
      setDuration(0);
      setIsPlaying(false);
      setIsLoading(false);
      if (typeof target.stopVideo === "function") target.stopVideo();
      else target.pauseVideo?.();
      return;
    }
    const dur = target.getDuration?.() || 0;
    setDuration(dur);
    controllerRef.current?.setTitle(`YouTube player: ${track.title}`);
    if (roomNow && syncRef.current?.track?.videoId === track.videoId) {
      actions.applySync();
      if (syncRef.current.isPlaying && !localPauseRef.current) {
        scheduleAutoplayCheck(target, track.videoId);
      }
    } else if (playing) {
      scheduleAutoplayCheck(target, track.videoId);
    }
  };

  handlersRef.current.onLoadError = () => {
    controllerRef.current = null;
    playerRef.current = null;
    clearAutoplayCheck();
    clearTimeout(errorSkipTimerRef.current);
    errorSkipTimerRef.current = null;
    setIsPlaying(false);
    setIsLoading(false);
    setNotice("Couldn’t load the YouTube player. Check your connection and try again.");
  };

  handlersRef.current.onError = () => {
    // 2/5/100/101/150: bad id, player error, removed, or the owner blocks embedding.
    const { currentTrack: track, canControl: can, inRoom: roomNow, roomCode: codeNow, authenticated: authed } = latest.current;
    clearAutoplayCheck();
    clearTimeout(errorSkipTimerRef.current);
    errorSkipTimerRef.current = null;
    setIsPlaying(false);
    setIsLoading(false);
    if (!can || (roomNow && !authed) || errorSkips.current >= MAX_ERROR_SKIPS) {
      setNotice(`“${track?.title}” can’t be played here.`);
      return;
    }
    errorSkips.current += 1;
    setNotice(`“${track?.title}” can’t be played here. Skipping…`);
    errorSkipTimerRef.current = setTimeout(() => {
      errorSkipTimerRef.current = null;
      if (
        latest.current.inRoom === roomNow &&
        latest.current.roomCode === codeNow &&
        latest.current.canControl &&
        (!latest.current.inRoom || latest.current.authenticated) &&
        latest.current.currentTrack?.videoId === track?.videoId
      ) {
        actions.next(track?.videoId);
      }
    }, SKIP_AFTER_ERROR_MS);
  };

  handlersRef.current.onStateChange = (event) => {
    const state = event?.data;
    if (!latest.current.currentTrack?.videoId) {
      if (state === YT_STATES.PLAYING || state === YT_STATES.BUFFERING) {
        if (typeof event.target?.stopVideo === "function") event.target.stopVideo();
        else event.target?.pauseVideo?.();
      }
      setIsPlaying(false);
      setIsLoading(false);
      return;
    }
    if (state === YT_STATES.PLAYING) {
      clearAutoplayCheck();
      clearTimeout(errorSkipTimerRef.current);
      errorSkipTimerRef.current = null;
      setIsPlaying(true);
      setIsLoading(false);
      // Playback started: clear "press play"/error notices, but let the autoplay note show for its few seconds.
      setNotice((n) => (n.startsWith(AUTOPLAY_NOTICE) ? n : ""));
      errorSkips.current = 0;
      const dur = event.target?.getDuration?.() || 0;
      setDuration(dur);
      updateMediaSessionPosition(event.target?.getCurrentTime?.() ?? 0, dur);
    } else if (state === YT_STATES.BUFFERING) {
      setIsLoading(true);
    } else if (state === YT_STATES.PAUSED) {
      setIsPlaying(false);
      setIsLoading(false);
      updateMediaSessionPosition(event.target?.getCurrentTime?.() ?? latest.current.currentTime, event.target?.getDuration?.() || latest.current.duration);
    } else if (state === YT_STATES.ENDED) {
      clearAutoplayCheck();
      const { isRepeat: repeat, canControl: can, inRoom: roomNow, authenticated: authed, currentTrack: track, sendMessage: send } = latest.current;
      const canActInRoom = can && (!roomNow || authed);
      setCurrentTime(0);
      if (repeat && canActInRoom) {
        event.target?.seekTo?.(0, true);
        event.target?.playVideo?.();
        setIsPlaying(true);
        if (roomNow) send({ type: "play_song", track, currentTime: 0, isPlaying: true });
      } else if (canActInRoom) {
        // Keep playbackState as "playing" during seamless advance (autoplay sets false only if nothing is left).
        // In an Open party every guest reaches here; the server keeps only the first advance.
        actions.next(track?.videoId);
      } else {
        setIsPlaying(false);
      }
    }
  };

  const value = useMemo(
    () => ({
      ...actions,
      currentTrack,
      isPlaying,
      isLoading,
      notice,
      volume,
      isMuted,
      isShuffle,
      isRepeat,
      nowPlayingOpen,
      queue,
      votes,
      memberCount,
      members,
      inRoom,
      roomCode,
      canControl,
      authenticated,
      connected,
    }),
    [actions, currentTrack, isPlaying, isLoading, notice, volume, isMuted, isShuffle, isRepeat, nowPlayingOpen, queue, votes, memberCount, members, inRoom, roomCode, canControl, authenticated, connected]
  );
  const time = useMemo(() => ({ currentTime, duration }), [currentTime, duration]);

  return (
    <PlayerContext.Provider value={value}>
      <PlayerTimeContext.Provider value={time}>
        {children}
        <p className="sr-only" role="status" aria-live="polite">
          {currentTrack ? `Now playing: ${currentTrack.title} by ${currentTrack.artist}` : ""}
        </p>
        <PlayerBar />
        <div
          ref={mountContainerRef}
          className="fixed bottom-0 left-0 w-[200px] h-[200px] pointer-events-none overflow-hidden opacity-[0.01] -z-10"
          aria-hidden="true"
        />
      </PlayerTimeContext.Provider>
    </PlayerContext.Provider>
  );
}
