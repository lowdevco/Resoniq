import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import YouTube from "react-youtube";
import PlayerBar from "./PlayerBar";
import { expectedPosition, needsSeek } from "../../lib/sync";
import { canControl as canControlRoom } from "../../lib/roomModes";
import { addRecent, getLibrary } from "../../lib/library";
import { loadRadio } from "../Hook/useRecommendations";

const PLAYER_OPTS = {
  height: "100%",
  width: "100%",
  playerVars: { autoplay: 1, controls: 0, disablekb: 1, fs: 0, modestbranding: 1, rel: 0, showinfo: 0 },
};
const YT_PLAYING = 1;
const YT_PAUSED = 2;
const YT_ENDED = 0;
const YT_BUFFERING = 3;
const AUTOPLAY_CHECK_MS = 6000;
const SKIP_AFTER_ERROR_MS = 2000;
const MAX_ERROR_SKIPS = 3;
const NOTICE_MS = 5000;
const AUTOPLAY_SKIP_RECENT = 30;
const AUTOPLAY_NOTICE = "Autoplay:";
const RESTART_THRESHOLD = 3;
const SEEK_STEP = 5;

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
  const { inRoom, isHost, mode, sync, sendMessage, queue: roomQueue, votes, memberCount } = room;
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
  const syncRef = useRef(sync);
  const localPauseRef = useRef(false);
  syncRef.current = sync;

  // Every action reads the newest state through this ref, so the actions themselves never change.
  const latest = useRef({});
  latest.current = {
    inRoom, canControl, sendMessage, currentTrack, isPlaying, currentTime, volume, isMuted,
    isShuffle, isRepeat, context, queue,
  };

  const actions = useMemo(() => {
    const s = () => latest.current;
    const broadcast = (type, track, time, playing, replaces) => {
      if (s().inRoom) s().sendMessage({ type, track, currentTime: time, isPlaying: playing, replaces });
    };

    const applySync = () => {
      const target = syncRef.current;
      const player = playerRef.current;
      if (!target?.track || !player || localPauseRef.current) return;
      const position = expectedPosition(target);
      if (needsSeek(player.getCurrentTime(), position)) {
        player.seekTo(position, true);
        setCurrentTime(position);
      }
      if (target.isPlaying) player.playVideo();
      else player.pauseVideo();
      setIsPlaying(target.isPlaying);
    };

    const start = (track, replaces) => {
      setCurrentTrack(track);
      setCurrentTime(0);
      setIsPlaying(true);
      setIsLoading(true);
      broadcast("play_song", track, 0, true, replaces);
    };

    const toggle = () => {
      const player = playerRef.current;
      if (!player) return;
      const { canControl: can, isPlaying: playing, currentTrack: track } = s();
      const position = player.getCurrentTime();
      if (!can) {
        // Listeners can pause for themselves; resuming jumps back to the room.
        localPauseRef.current = playing;
        if (playing) player.pauseVideo();
        else player.playVideo();
        setIsPlaying(!playing);
        if (!playing) applySync();
        return;
      }
      if (playing) player.pauseVideo();
      else player.playVideo();
      setIsPlaying(!playing);
      setNotice("");
      broadcast(playing ? "pause_song" : "play_song", track, position, !playing);
    };

    const play = (track, list) => {
      if (!s().canControl || !track) return;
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
      loadRadio(seed.videoId).then((radio) => {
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
      if (q.length > 0) {
        if (room) {
          s().sendMessage({ type: "next_song", replaces }); // the server pops the shared queue
        } else {
          setLocalQueue((items) => items.slice(1));
          start(q[0].track);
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
      player.seekTo(time, true);
      setCurrentTime(time);
      broadcast("seek_song", s().currentTrack, time, s().isPlaying);
    };

    const prev = () => {
      if (!s().canControl) return;
      if (playerRef.current?.getCurrentTime() > RESTART_THRESHOLD) {
        seek(0);
        return;
      }
      const track = neighbour(-1);
      if (track) start(track);
    };

    const addToQueue = (tracks, playNext = false) => {
      const list = (Array.isArray(tracks) ? tracks : [tracks]).filter(Boolean);
      if (!s().canControl || list.length === 0) return;
      if (s().inRoom) {
        s().sendMessage({ type: "queue_add", tracks: list, next: playNext });
        return;
      }
      const items = list.map(queueItem);
      setLocalQueue((q) => (playNext ? [...items, ...q] : [...q, ...items]));
    };

    const playAll = (tracks, startIndex = 0) => {
      if (!s().canControl || tracks.length === 0) return;
      const first = tracks[startIndex];
      setContext(tracks);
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
        if (player) seek(Math.max(0, player.getCurrentTime() + delta));
      },
      addToQueue,
      removeFromQueue: (id) => {
        if (!s().canControl) return;
        if (s().inRoom) s().sendMessage({ type: "queue_remove", id });
        else setLocalQueue((q) => q.filter((item) => item.id !== id));
      },
      moveInQueue: (id, to) => {
        if (!s().canControl) return;
        if (s().inRoom) {
          s().sendMessage({ type: "queue_move", id, to });
          return;
        }
        setLocalQueue((q) => {
          const items = [...q];
          const from = items.findIndex((item) => item.id === id);
          if (from === -1) return q;
          const [item] = items.splice(from, 1);
          items.splice(Math.max(0, Math.min(to, items.length)), 0, item);
          return items;
        });
      },
      voteSkip: () => s().sendMessage({ type: "vote_skip" }),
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

  useEffect(() => {
    if (canControl) localPauseRef.current = false;
  }, [canControl]);

  useEffect(() => {
    // Listening-party guests land on the big now-playing view whenever the song changes.
    if (!canControl && currentTrack) setNowPlayingOpen(true);
  }, [canControl, currentTrack?.videoId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    playerRef.current = null;
    if (currentTrack) addRecent(currentTrack);
  }, [currentTrack?.videoId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!inRoom) setLocalQueue([]);
  }, [inRoom]);

  useEffect(() => {
    if (!inRoom || !sync?.track) return;
    if (sync.track.videoId !== currentTrack?.videoId) {
      localPauseRef.current = false;
      setCurrentTrack(sync.track);
      setCurrentTime(sync.currentTime);
      setIsPlaying(sync.isPlaying);
      return;
    }
    actions.applySync();
  }, [sync, inRoom, actions]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!isPlaying) return undefined;
    const interval = setInterval(() => {
      const player = playerRef.current;
      if (player && typeof player.getCurrentTime === "function") setCurrentTime(player.getCurrentTime());
    }, 500);
    return () => clearInterval(interval);
  }, [isPlaying]);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(""), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  // --- lock screen / media keys --------------------------------------------

  useEffect(() => {
    const session = typeof navigator !== "undefined" ? navigator.mediaSession : null;
    if (!session || typeof window.MediaMetadata === "undefined") return undefined;
    session.metadata = currentTrack
      ? new window.MediaMetadata({
          title: currentTrack.title,
          artist: currentTrack.artist,
          album: currentTrack.album || "Resoniq",
          artwork: currentTrack.thumbnail ? [{ src: currentTrack.thumbnail, sizes: "544x544" }] : [],
        })
      : null;
    const handlers = {
      play: () => !latest.current.isPlaying && actions.toggle(),
      pause: () => latest.current.isPlaying && actions.toggle(),
      nexttrack: () => actions.next(latest.current.currentTrack?.videoId),
      previoustrack: actions.prev,
      seekforward: () => actions.seekBy(SEEK_STEP * 2),
      seekbackward: () => actions.seekBy(-SEEK_STEP * 2),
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
  }, [currentTrack, actions]);

  useEffect(() => {
    if (navigator.mediaSession) navigator.mediaSession.playbackState = currentTrack ? (isPlaying ? "playing" : "paused") : "none";
  }, [isPlaying, currentTrack]);

  // --- YouTube iframe events -------------------------------------------------

  const onReady = (event) => {
    const target = event.target;
    playerRef.current = target;
    setDuration(target.getDuration());
    target.setVolume(isMuted ? 0 : volume);
    if (inRoom && syncRef.current?.track?.videoId === currentTrack?.videoId) actions.applySync();
    // Browsers may block autoplay with sound until the page has been interacted with.
    const videoId = currentTrack?.videoId;
    setTimeout(() => {
      if (playerRef.current !== target || latest.current.currentTrack?.videoId !== videoId) return;
      const state = target.getPlayerState?.();
      if (latest.current.isPlaying && state !== YT_PLAYING && state !== YT_BUFFERING) {
        setIsPlaying(false);
        setIsLoading(false);
        setNotice("Your browser paused autoplay. Press play to start.");
      }
    }, AUTOPLAY_CHECK_MS);
  };

  const onError = () => {
    // 2/5/100/101/150: bad id, player error, removed, or the owner blocks embedding.
    const track = currentTrack;
    setIsPlaying(false);
    setIsLoading(false);
    if (!canControl || errorSkips.current >= MAX_ERROR_SKIPS) {
      setNotice(`“${track?.title}” can’t be played here.`);
      return;
    }
    errorSkips.current += 1;
    setNotice(`“${track?.title}” can’t be played here. Skipping…`);
    setTimeout(() => {
      if (latest.current.currentTrack?.videoId === track?.videoId) actions.next(track?.videoId);
    }, SKIP_AFTER_ERROR_MS);
  };

  const onStateChange = (event) => {
    if (event.data === YT_PLAYING) {
      setIsPlaying(true);
      setIsLoading(false);
      // Playback started: clear "press play"/error notices, but let the autoplay note show for its few seconds.
      setNotice((n) => (n.startsWith(AUTOPLAY_NOTICE) ? n : ""));
      errorSkips.current = 0;
      setDuration(event.target.getDuration());
    } else if (event.data === YT_BUFFERING) {
      setIsLoading(true);
    } else if (event.data === YT_PAUSED) {
      setIsPlaying(false);
      setIsLoading(false);
    } else if (event.data === YT_ENDED) {
      setIsPlaying(false);
      setCurrentTime(0);
      if (isRepeat && canControl) {
        event.target.seekTo(0, true);
        event.target.playVideo();
        setIsPlaying(true);
        if (inRoom) sendMessage({ type: "play_song", track: currentTrack, currentTime: 0, isPlaying: true });
      } else if (canControl) {
        // In an Open party every guest reaches here; the server keeps only the first advance.
        actions.next(currentTrack?.videoId);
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
      inRoom,
      canControl,
    }),
    [actions, currentTrack, isPlaying, isLoading, notice, volume, isMuted, isShuffle, isRepeat, nowPlayingOpen, queue, votes, memberCount, inRoom, canControl]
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
        <div className="absolute left-[-9999px] opacity-0 pointer-events-none w-[1px] h-[1px] overflow-hidden" aria-hidden>
          {currentTrack && (
            <YouTube
              key={currentTrack.videoId}
              videoId={currentTrack.videoId}
              opts={PLAYER_OPTS}
              onReady={onReady}
              onStateChange={onStateChange}
              onError={onError}
              title={`YouTube player: ${currentTrack.title}`}
            />
          )}
        </div>
      </PlayerTimeContext.Provider>
    </PlayerContext.Provider>
  );
}
