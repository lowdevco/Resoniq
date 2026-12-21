import React, { useEffect, useId, useRef } from "react";
import { FaSignOutAlt } from "react-icons/fa";

function copy({ isHost, members, you, connected = true, roomCode }) {
  if (!isHost) return ["Heading out early?", `The music keeps going. Rejoin any time with ${roomCode}.`];
  if (!connected || members.length === 0) {
    return ["Leave this room?", "If an eligible listener can host, the room passes to them; otherwise it closes."];
  }
  // Members arrive oldest-connection first; skip unauthenticated guests who can't host.
  const next = members.find((m) => m.id !== you && m.authenticated !== false);
  return next
    ? [`Passing the aux to ${next.name}?`, "If they're eligible to host, the room passes to them; otherwise it closes."]
    : ["Turn the lights off?", "No eligible listener can take over, so the room closes."];
}

/**
 * "Leave room" that asks in place: the button turns into a small prompt
 * instead of opening a dialog over the page. Esc or Stay puts it back.
 */
function LeaveRoomConfirm({ confirming, onAsk, onCancel, onConfirm, leaving, ...room }) {
  const leaveRef = useRef(null);
  const promptRef = useRef(null);
  const wasConfirming = useRef(false);
  const titleId = useId();

  useEffect(() => {
    // Back from the prompt: return focus to the button that opened it.
    if (wasConfirming.current && !confirming) leaveRef.current?.focus();
    wasConfirming.current = confirming;
    // The prompt is taller than the button; at the bottom of a scrolled sidebar it would be cut off.
    if (confirming) {
      const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      promptRef.current?.scrollIntoView({ block: "nearest", behavior: smooth ? "smooth" : "auto" });
    }
  }, [confirming]);

  if (!confirming) {
    return (
      <button
        ref={leaveRef}
        type="button"
        onClick={onAsk}
        className="w-full bg-transparent hover:bg-[#e91429]/10 border border-[#e91429] text-[#ff4d5e] hover:text-white font-bold transition-all duration-150 py-2.5 rounded-full text-sm flex items-center justify-center gap-2"
      >
        <FaSignOutAlt aria-hidden /> Leave room
      </button>
    );
  }

  const [title, detail] = copy(room);
  return (
    <div
      ref={promptRef}
      role="group"
      aria-labelledby={titleId}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          onCancel();
        }
      }}
      className="pop-in rounded-2xl border border-[#e91429]/40 bg-[#e91429]/[0.06] p-4"
    >
      <p id={titleId} className="text-sm font-extrabold text-white">{title}</p>
      <p className="text-xs text-[#b3b3b3] mt-1 leading-relaxed">{detail}</p>
      <div className="flex gap-2 mt-3">
        <button
          type="button"
          autoFocus
          onClick={onCancel}
          className="flex-1 bg-white text-black text-sm font-bold py-2 rounded-full hover:scale-[1.03] transition"
        >
          Stay
        </button>
        <button
          type="button"
          onClick={onConfirm}
          disabled={leaving}
          className="flex-1 bg-[#e91429] hover:bg-[#ff2a3d] text-white text-sm font-bold py-2 rounded-full transition disabled:opacity-60"
        >
          {leaving ? "Leaving…" : "Leave"}
        </button>
      </div>
    </div>
  );
}

export default LeaveRoomConfirm;
