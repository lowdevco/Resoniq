import React, { useEffect, useRef, useState } from "react";
import { FaPaperPlane } from "react-icons/fa";
import Avatar from "./Avatar";

export const REACTIONS = ["🔥", "❤️", "😂", "👏", "🎉", "😮"];
const MAX_LENGTH = 300;
const STICK_THRESHOLD_PX = 80;

function ChatBox({ messages, you, connected = true, authenticated = true, sendMessage }) {
  const [text, setText] = useState("");
  const [sendError, setSendError] = useState("");
  const logRef = useRef(null);
  const stickToBottom = useRef(true);

  useEffect(() => {
    const log = logRef.current;
    if (log && stickToBottom.current) log.scrollTop = log.scrollHeight;
  }, [messages]);

  useEffect(() => {
    if (connected) setSendError("");
  }, [connected]);

  const onScroll = () => {
    const log = logRef.current;
    if (!log) return;
    stickToBottom.current = log.scrollHeight - log.scrollTop - log.clientHeight < STICK_THRESHOLD_PX;
  };

  const submit = (e) => {
    e.preventDefault();
    const trimmed = text.trim();
    if (!trimmed) return;
    if (!authenticated) {
      setSendError("Enable cookies or site storage to chat, react, and vote to skip.");
      return;
    }
    const sent = sendMessage({ type: "chat", text: trimmed });
    if (sent === false) {
      setSendError("Disconnected — message wasn't sent.");
      return;
    }
    setSendError("");
    setText("");
    stickToBottom.current = true;
  };

  return (
    <div className="flex flex-col gap-3">
      <div
        ref={logRef}
        role="log"
        aria-label="Chat messages"
        aria-live="polite"
        tabIndex={0}
        onScroll={onScroll}
        className="flex flex-col gap-2.5 h-64 overflow-y-auto pr-1"
      >
        {messages.length === 0 ? (
          <p className="text-xs text-[#a7a7a7] text-center my-auto">Say hi to the room 👋</p>
        ) : (
          messages.map((m) => (
            <div key={m.id} className="flex gap-2 items-start">
              <Avatar name={m.from.name} size={24} />
              <div className="min-w-0">
                <p className="text-[11px] font-bold text-[#b3b3b3]">
                  {m.from.name}
                  {m.from.id === you && <span className="text-brand-text font-medium"> (you)</span>}
                </p>
                <p className="text-sm text-white break-words">{m.text}</p>
              </div>
            </div>
          ))
        )}
      </div>

      {!authenticated && (
        <p role="status" className="text-[11px] text-amber-300 bg-amber-500/10 border border-amber-500/20 rounded-lg px-2.5 py-2 text-center">
          Enable cookies or site storage to chat, react, and vote to skip.
        </p>
      )}

      <div className="flex justify-between" role="group" aria-label="Send a reaction">
        {REACTIONS.map((emoji) => (
          <button
            key={emoji}
            type="button"
            onClick={() => sendMessage({ type: "reaction", emoji })}
            disabled={!connected || !authenticated}
            className="text-lg p-1.5 rounded-md hover:bg-white/5 hover:scale-110 transition disabled:opacity-40"
            aria-label={`React ${emoji}`}
          >
            {emoji}
          </button>
        ))}
      </div>

      <form onSubmit={submit} className="flex gap-2">
        <label htmlFor="chat-input" className="sr-only">Message</label>
        <input
          id="chat-input"
          type="text"
          autoComplete="off"
          value={text}
          maxLength={MAX_LENGTH}
          onChange={(e) => {
            setText(e.target.value);
            if (sendError) setSendError("");
          }}
          placeholder={authenticated ? "Send a message" : "Storage required to chat"}
          className="flex-1 min-w-0 bg-[#1a1a1a] border border-white/[0.05] focus:border-brand/50 rounded-full px-3.5 py-2 text-sm text-white placeholder-[#a7a7a7]"
        />
        <button
          type="submit"
          disabled={!text.trim() || !connected || !authenticated}
          className="bg-brand hover:bg-brand-hover disabled:opacity-40 text-white rounded-full w-9 h-9 flex items-center justify-center shrink-0 transition"
          aria-label="Send message"
        >
          <FaPaperPlane aria-hidden className="text-xs" />
        </button>
      </form>
      {sendError && (
        <p role="alert" className="text-[11px] text-amber-400 text-center -mt-1">{sendError}</p>
      )}
    </div>
  );
}

export default ChatBox;
