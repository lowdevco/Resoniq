import { useCallback, useEffect, useRef, useState } from "react";
import { WS_BASE_URL } from "../../config";
import { backoffDelay } from "../../lib/sync";
import { getSessionKey } from "../../api";
import { getDisplayName, saveDisplayName } from "../../lib/identity";

export const ROOM_NOT_FOUND = 4404;
const HEARTBEAT_MS = 25000;
const REACTION_LIFETIME_MS = 3000;

export function roomSocketUrl(roomCode) {
  const baseWsUrl = WS_BASE_URL.replace(/^http/, "ws");
  const url = `${baseWsUrl}/ws/room/${roomCode}/`;
  const [scheme, rest] = url.split("://");
  return rest === undefined ? url : `${scheme}://${rest.replace(/\/+/g, "/")}`;
}

function useRoom(roomCode) {
  const ws = useRef(null);
  const [sync, setSync] = useState(null);
  const [mode, setMode] = useState(null);
  const [connected, setConnected] = useState(false);
  const [roomClosed, setRoomClosed] = useState(false);
  const [you, setYou] = useState(null);
  const [members, setMembers] = useState([]);
  const [hostId, setHostId] = useState(null);
  const [queue, setQueue] = useState([]);
  const [votes, setVotes] = useState(0);
  const [messages, setMessages] = useState([]);
  const [reactions, setReactions] = useState([]);
  const [name, setNameState] = useState(getDisplayName);

  useEffect(() => {
    setSync(null);
    setMode(null);
    setRoomClosed(false);
    setConnected(false);
    setYou(null);
    setMembers([]);
    setHostId(null);
    setQueue([]);
    setVotes(0);
    setMessages([]);
    setReactions([]);
    if (!roomCode) return;

    let attempt = 0;
    let stopped = false;
    let reconnectTimer = null;
    let heartbeat = null;
    const reactionTimers = new Set();

    const connect = () => {
      const socket = new WebSocket(roomSocketUrl(roomCode));
      ws.current = socket;

      socket.onopen = () => {
        attempt = 0;
        socket.send(JSON.stringify({ type: "hello", session: getSessionKey(), name: getDisplayName() }));
        setConnected(true);
        heartbeat = setInterval(() => {
          if (socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({ type: "ping" }));
          }
        }, HEARTBEAT_MS);
      };

      socket.onmessage = (e) => {
        let data;
        try {
          data = JSON.parse(e.data);
        } catch {
          return;
        }

        switch (data.type) {
          case "sync_song":
            setSync({
              track: data.track,
              currentTime: data.currentTime,
              isPlaying: data.isPlaying,
              receivedAt: Date.now(),
            });
            break;
          case "welcome":
            setYou(data.you);
            break;
          case "members":
            setMembers(data.members);
            setHostId(data.hostId);
            break;
          case "queue_state":
            setQueue(data.queue);
            setVotes(data.votes);
            break;
          case "chat_history":
            setMessages(data.messages);
            break;
          case "chat":
            setMessages((list) => [...list, data.message].slice(-50));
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
            break;
          case "room_closed":
            stopped = true;
            setRoomClosed(true);
            break;
          default:
        }
      };

      socket.onclose = (e) => {
        clearInterval(heartbeat);
        setConnected(false);
        if (stopped) return;
        if (e.code === ROOM_NOT_FOUND) {
          setRoomClosed(true);
          return;
        }
        reconnectTimer = setTimeout(connect, backoffDelay(attempt));
        attempt += 1;
      };
    };

    connect();

    return () => {
      stopped = true;
      clearTimeout(reconnectTimer);
      clearInterval(heartbeat);
      reactionTimers.forEach(clearTimeout);
      ws.current?.close();
      ws.current = null;
    };
  }, [roomCode]);

  const sendMessage = useCallback((data) => {
    if (ws.current && ws.current.readyState === WebSocket.OPEN) {
      ws.current.send(JSON.stringify(data));
    }
  }, []);

  const setName = useCallback(
    (value) => {
      const saved = saveDisplayName(value);
      setNameState(saved);
      sendMessage({ type: "set_name", name: saved });
    },
    [sendMessage]
  );

  return {
    userCount: Math.max(members.length, 1),
    sync,
    mode,
    connected,
    roomClosed,
    sendMessage,
    you,
    members,
    hostId,
    queue,
    votes,
    messages,
    reactions,
    name,
    setName,
  };
}

export default useRoom;
