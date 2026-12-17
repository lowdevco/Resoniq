import React from "react";
import { FaArrowUp, FaArrowDown, FaTimes, FaListUl } from "react-icons/fa";
import TrackImage from "../player/TrackImage";
import { usePlayer } from "../player/PlayerContext";

const ICON_BUTTON =
  "p-2 rounded-md text-[#b3b3b3] hover:text-white hover:bg-white/5 disabled:opacity-30 disabled:hover:bg-transparent transition";

function QueueList() {
  const player = usePlayer();
  const { queue, canControl: canEdit } = player;
  if (queue.length === 0) {
    return (
      <div className="flex flex-col items-center text-center gap-2 py-6 text-[#a7a7a7]">
        <FaListUl aria-hidden className="text-lg" />
        <p className="text-xs font-medium">
          {canEdit ? "Queue is empty. Use a song’s ⋯ menu to add it." : "Nothing queued yet."}
        </p>
      </div>
    );
  }

  const move = player.moveInQueue;

  return (
    <ol aria-label="Up next" className="flex flex-col gap-1">
      {queue.map((item, index) => (
        <li key={item.id} className="flex items-center gap-2.5 p-1.5 rounded-lg hover:bg-white/[0.03] group">
          <span className="text-[11px] font-mono text-[#a7a7a7] w-4 text-right shrink-0">{index + 1}</span>
          <TrackImage src={item.track.thumbnail} seed={item.track.title} alt="" className="w-9 h-9 rounded object-cover shrink-0" />
          <span className="min-w-0 flex-1">
            <span className="block text-xs font-bold text-white truncate" title={item.track.title}>
              {item.track.title}
            </span>
            <span className="block text-[11px] text-[#a7a7a7] truncate">
              {item.track.artist}
              {item.addedBy ? ` · added by ${item.addedBy}` : ""}
            </span>
          </span>
          {canEdit && (
            <span className="flex items-center shrink-0">
              <button
                type="button"
                className={ICON_BUTTON}
                disabled={index === 0}
                onClick={() => move(item.id, index - 1)}
                aria-label={`Move ${item.track.title} up`}
              >
                <FaArrowUp aria-hidden className="text-[10px]" />
              </button>
              <button
                type="button"
                className={ICON_BUTTON}
                disabled={index === queue.length - 1}
                onClick={() => move(item.id, index + 1)}
                aria-label={`Move ${item.track.title} down`}
              >
                <FaArrowDown aria-hidden className="text-[10px]" />
              </button>
              <button
                type="button"
                className={ICON_BUTTON}
                onClick={() => player.removeFromQueue(item.id)}
                aria-label={`Remove ${item.track.title} from queue`}
              >
                <FaTimes aria-hidden className="text-[10px]" />
              </button>
            </span>
          )}
        </li>
      ))}
    </ol>
  );
}

export default QueueList;
