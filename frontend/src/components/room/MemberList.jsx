import React, { useState } from "react";
import { FaCrown } from "react-icons/fa";
import Avatar from "./Avatar";

function MemberList({ members, you, isHost, sendMessage }) {
  // Whose row is asking "hand over?" — confirmed in place instead of a browser pop-up.
  const [confirming, setConfirming] = useState(null);

  return (
    <ul aria-label="People in this room" className="flex flex-col gap-1">
      {members.map((m) => (
        <li key={m.id} className="rounded-lg hover:bg-white/[0.03]">
          <div className="flex items-center gap-2.5 p-1.5">
            <Avatar name={m.name} animate="blink" />
            <span className="min-w-0 flex-1 text-sm text-white truncate">
              {m.name}
              {m.id === you && <span className="text-[#a7a7a7] text-xs"> (you)</span>}
            </span>
            {m.isHost ? (
              <span className="flex items-center gap-1 text-[11px] font-bold text-brand-text">
                <FaCrown aria-hidden /> Host
              </span>
            ) : (
              isHost &&
              confirming !== m.id && (
                <button
                  type="button"
                  onClick={() => setConfirming(m.id)}
                  className="text-[11px] font-bold text-[#b3b3b3] hover:text-white px-2 py-1 rounded-md hover:bg-white/5 transition"
                  aria-label={`Make ${m.name} the host`}
                >
                  Make host
                </button>
              )
            )}
          </div>
          {isHost && confirming === m.id && (
            <div
              role="group"
              aria-label={`Hand the room to ${m.name}?`}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  setConfirming(null);
                }
              }}
              className="pop-in mx-1.5 mb-1.5 rounded-xl border border-brand/30 bg-brand/[0.07] p-3"
            >
              <p className="text-xs text-[#d4d4d4]">
                Hand the aux to <span className="font-bold text-white">{m.name}</span>? You&apos;ll become a listener.
              </p>
              <div className="flex gap-2 mt-2.5">
                <button
                  type="button"
                  autoFocus
                  onClick={() => setConfirming(null)}
                  className="flex-1 text-xs font-bold text-[#b3b3b3] hover:text-white py-1.5 rounded-full border border-white/10"
                >
                  Keep it
                </button>
                <button
                  type="button"
                  onClick={() => {
                    sendMessage({ type: "transfer_host", to: m.id });
                    setConfirming(null);
                  }}
                  className="flex-1 bg-brand hover:bg-brand-hover text-white text-xs font-bold py-1.5 rounded-full"
                >
                  Hand over
                </button>
              </div>
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

export default MemberList;
