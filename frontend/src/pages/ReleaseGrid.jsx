import React from "react";
import { Link } from "react-router-dom";
import TrackImage from "../components/player/TrackImage";
import useBasePath from "../components/Hook/useBasePath";

function ReleaseGrid({ id, title, releases }) {
  const base = useBasePath();
  if (!releases?.length) return null;
  return (
    <section aria-labelledby={id} className="mt-10">
      <h2 id={id} className="text-white font-bold text-xl tracking-tight mb-4">{title}</h2>
      <ul className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6 gap-4">
        {releases.map((r) => (
          <li key={r.id}>
            <Link to={`${base}/album/${encodeURIComponent(r.id)}`} className="group block p-3 rounded-xl hover:bg-white/[0.04] focus-visible:bg-white/[0.04] transition">
              <TrackImage src={r.thumbnail} seed={r.title} alt="" className="w-full aspect-square object-cover rounded-md mb-3 shadow-lg" />
              <span className="block text-sm font-bold text-white truncate group-hover:underline">{r.title}</span>
              {r.year && <span className="block text-xs text-[#a7a7a7]">{r.year}</span>}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default ReleaseGrid;
