// Server-side HTML for crawlers (search engines, AI crawlers, link previews) that
// don't run JavaScript. Pure functions: template + data in, HTML out.
// Everything from YouTube Music is escaped; nothing here trusts its input.

export const ORIGIN = "https://resoniq-music.vercel.app";
const SITE = "Resoniq";
const DESCRIPTION_LIMIT = 160;

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// JSON inside <script> must not be able to close the tag.
export function safeJson(value) {
  return JSON.stringify(value).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026");
}

function clip(text, limit = DESCRIPTION_LIMIT) {
  const flat = String(text ?? "").replace(/\s+/g, " ").trim();
  return flat.length > limit ? `${flat.slice(0, limit - 1).trimEnd()}…` : flat;
}

const pathId = (id) => encodeURIComponent(id ?? "");

function trackItem(track) {
  const artist = track.artistId
    ? `<a href="/artist/${pathId(track.artistId)}">${escapeHtml(track.artist)}</a>`
    : escapeHtml(track.artist);
  const album = track.albumId ? ` · <a href="/album/${pathId(track.albumId)}">${escapeHtml(track.album)}</a>` : "";
  const duration = track.duration ? ` (${escapeHtml(track.duration)})` : "";
  return `<li>${escapeHtml(track.title)} — ${artist}${album}${duration}</li>`;
}

function recording(track) {
  return {
    "@type": "MusicRecording",
    name: track.title,
    byArtist: track.artist ? { "@type": "MusicGroup", name: track.artist } : undefined,
    duration: isoDuration(track.duration),
    url: `https://music.youtube.com/watch?v=${pathId(track.videoId)}`,
  };
}

export function isoDuration(text) {
  if (!text) return undefined;
  const parts = String(text).trim().split(":").map(Number);
  if ((parts.length !== 2 && parts.length !== 3) || parts.some((n) => !Number.isInteger(n) || n < 0)) return undefined;
  const [h, m, s] = parts.length === 3 ? parts : [0, parts[0], parts[1]];
  return `PT${h ? `${h}H` : ""}${m}M${s}S`;
}

export function artistPage(data, id) {
  const path = `/artist/${pathId(id)}`;
  const description = clip(
    data.description || `Listen to ${data.name}'s top songs and albums free on Resoniq, and play them with friends in a listening party.`
  );
  const releases = [...(data.albums || []), ...(data.singles || [])];
  return {
    path,
    title: `${data.name} — songs, albums & lyrics · ${SITE}`,
    description,
    image: data.thumbnail,
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "MusicGroup",
      name: data.name,
      description,
      image: data.thumbnail || undefined,
      url: `${ORIGIN}${path}`,
      track: (data.songs || []).map(recording),
      album: releases.map((r) => ({ "@type": "MusicAlbum", name: r.title, url: `${ORIGIN}/album/${pathId(r.id)}` })),
    },
    body: `
      <h1>${escapeHtml(data.name)}</h1>
      ${data.description ? `<p>${escapeHtml(clip(data.description, 600))}</p>` : ""}
      ${data.songs?.length ? `<h2>Popular songs</h2><ol>${data.songs.map(trackItem).join("")}</ol>` : ""}
      ${releases.length ? `<h2>Albums and singles</h2><ul>${releases
        .map((r) => `<li><a href="/album/${pathId(r.id)}">${escapeHtml(r.title)}</a>${r.year ? ` (${escapeHtml(r.year)})` : ""}</li>`)
        .join("")}</ul>` : ""}`,
  };
}

export function albumPage(data, id) {
  const path = `/album/${pathId(id)}`;
  const count = data.tracks?.length || 0;
  const description = clip(
    `Listen to ${data.title}${data.year ? ` (${data.year})` : ""} by ${data.artist} free on Resoniq: ${count} songs, lyrics, and listening parties with friends.`
  );
  return {
    path,
    title: `${data.title} by ${data.artist} · ${SITE}`,
    description,
    image: data.thumbnail,
    jsonLd: {
      "@context": "https://schema.org",
      "@type": "MusicAlbum",
      name: data.title,
      description,
      image: data.thumbnail || undefined,
      url: `${ORIGIN}${path}`,
      datePublished: data.year || undefined,
      numTracks: count,
      byArtist: { "@type": "MusicGroup", name: data.artist, url: data.artistId ? `${ORIGIN}/artist/${pathId(data.artistId)}` : undefined },
      track: (data.tracks || []).map(recording),
    },
    body: `
      <h1>${escapeHtml(data.title)}</h1>
      <p>${escapeHtml(data.type || "Album")} by ${
        data.artistId ? `<a href="/artist/${pathId(data.artistId)}">${escapeHtml(data.artist)}</a>` : escapeHtml(data.artist)
      }${data.year ? ` · ${escapeHtml(data.year)}` : ""} · ${count} songs</p>
      ${count ? `<h2>Songs</h2><ol>${data.tracks.map(trackItem).join("")}</ol>` : ""}`,
  };
}

const HEAD_TAGS = [
  /<title>[\s\S]*?<\/title>/i,
  /<meta\s+name="description"[^>]*>/i,
  /<link\s+rel="canonical"[^>]*>/i,
  /<meta\s+name="robots"[^>]*>/i,
  /<meta\s+property="og:(?:url|title|description|image|image:width|image:height|image:alt)"[^>]*>/gi,
  /<meta\s+name="twitter:(?:url|title|description|image)"[^>]*>/gi,
];

function safeImageUrl(value) {
  return typeof value === "string" && /^https?:\/\//i.test(value) ? value : `${ORIGIN}/og-image.png`;
}

/** Swap the page-specific tags in the built index.html and put readable content inside #app. */
export function renderHtml(template, page) {
  const url = `${ORIGIN}${page.path}`;
  let html = HEAD_TAGS.reduce((out, pattern) => out.replace(pattern, ""), template);
  const image = safeImageUrl(page.image);
  const head = [
    `<title>${escapeHtml(page.title)}</title>`,
    `<meta name="description" content="${escapeHtml(page.description)}" />`,
    `<link rel="canonical" href="${escapeHtml(url)}" />`,
    `<meta name="robots" content="index, follow" />`,
    `<meta property="og:url" content="${escapeHtml(url)}" />`,
    `<meta property="og:title" content="${escapeHtml(page.title)}" />`,
    `<meta property="og:description" content="${escapeHtml(page.description)}" />`,
    `<meta property="og:image" content="${escapeHtml(image)}" />`,
    `<meta property="og:image:alt" content="${escapeHtml(page.title)}" />`,
    `<meta name="twitter:url" content="${escapeHtml(url)}" />`,
    `<meta name="twitter:title" content="${escapeHtml(page.title)}" />`,
    `<meta name="twitter:description" content="${escapeHtml(page.description)}" />`,
    `<meta name="twitter:image" content="${escapeHtml(image)}" />`,
    page.jsonLd ? `<script type="application/ld+json">${safeJson(page.jsonLd)}</script>` : "",
  ].join("\n    ");
  // Replacer functions avoid String.replace interpreting $&, $', $$ in artist/song names.
  html = html.replace("</head>", () => `    ${head}\n  </head>`);
  // React replaces #app's contents on start, so people see the app and crawlers see this.
  return html.replace('<div id="app"></div>', () => `<div id="app"><main>${page.body}</main></div>`);
}
