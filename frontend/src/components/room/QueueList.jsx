import React from "react";
import { FaListUl } from "react-icons/fa";
import TrackImage from "../player/TrackImage";
import { usePlayer } from "../player/PlayerContext";
import TrackMenu from "../player/TrackMenu";
import { getDisplayName } from "../../lib/identity";
import { useRoomStatus } from "../Hook/UseRoom";

function QueueList({ currentName, members = [], you = null }) {
  const player = usePlayer();
  const roomStatus = useRoomStatus();
  const { queue, canControl } = player;
  const canEdit = canControl && (!player.inRoom || roomStatus.authenticated);
  const selfName = currentName ?? getDisplayName();
  const memberNames = new Map(members.map((m) => [m.id, m.name]));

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

  return (
    <ol aria-label="Up next" className="flex flex-col gap-1">
      {queue.map((item, index) => {
        const isSelf = item.addedById ? item.addedById === you : Boolean(item.addedBy && item.addedBy === selfName);
        const adderName = (item.addedById && memberNames.get(item.addedById)) || item.addedBy;
        return (
          <li key={item.id} className="flex items-center gap-2.5 py-1.5 pl-1.5 rounded-lg hover:bg-white/[0.03]">
            <span className="text-[11px] font-mono text-[#a7a7a7] w-4 text-right shrink-0">{index + 1}</span>
            <TrackImage src={item.track.thumbnail} seed={item.track.title} alt="" className="w-9 h-9 rounded object-cover shrink-0" />
            <span className="min-w-0 flex-1">
              <span className="block text-xs font-bold text-white truncate" title={item.track.title}>
                {item.track.title}
              </span>
              <span className="block text-[11px] text-[#a7a7a7] truncate">
                {item.track.artist}
                {adderName ? (isSelf ? " · added by you" : ` · added by ${adderName}`) : ""}
              </span>
            </span>
            {/* One menu instead of three buttons leaves the title room in a narrow sidebar. */}
            <TrackMenu
              track={item.track}
              queueActions={false}
              className="shrink-0"
              extraItems={
                canEdit
                  ? [
                      index > 0 && { label: "Move up", run: () => player.moveInQueue(item.id, index - 1) },
                      index < queue.length - 1 && { label: "Move down", run: () => player.moveInQueue(item.id, index + 1) },
                      { label: "Remove from queue", run: () => player.removeFromQueue(item.id) },
                    ].filter(Boolean)
                  : []
              }
            />
          </li>
        );
      })}
    </ol>
  );
}

export default QueueList;
