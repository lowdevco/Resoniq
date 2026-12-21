import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { useParams, useNavigate, Link, NavLink, Outlet, useLocation } from "react-router-dom";
import {
  FaBars,
  FaTimes,
  FaSignOutAlt,
  FaCrown,
  FaHeadphones,
  FaCog,
  FaSearch,
  FaUserFriends,
  FaComments,
  FaListUl,
  FaHome,
  FaBook,
  FaKeyboard,
  FaLink,
} from "react-icons/fa";
import RoomSettings from "./RoomSettings";
import RoomLobby from "./RoomLobby";
import ErrorBoundary from "./ErrorBoundary";
import useRoom, { RoomStatusContext } from "./Hook/UseRoom";
import useServerWake, { ServerContext } from "./Hook/useServerWake";
import SearchBox from "./SearchBox";
import RoomPanel from "./room/RoomPanel";
import QueueList from "./room/QueueList";
import ReactionLayer from "./room/ReactionLayer";
import LeaveRoomConfirm from "./room/LeaveRoomConfirm";
import ProfileMenu from "./ProfileMenu";
import NowPlaying from "./player/NowPlaying";
import { PlayerProvider, usePlayer } from "./player/PlayerContext";
import { ShortcutsDialog, useKeyboardShortcuts } from "./KeyboardShortcuts";
import { apiFetch } from "../api";
import { LISTENING, ROOM_MODES } from "../lib/roomModes";

const NAV = [
  { to: "", label: "Home", icon: FaHome, end: true },
  { to: "/library", label: "Your library", icon: FaBook },
];

const ROOM_RETRY_MS = 3000;

