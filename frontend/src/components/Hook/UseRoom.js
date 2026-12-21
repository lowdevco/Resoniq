import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { WS_BASE_URL } from "../../config";
import { backoffDelay } from "../../lib/sync";
import { getSessionKey } from "../../api";
import { getDisplayName, saveDisplayName } from "../../lib/identity";

export const ROOM_NOT_FOUND = 4404;
const HEARTBEAT_MS = 25000;
const PONG_TIMEOUT_MS = 10000;
const REACTION_LIFETIME_MS = 3000;

export const RoomStatusContext = createContext({
  connected: true,
  authenticated: true,
  authMemberCount: null,
});

export function useRoomStatus() {
  return useContext(RoomStatusContext);
}

export function roomSocketUrl(roomCode) {
  const baseWsUrl = WS_BASE_URL.replace(/^http/, "ws");
  const url = `${baseWsUrl}/ws/room/${encodeURIComponent(String(roomCode).toUpperCase())}/`;
  const [scheme, rest] = url.split("://");
  return rest === undefined ? url : `${scheme}://${rest.replace(/\/+/g, "/")}`;
}

function isHidden() {
  return typeof document !== "undefined" && Boolean(document.hidden);
}

function useRoom(roomCode) {
  const ws = useRef(null);
  const [sync, setSync] = useState(null);
  const [mode, setMode] = useState(null);
  const [connected, setConnected] = useState(false);
  const [roomClosed, setRoomClosed] = useState(false);
  const [you, setYou] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  const [authenticated, setAuthenticated] = useState(true);
  const [chatLoaded, setChatLoaded] = useState(false);
  const [members, setMembers] = useState([]);
  const [hostId, setHostId] = useState(null);
  const [queue, setQueue] = useState([]);
  const [votes, setVotes] = useState(0);
  const [messages, setMessages] = useState([]);
  const [reactions, setReactions] = useState([]);
  const [lastError, setLastError] = useState(null);
  const [name, setNameState] = useState(getDisplayName);

  useEffect(() => {
    setSync(null);
    setMode(null);
    setRoomClosed(false);
    setConnected(false);
    setYou(null);
    setAuthReady(false);
    setAuthenticated(true);
    setChatLoaded(false);
    setMembers([]);
    setHostId(null);
    setQueue([]);
    setVotes(0);
    setMessages([]);
    setReactions([]);
    setLastError(null);
    if (!roomCode) return undefined;

    let attempt = 0;
    let stopped = false;
    let reconnectTimer = null;
    let heartbeat = null;
    let pongTimer = null;
    let activeSocket = null;
    let prevHostId = null;
    const reactionTimers = new Set();

    const clearHeartbeat = () => {
      clearInterval(heartbeat);
      heartbeat = null;
      clearTimeout(pongTimer);
      pongTimer = null;
    };

    const sendPing = (socket) => {
      if (socket.readyState !== WebSocket.OPEN) return;
      clearTimeout(pongTimer);
      socket.send(JSON.stringify({ type: "ping" }));
      if (!isHidden()) {
        pongTimer = setTimeout(() => {
          if (stopped || activeSocket !== socket || isHidden()) return;
          socket.close();
        }, PONG_TIMEOUT_MS);
      }
    };

    const scheduleReconnect = () => {
      if (stopped || reconnectTimer) return;
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      const delay = backoffDelay(attempt);
      attempt += 1;
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        connect();
      }, delay);
    };

    const connect = () => {
      if (stopped) return;
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
      clearHeartbeat();

      let welcomes = 0;
      const hasSession = Boolean(getSessionKey());
      const socket = new WebSocket(roomSocketUrl(roomCode));
      activeSocket = socket;
      ws.current = socket;

      socket.onopen = () => {
        if (stopped || activeSocket !== socket) {
          socket.close();
          return;
        }
        attempt = 0;
        welcomes = 0;
        setAuthReady(!hasSession);
        socket.send(JSON.stringify({ type: "hello", session: getSessionKey(), name: getDisplayName() }));
        setConnected(true);
        heartbeat = setInterval(() => {
          if (stopped || activeSocket !== socket) return;
          sendPing(socket);
        }, HEARTBEAT_MS);
      };

      socket.onmessage = (e) => {
        if (stopped || activeSocket !== socket) return;
        let data;
        try {
          data = JSON.parse(e.data);
        } catch {
          return;
        }

        switch (data.type) {
          case "pong":
            clearTimeout(pongTimer);
            pongTimer = null;
            break;
          case "sync_song":
            setSync({
              track: data.track,
              currentTime: data.currentTime,
              isPlaying: data.isPlaying,
              receivedAt: Date.now(),
            });
            break;
          case "welcome": {
            welcomes += 1;
            setYou(data.you);
            const done = !hasSession || welcomes >= 2;
            if (done) {
              setAuthReady(true);
              if (typeof data.authenticated === "boolean") {
                setAuthenticated(data.authenticated);
              }
            }
            break;
          }
          case "members": {
            const nextHostId = data.hostId ?? null;
            if (prevHostId && nextHostId && prevHostId !== nextHostId) {
              setLastError(null);
            }
            prevHostId = nextHostId;
            setMembers(Array.isArray(data.members) ? data.members : []);
            setHostId(nextHostId);
            break;
          }
          case "queue_state":
            setQueue(Array.isArray(data.queue) ? data.queue : []);
            setVotes(typeof data.votes === "number" ? data.votes : 0);
            break;
          case "chat_history":
            setMessages(Array.isArray(data.messages) ? data.messages : []);
            setChatLoaded(true);
            break;
          case "chat":
            if (data.message) setMessages((list) => [...list, data.message].slice(-50));
            break;
          case "reaction": {
            const reaction = { ...data, key: `${Date.now()}-${Math.random()}`, x: Math.random() * 70 };
            setReactions((list) => [...list, reaction].slice(-30));
            const timer = setTimeout(() => {
              reactionTimers.delete(timer);
              setReactions((list) => list.filter((r) => r.key !== reaction.key));
            }, REACTION_LIFETIME_MS);
            reactionTimers.add(timer);
            break;
          }
          case "room_updated":
            setMode(data.mode);
            setLastError(null);
            break;
          case "room_closed":
            stopped = true;
            clearHeartbeat();
            clearTimeout(reconnectTimer);
            reconnectTimer = null;
            setRoomClosed(true);
            break;
          case "error":
            setLastError({ code: data.code || "error", message: data.message || "Action failed.", key: Date.now() });
            break;
          default:
        }
      };

      socket.onclose = (e) => {
        if (activeSocket === socket) clearHeartbeat();
        if (stopped || activeSocket !== socket) return;
        setConnected(false);
        setAuthReady(false);
        if (e.code === ROOM_NOT_FOUND) {
          stopped = true;
          setRoomClosed(true);
          return;
        }
        scheduleReconnect();
      };
    };

    const wakeSocket = () => {
      if (stopped) return;
      if (activeSocket && activeSocket.readyState === WebSocket.OPEN) {
        sendPing(activeSocket);
        return;
      }
      if (activeSocket && activeSocket.readyState === WebSocket.CONNECTING) return;
      attempt = 0;
      connect();
    };

    const onVisibility = () => {
      if (!isHidden()) wakeSocket();
    };
    const onOnline = () => wakeSocket();
    const onOffline = () => {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    };

    if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisibility);
    if (typeof window !== "undefined") {
      window.addEventListener("online", onOnline);
      window.addEventListener("offline", onOffline);
    }

    connect();

    return () => {
      stopped = true;
      clearTimeout(reconnectTimer);
      clearHeartbeat();
      reactionTimers.forEach(clearTimeout);
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisibility);
      if (typeof window !== "undefined") {
        window.removeEventListener("online", onOnline);
        window.removeEventListener("offline", onOffline);
      }
      activeSocket?.close();
      activeSocket = null;
      ws.current = null;
    };
  }, [roomCode]);

  const sendMessage = useCallback((data) => {
    if (ws.current && ws.current.readyState === WebSocket.OPEN) {
      ws.current.send(JSON.stringify(data));
      return true;
    }
    return false;
  }, []);

  const setName = useCallback(
    (value) => {
      const saved = saveDisplayName(value);
      setNameState(saved);
      sendMessage({ type: "set_name", name: saved });
    },
    [sendMessage]
  );

  const clearError = useCallback(() => setLastError(null), []);

  return {
    userCount: Math.max(members.length, 1),
    sync,
    mode,
    connected,
    roomClosed,
    sendMessage,
    you,
    authReady,
    authenticated,
    chatLoaded,
    members,
    hostId,
    queue,
    votes,
    messages,
    reactions,
    lastError,
    clearError,
    name,
    setName,
  };
}

export default useRoom;
