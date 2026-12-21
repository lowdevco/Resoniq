import React, { useState } from "react";
import Avatar from "boring-avatars";

// Hand-picked palettes that sit well on Resoniq's dark UI. A song always gets the same one.
const PALETTES = [
  ["#0070f3", "#00c2ff", "#7928ca", "#ff0080", "#0b1d3a"],
  ["#ff4d6d", "#ff9e00", "#ffd60a", "#7b2cbf", "#240046"],
  ["#06d6a0", "#118ab2", "#073b4c", "#ffd166", "#ef476f"],
  ["#f72585", "#b5179e", "#7209b7", "#4361ee", "#4cc9f0"],
  ["#ff7b00", "#ff4800", "#ff0054", "#9e0059", "#390099"],
  ["#2ec4b6", "#cbf3f0", "#ffbf69", "#ff9f1c", "#14213d"],
];

function hash(text) {
  let h = 0;
  for (const ch of text) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return h;
}

/**
 * Cover art that never shows a broken image: lazy-loads, fades in over a
 * skeleton, and falls back to generated gradient art seeded by the song.
 */
function TrackImage({ src, alt = "", seed, className = "", ...rest }) {
  const [failedSrc, setFailedSrc] = useState(null);
  const [loadedSrc, setLoadedSrc] = useState(null);
  const name = seed || alt || src || "Resoniq";

  if (!src || failedSrc === src) {
    const cover = className.includes("object-cover");
    const top = className.includes("object-top");
    return (
      <span role={alt ? "img" : undefined} aria-label={alt || undefined} aria-hidden={alt ? undefined : true} className={`block overflow-hidden ${className}`}>
        <Avatar
          variant="marble"
          name={name}
          colors={PALETTES[hash(name) % PALETTES.length]}
          square
          size="100%"
          preserveAspectRatio={cover ? (top ? "xMidYMin slice" : "xMidYMid slice") : undefined}
          className="w-full h-full block"
        />
      </span>
    );
  }

  return (
    <img
      {...rest}
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onLoad={() => setLoadedSrc(src)}
      onError={() => setFailedSrc(src)}
      className={`${className} bg-white/[0.06] transition-opacity duration-300 ${loadedSrc === src ? "opacity-100" : "opacity-0"}`}
    />
  );
}

export default TrackImage;
