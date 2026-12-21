import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { FaSearch, FaTimes } from "react-icons/fa";
import { apiFetch } from "../api";
import { useLibrary } from "../lib/library";
import { usePlayer } from "./player/PlayerContext";
import TrackImage from "./player/TrackImage";

const DEBOUNCE_MS = 180;
const LOCAL_LIMIT = 3;

function localMatches(library, query) {
  const q = query.toLowerCase();
  const seen = new Set();
  return [...library.liked, ...library.recent]
    .filter((t) => {
      if (seen.has(t.videoId)) return false;
      seen.add(t.videoId);
      return `${t.title} ${t.artist}`.toLowerCase().includes(q);
    })
    .slice(0, LOCAL_LIMIT);
}

function Highlight({ text, query }) {
  // Like YouTube Music: what you typed stays plain, the completion is bold.
  if (!text.toLowerCase().startsWith(query.toLowerCase())) return <span className="font-bold">{text}</span>;
  return (
    <>
      <span className="text-[#b3b3b3]">{text.slice(0, query.length)}</span>
      <span className="font-bold">{text.slice(query.length)}</span>
    </>
  );
}

/** Header search with suggestions. WAI-ARIA combobox (list autocomplete) pattern. */
function SearchBox({ base, enabled }) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const library = useLibrary();
  const player = usePlayer();
  const [value, setValue] = useState(params.get("q") || "");
  const [suggestions, setSuggestions] = useState([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const listId = useId();
  const inputRef = useRef(null);
  const requestSeq = useRef(0);

  useEffect(() => {
    setValue(params.get("q") || "");
  }, [params]);

  const query = value.trim();
  const songs = useMemo(() => (query.length >= 2 ? localMatches(library, query) : []), [library, query]);

  useEffect(() => {
    if (!enabled || query.length < 2) {
      setSuggestions([]);
      return undefined;
    }
    const seq = ++requestSeq.current;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      apiFetch(`/music/suggest?q=${encodeURIComponent(query)}`, { signal: controller.signal })
        .then((r) => (r.ok ? r.json() : []))
        .then((list) => seq === requestSeq.current && setSuggestions(Array.isArray(list) ? list : []))
        .catch(() => {});
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, enabled]);

  const options = [
    ...songs.map((track) => ({ kind: "song", key: `song-${track.videoId}`, track })),
    ...suggestions.map((text) => ({ kind: "text", key: `text-${text}`, text })),
  ];
  const expanded = open && options.length > 0;
  const optionId = (i) => `${listId}-opt-${i}`;

  useEffect(() => setActive(-1), [query, suggestions.length, songs.length]);

  const search = (text) => {
    const q = text.trim();
    setOpen(false);
    navigate(q ? `${base}/?q=${encodeURIComponent(q)}` : base || "/");
  };

  const choose = (option) => {
    if (option.kind === "song") {
      setOpen(false);
      player.play(option.track, songs);
      return;
    }
    setValue(option.text);
    search(option.text);
  };

  const onKeyDown = (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!expanded) {
        setOpen(true);
        return;
      }
      // Wraps through -1 ("back to what you typed"), like browser address bars.
      const last = options.length - 1;
      setActive((i) => (e.key === "ArrowDown" ? (i >= last ? -1 : i + 1) : i <= -1 ? last : i - 1));
    } else if (e.key === "Escape") {
      if (expanded) {
        e.preventDefault();
        setOpen(false);
      } else if (value) {
        e.preventDefault();
        setValue("");
      }
    } else if (e.key === "Enter" && expanded && active >= 0) {
      e.preventDefault();
      choose(options[active]);
    }
  };

  return (
    <form
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        search(value);
      }}
      className="flex-1 min-w-0 max-w-lg relative group"
    >
      <label htmlFor="song-search" className="sr-only">Search songs and artists</label>
      <span className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none text-[#b3b3b3] group-focus-within:text-brand-text transition-colors">
        <FaSearch aria-hidden />
      </span>
      <input
        ref={inputRef}
        id="song-search"
        type="search"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={listId}
        aria-activedescendant={expanded && active >= 0 ? optionId(active) : undefined}
        enterKeyHint="search"
        autoComplete="off"
        spellCheck={false}
        value={value}
        onChange={(e) => {
          setValue(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={onKeyDown}
        placeholder="Search songs, artists…"
        className="w-full bg-[#1a1a1a] hover:bg-[#222222] focus:bg-[#222222] border border-white/[0.05] focus:border-brand/50 rounded-full py-2.5 sm:py-3 pl-11 pr-10 text-sm text-white placeholder-[#a7a7a7] transition-all duration-200 shadow-inner [&::-webkit-search-cancel-button]:hidden"
      />
      {value && (
        <button
          type="button"
          onClick={() => {
            setValue("");
            inputRef.current?.focus();
          }}
          className="absolute inset-y-0 right-0 pr-4 pl-2 flex items-center text-[#b3b3b3] hover:text-white"
          aria-label="Clear search"
        >
          <FaTimes aria-hidden className="text-sm" />
        </button>
      )}

      <ul
        id={listId}
        role="listbox"
        aria-label="Search suggestions"
        hidden={!expanded}
        onMouseDown={(e) => e.preventDefault()}
        className="absolute left-0 right-0 top-full mt-2 max-sm:fixed max-sm:inset-x-2 max-sm:top-[calc(60px+var(--safe-top))] max-sm:mt-0 z-50 bg-[#1c1c1c] border border-white/10 rounded-2xl shadow-2xl py-2 max-h-[70dvh] overflow-y-auto"
      >
        {options.map((option, i) => {
          const isActive = i === active;
          const first = i === 0 || options[i - 1].kind !== option.kind;
          return (
            <React.Fragment key={option.key}>
              {first && (
                <li role="none" aria-hidden className="px-4 pt-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-[#a7a7a7]">
                  {option.kind === "song" ? "From your library" : "Suggestions"}
                </li>
              )}
              <li
                id={optionId(i)}
                role="option"
                aria-selected={isActive}
                onClick={() => choose(option)}
                onMouseEnter={() => setActive(i)}
                className={`flex items-center gap-3 px-4 py-2 cursor-pointer text-sm text-white ${isActive ? "bg-white/10" : ""}`}
              >
                {option.kind === "song" ? (
                  <>
                    <TrackImage src={option.track.thumbnail} alt="" seed={option.track.title} className="w-9 h-9 rounded object-cover shrink-0" />
                    <span className="min-w-0">
                      <span className="block font-bold truncate">{option.track.title}</span>
                      <span className="block text-xs text-[#a7a7a7] truncate">Song · {option.track.artist}</span>
                    </span>
                  </>
                ) : (
                  <>
                    <FaSearch aria-hidden className="text-[#a7a7a7] text-xs shrink-0" />
                    <span className="truncate">
                      <Highlight text={option.text} query={query} />
                    </span>
                  </>
                )}
              </li>
            </React.Fragment>
          );
        })}
      </ul>
      <span className="sr-only" role="status" aria-live="polite">
        {expanded ? `${options.length} suggestion${options.length === 1 ? "" : "s"} available` : ""}
      </span>
    </form>
  );
}

export default SearchBox;
