import React from "react";
import QueueList from "./QueueList";
import ChatBox from "./ChatBox";
import MemberList from "./MemberList";

const TABS = [
  { id: "queue", label: "Up next" },
  { id: "chat", label: "Chat" },
  { id: "people", label: "People" },
];

// The open tab lives in the layout so the collapsed sidebar's icons can pick it.
function RoomPanel({ room, isHost, tab, onTabChange: setTab }) {
  const counts = { queue: room.queue.length, people: room.members.length };

  const onKeyDown = (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const index = TABS.findIndex((t) => t.id === tab);
    const next = TABS[(index + (e.key === "ArrowRight" ? 1 : TABS.length - 1)) % TABS.length].id;
    setTab(next);
    document.getElementById(`room-tab-${next}`)?.focus();
  };

  return (
    <div className="bg-black/30 border border-white/[0.04] rounded-xl p-3 flex flex-col gap-3">
      <div role="tablist" aria-label="Room" onKeyDown={onKeyDown} className="flex bg-[#0b0b0b] p-1 rounded-full">
        {TABS.map((t) => (
          <button
            key={t.id}
            id={`room-tab-${t.id}`}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            aria-controls={`room-panel-${t.id}`}
            tabIndex={tab === t.id ? 0 : -1}
            onClick={() => setTab(t.id)}
            className={`flex-1 py-1.5 text-[11px] font-bold rounded-full transition ${
              tab === t.id ? "bg-brand text-white" : "text-[#b3b3b3] hover:text-white"
            }`}
          >
            {t.label}
            {counts[t.id] > 0 && <span className="opacity-70"> {counts[t.id]}</span>}
          </button>
        ))}
      </div>

      <div id={`room-panel-${tab}`} role="tabpanel" aria-labelledby={`room-tab-${tab}`}>
        {tab === "queue" && (
          <QueueList currentName={room.name} members={room.members} you={room.you} />
        )}
        {tab === "chat" && (
          <ChatBox
            messages={room.messages}
            you={room.you}
            connected={room.connected}
            authenticated={room.authenticated}
            sendMessage={room.sendMessage}
          />
        )}
        {tab === "people" && (
          <MemberList
            members={room.members}
            you={room.you}
            isHost={isHost}
            sendMessage={room.sendMessage}
          />
        )}
      </div>
    </div>
  );
}

export default RoomPanel;
