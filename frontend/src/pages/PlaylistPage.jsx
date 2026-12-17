import React, { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { FaPen, FaTrash } from "react-icons/fa";
import TrackList, { PlayAllButton } from "../components/player/TrackList";
import PlaylistCover from "../components/player/PlaylistCover";
import usePageMeta from "../components/Hook/usePageMeta";
import useBasePath from "../components/Hook/useBasePath";
import { deletePlaylist, moveInPlaylist, removeFromPlaylist, renamePlaylist, useLibrary } from "../lib/library";
import { PageError } from "./PageState";

function PlaylistPage() {
  const { playlistId } = useParams();
  const library = useLibrary();
  const navigate = useNavigate();
  const base = useBasePath();
  const playlist = library.playlists.find((p) => p.id === playlistId);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");

  usePageMeta({ title: playlist ? playlist.name : "Playlist", path: `/playlist/${playlistId}`, noindex: true });

  if (!playlist) return <PageError title="Playlist not found" message="It may have been deleted, or it was made in another browser." />;

  const count = playlist.tracks.length;

  return (
    <article>
      <header className="flex flex-col sm:flex-row sm:items-end gap-6 mb-8">
        <PlaylistCover playlist={playlist} className="w-48 h-48 sm:w-56 sm:h-56 rounded-xl shadow-2xl shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="text-xs font-bold uppercase tracking-widest text-[#b3b3b3]">Playlist</p>
          {editing ? (
            <form
              className="flex gap-2 mt-2"
              onSubmit={(e) => {
                e.preventDefault();
                renamePlaylist(playlist.id, name);
                setEditing(false);
              }}
            >
              <label htmlFor="playlist-name" className="sr-only">Playlist name</label>
              <input
                id="playlist-name"
                autoFocus
                value={name}
                maxLength={60}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => e.key === "Escape" && setEditing(false)}
                className="flex-1 min-w-0 bg-[#1a1a1a] border border-white/10 focus:border-brand/50 rounded-lg px-3 py-2 text-2xl font-bold text-white"
              />
              <button type="submit" className="bg-brand text-white font-bold rounded-lg px-4">Save</button>
            </form>
          ) : (
            <h1 id="page-title" tabIndex={-1} className="text-3xl sm:text-5xl font-extrabold text-white tracking-tight break-words outline-none">
              {playlist.name}
            </h1>
          )}
          <p className="mt-3 text-sm text-[#b3b3b3]">{count} {count === 1 ? "song" : "songs"}</p>
        </div>
      </header>

      <div className="flex items-center gap-3 mb-6">
        <PlayAllButton tracks={playlist.tracks} />
        <button
          type="button"
          onClick={() => {
            setName(playlist.name);
            setEditing(true);
          }}
          className="p-3 rounded-full text-[#b3b3b3] hover:text-white hover:bg-white/10 transition"
          aria-label="Rename playlist"
          title="Rename"
        >
          <FaPen aria-hidden />
        </button>
        <button
          type="button"
          onClick={() => {
            if (window.confirm(`Delete “${playlist.name}”? This can't be undone.`)) {
              deletePlaylist(playlist.id);
              navigate(`${base}/library`);
            }
          }}
          className="p-3 rounded-full text-[#b3b3b3] hover:text-red-400 hover:bg-white/10 transition"
          aria-label="Delete playlist"
          title="Delete"
        >
          <FaTrash aria-hidden />
        </button>
      </div>

      {count ? (
        <TrackList
          tracks={playlist.tracks}
          label={`Songs in ${playlist.name}`}
          extraItems={(track, index) => [
            index > 0 && { label: "Move up", run: () => moveInPlaylist(playlist.id, track.videoId, index - 1) },
            index < count - 1 && { label: "Move down", run: () => moveInPlaylist(playlist.id, track.videoId, index + 1) },
            { label: "Remove from this playlist", run: () => removeFromPlaylist(playlist.id, track.videoId) },
          ].filter(Boolean)}
        />
      ) : (
        <p className="text-[#a7a7a7] text-sm bg-white/[0.03] rounded-xl p-6">
          This playlist is empty. Use a song’s “More options” menu to add it here.
        </p>
      )}
    </article>
  );
}

export default PlaylistPage;
