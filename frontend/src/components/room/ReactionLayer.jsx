import React from "react";

// Floating emoji bursts; purely decorative, so hidden from screen readers.
function ReactionLayer({ reactions }) {
  return (
    <div aria-hidden className="pointer-events-none fixed bottom-[calc(7rem+var(--safe-bottom))] right-6 w-24 h-80 z-[60]">
      {reactions.map((r) => (
        <span
          key={r.key}
          className="absolute bottom-0 text-3xl animate-float-up"
          style={{ left: `${r.x}%` }}
          title={r.from?.name}
        >
          {r.emoji}
        </span>
      ))}
    </div>
  );
}

export default ReactionLayer;