function MainNav({ base, collapsed, onNavigate }) {
  return (
    <nav aria-label="Main">
      <ul className={`flex flex-col gap-1 ${collapsed ? "items-center" : ""}`}>
        {NAV.map(({ to, label, icon: Icon, end }) => (
          <li key={label}>
            <NavLink
              to={`${base}${to}` || "/"}
              end={end}
              onClick={onNavigate}
              aria-label={collapsed ? label : undefined}
              title={collapsed ? label : undefined}
              className={({ isActive }) =>
                `flex items-center gap-3.5 rounded-lg font-bold text-sm transition ${collapsed ? "p-2.5" : "px-3 py-2.5"} ${
                  isActive ? "text-white bg-white/[0.06]" : "text-[#b3b3b3] hover:text-white"
                }`
              }
            >
              <Icon className="text-lg shrink-0" aria-hidden />
              {!collapsed && label}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function Credit() {
  return (
    <a
      href="https://lowdevco.vercel.app/"
      target="_blank"
      rel="noopener noreferrer"
      className="mt-auto pt-6 pb-1 px-1 self-center text-[11px] font-medium text-white/45 hover:text-white/80 transition-colors w-fit"
    >
      Developed by lowdevco<span className="sr-only"> (opens portfolio in a new tab)</span>
    </a>
  );
}

function SoloQueue() {
  const player = usePlayer();
  if (player.inRoom || player.queue.length === 0) return null;
  return (
    <section aria-labelledby="solo-queue-heading" className="bg-black/30 border border-white/[0.04] rounded-xl p-3">
      <h2 id="solo-queue-heading" className="text-xs font-bold uppercase tracking-wider text-brand-text px-1.5 mb-2">
        Up next
      </h2>
      <QueueList />
    </section>
  );
}

function AppLayout() {
  const { roomCode: rawRoomCode } = useParams();
  const roomCode = rawRoomCode ? rawRoomCode.toUpperCase() : undefined;
  const navigate = useNavigate();
  const location = useLocation();
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  const locationStateRef = useRef(location.state);
  locationStateRef.current = location.state;
  const server = useServerWake();

  const [showSettings, setShowSettings] = useState(false);
  const [hostFromApi, setIsHost] = useState(() => !roomCode || Boolean(location.state?.createdHost));
  const [fetchedMode, setFetchedMode] = useState(LISTENING);
  // Connect the socket only once get-room has confirmed the room and set up our session.
  const [joinedCode, setJoinedCode] = useState(null);
  const [roomLoadError, setRoomLoadError] = useState("");
  const [roomRetry, setRoomRetry] = useState(0);

  const room = useRoom(joinedCode);
  const { userCount, sync, mode: liveMode, connected, roomClosed, sendMessage } = room;
  const roomLoading = Boolean(roomCode && joinedCode !== roomCode);
  // Wait for hello auth before letting an initial anon welcome strip host status on cookie-blocked browsers.
  const isHost = roomLoading
    ? Boolean(location.state?.createdHost)
    : roomCode && room.you && room.hostId && (room.authReady || !hostFromApi)
    ? room.you === room.hostId
    : hostFromApi;
  const roomMode = roomLoading && location.state?.mode ? location.state.mode : liveMode ?? fetchedMode;

  useEffect(() => {
    if (roomClosed) {
      navigateRef.current("/", { replace: true, state: { notice: "This room has been closed." } });
    }
  }, [roomClosed]);

  useEffect(() => {
    if (!isHost && showSettings) setShowSettings(false);
  }, [isHost, showSettings]);

  useEffect(() => {
    if (!roomCode) {
      setJoinedCode(null);
      setIsHost(true);
      setFetchedMode(LISTENING);
      setShowSettings(false);
      setRoomLoadError("");
      return undefined;
    }

    const createdHost = Boolean(locationStateRef.current?.createdHost);
    const initialMode = locationStateRef.current?.mode || LISTENING;
    const controller = new AbortController();
    let retryTimer = null;
    setJoinedCode(null);
    setIsHost(createdHost);
    setFetchedMode(initialMode);
    setShowSettings(false);
    setRoomLoadError("");

    apiFetch(`/api/get-room?code=${encodeURIComponent(roomCode)}`, { signal: controller.signal })
      .then(async (response) => {
        if (controller.signal.aborted) return;
        if (response.status === 404 || response.status === 400) {
          navigateRef.current("/", { replace: true, state: { notice: `Room ${roomCode} wasn't found or has closed.` } });
          return;
        }
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
        const data = await response.json().catch(() => null);
        if (controller.signal.aborted) return;
        if (!data || typeof data !== "object" || !data.code) {
          throw new Error("Invalid room response");
        }
        setFetchedMode(data.mode);
        setIsHost(Boolean(data.is_host));
        setJoinedCode(data.code);
        setRoomLoadError("");
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setRoomLoadError("Connecting to room…");
        retryTimer = setTimeout(() => setRoomRetry((n) => n + 1), ROOM_RETRY_MS);
      });

    return () => {
      controller.abort();
      clearTimeout(retryTimer);
    };
  }, [roomCode, roomRetry]);

  // Retry immediately once the wake screen confirms Render is back up.
  const prevServerStatus = useRef(server.status);
  useEffect(() => {
    if (roomCode && !joinedCode && prevServerStatus.current !== "ready" && server.status === "ready") {
      setRoomRetry((n) => n + 1);
    }
    prevServerStatus.current = server.status;
  }, [server.status, roomCode, joinedCode]);

  const hasAuthFlags = room.members.some((m) => typeof m.authenticated === "boolean");
  const authMemberCount =
    roomCode && hasAuthFlags ? Math.max(room.members.filter((m) => m.authenticated).length, 1) : null;
  const roomStatus = useMemo(
    () => ({
      connected: !roomCode || connected,
      authenticated: !roomCode || room.authenticated,
      authMemberCount,
    }),
    [roomCode, connected, room.authenticated, authMemberCount]
  );

  return (
    <RoomStatusContext.Provider value={roomStatus}>
      <PlayerProvider
        room={{
          inRoom: !!roomCode,
          roomCode: roomCode ?? null,
          loading: roomLoading,
          authenticated: room.authenticated,
          connected,
          isHost,
          mode: roomMode,
          sync,
          sendMessage,
          queue: room.queue,
          votes: room.votes,
          members: room.members,
          memberCount: userCount,
        }}
      >
        <LayoutBody
          server={server}
          roomCode={roomCode}
          roomLoading={roomLoading}
          room={room}
          roomLoadError={roomLoadError}
          isHost={isHost}
          roomMode={roomMode}
          connected={connected}
          liveMode={liveMode}
          showSettings={showSettings}
          setShowSettings={setShowSettings}
          onModeSaved={setFetchedMode}
        />
      </PlayerProvider>
    </RoomStatusContext.Provider>
  );
}

function LayoutBody({
  server,
  roomCode,
  roomLoading,
  room,
  roomLoadError,
  isHost,
  roomMode,
  connected,
  liveMode,
  showSettings,
  setShowSettings,
  onModeSaved,
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const player = usePlayer();
  const base = roomCode ? `/room/${encodeURIComponent(roomCode)}` : "";
  const modeLabel = ROOM_MODES.find((m) => m.value === roomMode)?.label;
  const userCount = room.userCount;

  const [leftSidebarOpen, setLeftSidebarOpen] = useState(true);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [roomTab, setRoomTab] = useState("queue");
  const [roomNotice, setRoomNotice] = useState("");
  const [leaveError, setLeaveError] = useState("");

  // Track last-seen message ID once chat_history loads so the 1st message in an empty room counts as unread.
  const [seenMessageId, setSeenMessageId] = useState(null);
  const chatInitRef = useRef(false);
  const chatVisible = roomTab === "chat" && !showSettings && (leftSidebarOpen || mobileMenuOpen);
  const lastMsgId = room.messages.length ? room.messages[room.messages.length - 1].id : null;
  useEffect(() => {
    chatInitRef.current = false;
    setSeenMessageId(null);
  }, [roomCode]);
  useEffect(() => {
    if (!room.chatLoaded) return;
    if (!chatInitRef.current) {
      chatInitRef.current = true;
      setSeenMessageId(lastMsgId);
      return;
    }
    if (chatVisible && lastMsgId !== null) setSeenMessageId(lastMsgId);
  }, [room.chatLoaded, chatVisible, lastMsgId]);

  const unreadChat = (() => {
    if (chatVisible || room.messages.length === 0) return 0;
    const seenIndex = seenMessageId ? room.messages.findIndex((m) => m.id === seenMessageId) : -1;
    const unseen = seenIndex === -1 ? room.messages : room.messages.slice(seenIndex + 1);
    return unseen.filter((m) => m.from?.id !== room.you).length;
  })();

  useEffect(() => {
    const notice = location.state?.notice;
    if (notice) {
      setRoomNotice(notice);
      navigate(location.pathname + location.search, { replace: true, state: null });
    }
  }, [location.state, location.pathname, location.search, navigate]);

  const tabFocusTimer = useRef(null);
  const copiedTimer = useRef(null);
  const linkCopiedTimer = useRef(null);
  useEffect(
    () => () => {
      clearTimeout(tabFocusTimer.current);
      clearTimeout(copiedTimer.current);
      clearTimeout(linkCopiedTimer.current);
    },
    []
  );

  const openRoomTab = (tab) => {
    setLeftSidebarOpen(true);
    setShowSettings(false);
    setRoomTab(tab);
    clearTimeout(tabFocusTimer.current);
    tabFocusTimer.current = setTimeout(() => document.querySelector(`#room-sidebar #room-tab-${tab}`)?.focus(), 350);
  };
  const [copied, setCopied] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const [inviteFallback, setInviteFallback] = useState(""); // clipboard blocked: show the link to copy by hand
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const mainRef = useRef(null);

  const openShortcuts = useCallback(() => setShortcutsOpen(true), []);
  useKeyboardShortcuts(openShortcuts);

  useEffect(() => {
    if (room.lastError?.message) setAnnouncement(room.lastError.message);
  }, [room.lastError]);

  // On every page change: close overlays, scroll to top, move focus to the new page's heading.
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return undefined;
    }
    player.closeNowPlaying();
    setMobileMenuOpen(false);
    mainRef.current?.scrollTo?.({ top: 0 });
    // Pages that load data render their heading later, so wait for it (up to ~4s).
    mainRef.current?.focus({ preventScroll: true });
    let tries = 0;
    const timer = setInterval(() => {
      const heading = document.getElementById("page-title");
      const userMoved = ![document.body, mainRef.current].includes(document.activeElement);
      if (heading || userMoved || ++tries > 40) {
        clearInterval(timer);
        if (heading && !userMoved) heading.focus({ preventScroll: true });
        setAnnouncement(document.title.split(" · ")[0]);
      }
    }, 100);
    return () => clearInterval(timer);
  }, [location.pathname, location.search]); // eslint-disable-line react-hooks/exhaustive-deps

  const wasConnected = useRef(false);
  const previousMode = useRef(null);
  useEffect(() => {
    wasConnected.current = false;
    previousMode.current = null;
    setLeaveError("");
    setLeaveOpen(false);
  }, [roomCode]);

  useEffect(() => {
    if (!roomCode) return;
    if (wasConnected.current && !connected) setAnnouncement("Connection lost. Reconnecting…");
    if (!wasConnected.current && connected) setAnnouncement(`Connected to room ${roomCode}.`);
    wasConnected.current = connected;
  }, [connected, roomCode]);

  useEffect(() => {
    if (previousMode.current && liveMode && liveMode !== previousMode.current) {
      setAnnouncement(`Room switched to ${ROOM_MODES.find((m) => m.value === liveMode)?.label}.`);
    }
    previousMode.current = liveMode;
  }, [liveMode]);

  const menuButtonRef = useRef(null);
  const drawerCloseRef = useRef(null);
  const closeMobileMenu = useCallback(() => setMobileMenuOpen(false), []);
  useEffect(() => {
    // The drawer sits over the player bar; take the player out of reach while it's open.
    const playerEl = document.querySelector('section[aria-label="Player"]');
    playerEl?.toggleAttribute("inert", mobileMenuOpen);
    if (!mobileMenuOpen) return () => playerEl?.removeAttribute("inert");
    const returnTo = menuButtonRef.current;
    drawerCloseRef.current?.focus();
    const onKey = (e) => {
      if (e.key === "Escape" && !e.defaultPrevented) closeMobileMenu(); // a menu inside handled it
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      playerEl?.removeAttribute("inert");
      returnTo?.focus();
    };
  }, [mobileMenuOpen, closeMobileMenu]);

  const leaveRoom = () => {
    setLeftSidebarOpen(true);
    setShowSettings(false);
    setLeaveError("");
    setLeaveOpen(true);
  };

  const confirmLeave = () => {
    if (!roomCode) return;
    setLeaving(true);
    setLeaveError("");
    apiFetch("/api/leave-room", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: roomCode }),
    })
      .then((response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        setLeaveOpen(false);
        navigate("/");
      })
      .catch(() => {
        setLeaveError("Couldn't leave the room. Check your connection and try again.");
      })
      .finally(() => {
        setLeaving(false);
      });
  };

  // Opening /room/CODE joins the room directly, so the invite is just that link.
  const shareInvite = async () => {
    const url = `${window.location.origin}/room/${roomCode}`;
    if (navigator.share && window.matchMedia("(pointer: coarse)").matches) {
      try {
        await navigator.share({ title: "Join my Resoniq room", text: `Listen with me on Resoniq (room ${roomCode})`, url });
        return;
      } catch (e) {
        if (e.name === "AbortError") return; // they closed the share sheet
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      setLinkCopied(true);
      clearTimeout(linkCopiedTimer.current);
      linkCopiedTimer.current = setTimeout(() => setLinkCopied(false), 2500);
    } catch {
      setInviteFallback(url);
    }
  };

  const copyRoomCode = async () => {
    try {
      await navigator.clipboard.writeText(roomCode);
      setCopied(true);
      clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCopied(false), 2000);
    } catch {
      setInviteFallback(roomCode);
    }
  };

  const renderSidebarContent = (isExpanded = leftSidebarOpen) => {
    if (!isExpanded) {
      return (
        <div className="flex flex-col gap-6 w-full items-center mt-2 h-full">
          <MainNav base={base} collapsed />
          <button className="p-2.5 rounded-lg text-[#b3b3b3] hover:text-white transition" title="Search" aria-label="Search songs" onClick={() => document.getElementById("song-search")?.focus()}>
            <FaSearch className="text-lg" aria-hidden />
          </button>

          {roomCode && (
            <div className="flex flex-col gap-6 items-center pt-6 border-t border-white/[0.05] w-full">
              {[
                { tab: "queue", icon: FaListUl, label: "Up next", count: room.queue.length, title: `Up next, ${room.queue.length} songs` },
                { tab: "chat", icon: FaComments, label: "Chat", badge: unreadChat, title: unreadChat ? `Chat, ${unreadChat} unread` : "Chat" },
                { tab: "people", icon: FaUserFriends, label: "People", count: userCount, title: `People, ${userCount} listening` },
              ].map(({ tab, icon: Icon, count, badge, title }) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => openRoomTab(tab)}
                  className="relative flex flex-col items-center gap-1 p-2 rounded-lg text-[#b3b3b3] hover:text-white hover:bg-white/5 transition"
                  title={title}
                  aria-label={title}
                >
                  <Icon className="text-xl" aria-hidden />
                  {count > 0 && <span className="text-[10px] font-bold leading-none" aria-hidden>{count}</span>}
                  {badge > 0 && (
                    <span className="absolute top-0.5 right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-brand text-white text-[10px] font-bold leading-4 text-center" aria-hidden>
                      {badge > 9 ? "9+" : badge}
                    </span>
                  )}
                </button>
              ))}
              <div className="text-brand" title={isHost ? "Host" : "Listener"} role="img" aria-label={isHost ? "You are the host" : "You are a listener"}>
                {isHost ? <FaCrown className="text-xl" aria-hidden /> : <FaHeadphones className="text-xl" aria-hidden />}
              </div>
              {isHost && (
                <button className="p-2 rounded-lg text-[#b3b3b3] hover:text-white transition" title="Room settings" aria-label="Room settings" onClick={() => { setLeftSidebarOpen(true); setShowSettings(true); }}>
                  <FaCog className="text-xl" aria-hidden />
                </button>
              )}
              <button onClick={leaveRoom} className="p-2 rounded-lg text-[#e91429]/80 hover:text-[#e91429] transition" title="Leave room" aria-label="Leave room">
                <FaSignOutAlt className="text-xl" aria-hidden />
              </button>
            </div>
          )}
        </div>
      );
    }

    const nav = <MainNav base={base} onNavigate={closeMobileMenu} />;

    if (!roomCode) {
      return (
        <div className="flex flex-col gap-6 w-full">
          {nav}
          <div className="border-t border-white/[0.05] pt-6">
            <h2 className="text-xs font-bold uppercase tracking-wider text-[#b3b3b3] mb-3 px-1">Listen together</h2>
            <RoomLobby />
          </div>
          <SoloQueue />
        </div>
      );
    }

    if (showSettings && isHost) {
      return (
        <div className="flex flex-col gap-6 w-full animate-fade-in">
          {nav}
          <div className="flex items-center justify-between border-b border-white/[0.05] pb-3">
            <h2 className="font-bold text-xs uppercase tracking-wider text-brand-text">Room settings</h2>
            <button onClick={() => setShowSettings(false)} className="p-2 -m-2 rounded-lg text-[#b3b3b3] hover:text-white transition" aria-label="Close room settings">
              <FaTimes aria-hidden />
            </button>
          </div>
          <RoomSettings
            roomCode={roomCode}
            mode={roomMode}
            onSaved={(mode) => {
              onModeSaved(mode);
              room.clearError();
              setShowSettings(false);
            }}
          />
        </div>
      );
    }

    return (
      <div className="flex flex-col gap-5 w-full">
        {nav}
        <button
          type="button"
          onClick={copyRoomCode}
          aria-label={`Room code ${roomCode.split("").join(" ")}. Copy to clipboard`}
          className="w-full bg-black/30 hover:bg-black/50 border border-white/[0.04] hover:border-brand/30 rounded-xl p-4 cursor-pointer transition duration-200 group select-none flex flex-col items-center gap-1"
          title="Click to copy room code"
        >
          <span className="text-[10px] uppercase tracking-wider text-[#b3b3b3] font-bold" aria-hidden>Room code</span>
          <span className="text-3xl font-mono font-bold text-brand-text tracking-widest group-hover:scale-105 transition-transform duration-200" aria-hidden>
            {roomCode}
          </span>
          <span className="text-[11px] text-[#a7a7a7] transition-colors group-hover:text-white" aria-live="polite">
            {copied ? "Copied to clipboard" : "Click to copy code"}
          </span>
        </button>
        <button
          type="button"
          onClick={shareInvite}
          className="-mt-2 w-full flex items-center justify-center gap-2 rounded-full border border-white/10 hover:border-brand/40 hover:bg-white/[0.04] py-2.5 text-sm font-bold text-white transition"
        >
          <FaLink aria-hidden className="text-xs text-brand-text" />
          <span aria-live="polite">{linkCopied ? "Invite link copied!" : "Share invite link"}</span>
        </button>
        {inviteFallback && (
          <div className="-mt-2 pop-in">
            <div className="flex items-center justify-between px-1 mb-1">
              <label htmlFor="invite-link" className="text-[11px] text-[#a7a7a7]">Copy manually</label>
              <button type="button" onClick={() => setInviteFallback("")} className="text-[11px] font-bold text-[#b3b3b3] hover:text-white">
                Done
              </button>
            </div>
            <input
              id="invite-link"
              readOnly
              autoFocus
              value={inviteFallback}
              onFocus={(e) => e.target.select()}
              className="w-full bg-[#111] border border-white/10 rounded-lg px-3 py-2 text-xs text-white"
            />
          </div>
        )}

        {(!connected || roomLoadError) && (
          <p role="status" className="text-[11px] text-amber-400 font-medium text-center -mt-3">
            {roomLoadError || "Reconnecting…"}
          </p>
        )}

        {!room.authenticated && (
          <p role="status" className="text-[11px] text-amber-300 font-medium text-center bg-amber-500/10 border border-amber-500/20 rounded-lg px-3 py-2 -mt-2">
            Enable cookies or site storage to chat, react, and vote to skip.
          </p>
        )}

        {room.lastError?.message && (
          <div
            role="alert"
            className="flex items-center justify-between gap-2 text-[11px] text-red-300 bg-red-500/10 border border-red-500/20 rounded-lg px-3 py-2 -mt-2"
          >
            <span>{room.lastError.message}</span>
            <button
              type="button"
              onClick={room.clearError}
              className="p-1 -mr-1 text-red-300/80 hover:text-white shrink-0"
              aria-label="Dismiss error"
            >
              <FaTimes aria-hidden />
            </button>
          </div>
        )}

        <RoomPanel room={room} isHost={isHost} tab={roomTab} onTabChange={setRoomTab} />

        <div className="bg-black/30 border border-white/[0.04] rounded-xl p-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-bold text-white truncate">{modeLabel}</p>
            <p className="text-xs font-bold text-brand-text flex items-center gap-1.5 mt-0.5">
              {roomLoading && !isHost ? (
                "Joining room…"
              ) : isHost ? (
                <>
                  <FaCrown aria-hidden /> {"You're the host"}
                </>
              ) : (
                <>
                  <FaHeadphones aria-hidden /> {"You're listening"}
                </>
              )}
            </p>
          </div>
          {isHost && (
            <button onClick={() => setShowSettings(true)} className="p-2 rounded-lg text-[#b3b3b3] hover:text-white hover:bg-white/5 transition" aria-label="Change room settings">
              <FaCog aria-hidden />
            </button>
          )}
        </div>

        <LeaveRoomConfirm
          confirming={leaveOpen}
          onAsk={() => {
            setLeaveError("");
            setLeaveOpen(true);
          }}
          onCancel={() => {
            setLeaveError("");
            setLeaveOpen(false);
          }}
          onConfirm={confirmLeave}
          leaving={leaving}
          isHost={isHost}
          members={room.members}
          you={room.you}
          connected={connected}
          roomCode={roomCode}
        />
        {leaveError && (
          <p role="alert" className="text-red-400 text-xs text-center font-medium -mt-2">
            {leaveError}
          </p>
        )}
      </div>
    );
  };

  const showNowPlaying = player.nowPlayingOpen && player.currentTrack;

  return (
    <ServerContext.Provider value={server}>
      <div className="flex flex-col h-[100dvh] overflow-hidden bg-[#050505] font-sans selection:bg-brand/30 selection:text-white">
        <a href="#music" className="skip-link">Skip to content</a>
        <div className="sr-only" role="status" aria-live="polite">{announcement}</div>

        {roomCode && <ReactionLayer reactions={room.reactions} />}

        <header
          inert={mobileMenuOpen || undefined}
          className="flex items-center justify-between pt-[calc(0.75rem+var(--safe-top))] pb-3 sm:pt-[calc(1rem+var(--safe-top))] sm:pb-4 pl-[calc(0.75rem+var(--safe-left))] sm:pl-[calc(1.5rem+var(--safe-left))] pr-[calc(0.75rem+var(--safe-right))] sm:pr-[calc(1.5rem+var(--safe-right))] bg-[#0a0a0a] border-b border-white/[0.05] z-40 shrink-0 gap-2 sm:gap-4"
        >
          <div className="flex items-center gap-3 sm:gap-4 w-auto lg:w-1/4 shrink-0">
            <button
              onClick={() => setLeftSidebarOpen(!leftSidebarOpen)}
              className="hidden lg:block p-2 -m-2 rounded-lg text-[#b3b3b3] hover:text-white transition duration-200"
              aria-label={leftSidebarOpen ? "Collapse sidebar" : "Expand sidebar"}
              aria-expanded={leftSidebarOpen}
              aria-controls="room-sidebar"
            >
              <FaBars className="text-xl" aria-hidden />
            </button>
            <button
              ref={menuButtonRef}
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -m-2 rounded-lg text-[#b3b3b3] hover:text-white transition duration-200"
              aria-label="Open menu"
              aria-expanded={mobileMenuOpen}
              aria-controls="room-drawer"
            >
              <FaBars className="text-xl" aria-hidden />
            </button>
            <Link to={base || "/"} className="flex items-center gap-2.5 group" aria-label="Resoniq home">
              <span className="bg-white rounded-full p-1 w-8 h-8 sm:w-9 sm:h-9 flex items-center justify-center shadow-lg shadow-white/10 group-hover:scale-105 transition-transform overflow-hidden shrink-0">
                <img src="/logo.png" alt="" width="36" height="36" className="w-full h-full object-contain rounded-full" />
              </span>
              <span className="hidden sm:block text-lg sm:text-xl font-bold tracking-tight text-white group-hover:text-brand-text transition-colors" aria-hidden>
                Resoniq
              </span>
            </Link>
          </div>

          <SearchBox base={base} enabled={server.status === "ready"} />

          <div className="w-auto lg:w-1/4 flex justify-end items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={openShortcuts}
              className="hidden md:flex p-2.5 rounded-full text-[#b3b3b3] hover:text-white hover:bg-white/5 transition"
              aria-label="Keyboard shortcuts"
              title="Keyboard shortcuts (?)"
            >
              <FaKeyboard className="text-lg" aria-hidden />
            </button>
            <ProfileMenu name={room.name} onRename={room.setName} />
          </div>
        </header>

        {mobileMenuOpen && (
          <div className="fixed inset-0 z-[70] lg:hidden flex">
            <div className="absolute inset-0 bg-black/80 backdrop-blur-sm" onClick={closeMobileMenu} aria-hidden />
            <div
              id="room-drawer"
              role="dialog"
              aria-modal="true"
              aria-label="Menu"
              className="relative w-[min(20rem,88vw)] bg-[#0a0a0a] h-full flex flex-col shadow-2xl overflow-y-auto animate-slide-in pt-[calc(1.25rem+var(--safe-top))] pb-[calc(1.25rem+var(--safe-bottom))] pl-[calc(1.25rem+var(--safe-left))] pr-5"
            >
              <div className="flex items-center justify-end pb-2">
                <button ref={drawerCloseRef} onClick={closeMobileMenu} className="p-2 -m-2 rounded-lg text-[#b3b3b3] hover:text-white" aria-label="Close menu">
                  <FaTimes className="text-lg" aria-hidden />
                </button>
              </div>
              <div className="flex-1">{renderSidebarContent(true)}</div>
              <Credit />
            </div>
          </div>
        )}

        <div
          inert={mobileMenuOpen || undefined}
          className="flex-1 w-full flex gap-2 p-2 pb-[calc(88px+var(--safe-bottom))] sm:pb-[calc(104px+var(--safe-bottom))] overflow-hidden min-h-0"
        >
          <aside
            id="room-sidebar"
            aria-label={roomCode ? "Navigation and room" : "Navigation"}
            className={`hidden lg:flex flex-col shrink-0 transition-all duration-300 bg-[#0a0a0a] rounded-xl overflow-y-auto overflow-x-hidden ${
              leftSidebarOpen ? "w-72 p-4" : "w-16 py-4 px-2 items-center"
            }`}
          >
            {renderSidebarContent()}
            {leftSidebarOpen && <Credit />}
          </aside>

          <main
            id="music"
            ref={mainRef}
            tabIndex={-1}
            className="flex-1 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-blue-900/15 via-[#0a0a0a] to-[#0a0a0a] rounded-xl overflow-y-auto min-h-0 relative outline-none"
          >
            {showNowPlaying ? (
              <NowPlaying />
            ) : (
              <div className="max-w-[1400px] mx-auto p-4 sm:p-6 pb-10">
                {roomNotice && (
                  <div
                    role="status"
                    className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-amber-500/20 bg-amber-500/10 px-4 py-3 text-sm text-amber-200"
                  >
                    <span>{roomNotice}</span>
                    <button
                      type="button"
                      onClick={() => setRoomNotice("")}
                      className="p-1 text-amber-200/80 hover:text-white"
                      aria-label="Dismiss notice"
                    >
                      <FaTimes aria-hidden />
                    </button>
                  </div>
                )}
                <ErrorBoundary key={location.pathname}>
                  <Outlet />
                </ErrorBoundary>
              </div>
            )}
          </main>
        </div>

        <ShortcutsDialog open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      </div>
    </ServerContext.Provider>
  );
}

export default AppLayout;
