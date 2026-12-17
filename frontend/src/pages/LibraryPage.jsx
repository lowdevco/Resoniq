import React, { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { FaHeart, FaListUl, FaPlus } from "react-icons/fa";
import TrackList, { PlayAllButton } from "../components/player/TrackList";
import PlaylistCover from "../components/player/PlaylistCover";
import usePageMeta from "../components/Hook/usePageMeta";
import useBasePath from "../components/Hook/useBasePath";
import { clearRecent, createPlaylist, useLibrary } from "../lib/library";

function Section({ id, title, icon, actions, children }) {
  return (
    <section aria-labelledby={id} className="mb-12 scroll-mt-6" id={id.replace("-heading", "")}>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <h2 id={id} className="text-white font-bold text-xl tracking-tight flex items-center gap-2.5">
          {icon} {title}
        </h2>
        <div className="flex items-center gap-3">{actions}</div>
      </div>
      {children}
    </section>
  );
}

function NewPlaylistForm() {
  const [name, setName] = useState("");
  const navigate = useNavigate();
  const base = useBasePath();
  return (
    <form
      className="flex gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        const id = createPlaylist(name);
        setName("");
        navigate(`${base}/playlist/${id}`);
      }}
    >
      <label htmlFor="new-playlist" className="sr-only">New playlist name</label>
      <input
        id="new-playlist"
        value={name}
        maxLength={60}
        onChange={(e) => setName(e.target.value)}
        placeholder="New playlist name"
        className="bg-[#1a1a1a] border border-white/[0.05] focus:border-brand/50 rounded-full px-4 py-2 text-sm text-white w-48 sm:w-60"
      />
      <button type="submit" className="bg-white text-black rounded-full px-4 py-2 text-sm font-bold flex items-center gap-1.5 hover:scale-105 transition">
        <FaPlus aria-hidden className="text-xs" /> Create
      </button>
    </form>
  );
}

const EMPTY = "text-[#a7a7a7] text-sm bg-white/[0.03] rounded-xl p-6";

function LibraryPage() {
  const library = useLibrary();
  const base = useBasePath();
  usePageMeta({ title: "Your library", path: "/library", noindex: true });

  return (
    <div>
      <h1 id="page-title" tabIndex={-1} className="text-3xl sm:text-4xl font-extrabold text-white tracking-tight mb-2 outline-none">
        Your library
      </h1>
      <p className="text-sm text-[#a7a7a7] mb-10">Saved in this browser only.</p>

      <Section
        id="liked-heading"
        title={`Liked songs${library.liked.length ? ` (${library.liked.length})` : ""}`}
        icon={<FaHeart aria-hidden className="text-brand-text" />}
        actions={<PlayAllButton tracks={library.liked} label="Play liked" />}
      >
        {library.liked.length ? (
          <TrackList tracks={library.liked} label="Liked songs" />
        ) : (
          <p className={EMPTY}>Tap the heart on any song to save it here.</p>
        )}
      </Section>

      <Section id="playlists-heading" title="Playlists" icon={<FaListUl aria-hidden className="text-brand-text" />} actions={<NewPlaylistForm />}>
        {library.playlists.length ? (
          <ul className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
            {library.playlists.map((p) => (
              <li key={p.id}>
                <Link
                  to={`${base}/playlist/${p.id}`}
                  className="flex items-center gap-4 p-3 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] transition"
                >
                  <PlaylistCover playlist={p} className="w-14 h-14 rounded-lg shrink-0" />
                  <span className="min-w-0">
                    <span className="block text-white font-bold truncate">{p.name}</span>
                    <span className="block text-xs text-[#a7a7a7]">
                      {p.tracks.length} {p.tracks.length === 1 ? "song" : "songs"}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className={EMPTY}>Create a playlist, or use “Add to new playlist” from any song’s menu.</p>
        )}
      </Section>

      <Section
        id="recent-heading"
        title="Recently played"
        actions={
          library.recent.length > 0 && (
            <button type="button" onClick={clearRecent} className="text-xs font-bold text-[#b3b3b3] hover:text-white hover:underline">
              Clear history
            </button>
          )
        }
      >
        {library.recent.length ? (
          <TrackList tracks={library.recent} label="Recently played" />
        ) : (
          <p className={EMPTY}>Songs you play will show up here.</p>
        )}
      </Section>
    </div>
  );
}

export default LibraryPage;
