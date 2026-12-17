import React from "react";
import { FaCrown } from "react-icons/fa";
import Avatar from "./Avatar";

function MemberList({ members, you, isHost, sendMessage }) {
  return (
    <ul aria-label="People in this room" className="flex flex-col gap-1">
      {members.map((m) => (
        <li key={m.id} className="flex items-center gap-2.5 p-1.5 rounded-lg hover:bg-white/[0.03]">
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
            isHost && (
              <button
                type="button"
                onClick={() => {
                  if (window.confirm(`Make ${m.name} the host? You'll lose host controls.`)) {
                    sendMessage({ type: "transfer_host", to: m.id });
                  }
                }}
                className="text-[11px] font-bold text-[#b3b3b3] hover:text-white px-2 py-1 rounded-md hover:bg-white/5 transition"
                aria-label={`Make ${m.name} the host`}
              >
                Make host
              </button>
            )
          )}
        </li>
      ))}
    </ul>
  );
}

export default MemberList;
