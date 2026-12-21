import { describe, expect, test } from "vitest";
import { albumPage, artistPage, escapeHtml, isoDuration, renderHtml, safeJson } from "./render";

const TEMPLATE = `<html><head>
<title>Old</title>
<meta name="description" content="old" />
<link rel="canonical" href="https://resoniq-music.vercel.app/" />
<meta name="robots" content="index, follow" />
<meta property="og:title" content="old" />
<meta property="og:image:width" content="1200" />
<meta property="og:image:height" content="630" />
<meta property="og:image:alt" content="Generic" />
<meta property="og:site_name" content="Resoniq" />
<meta name="twitter:title" content="old" />
</head><body><div id="app"></div></body></html>`;

const ARTIST = {
  name: 'Brandy <script>alert(1)</script>',
  description: "Singer & songwriter",
  thumbnail: "https://img/a.jpg",
  songs: [{ videoId: "v1", title: "The Boy Is Mine", artist: "Brandy", artistId: "UCb", album: "Never Say Never", albumId: "MPRa", duration: "4:54" }],
  albums: [{ id: "MPRa", title: "Never Say Never", year: "1998" }],
  singles: [],
};

describe("escaping", () => {
  test("HTML and script-breaking JSON are neutralised", () => {
    expect(escapeHtml(`<a href="x">'&`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;");
    expect(safeJson({ x: "</script><b>" })).not.toContain("</script>");
  });

  test("hostile artist data can't inject markup", () => {
    const html = renderHtml(TEMPLATE, artistPage(ARTIST, "UCb"));
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("Brandy &lt;script&gt;");
  });
});

describe("artist page", () => {
  const html = renderHtml(TEMPLATE, artistPage(ARTIST, "UCb"));

  test("replaces the generic tags instead of duplicating them", () => {
    expect(html.match(/<title>/g)).toHaveLength(1);
    expect(html.match(/name="description"/g)).toHaveLength(1);
    expect(html.match(/rel="canonical"/g)).toHaveLength(1);
    expect(html.match(/property="og:title"/g)).toHaveLength(1);
    expect(html).not.toContain('property="og:image:width"');
    expect(html).not.toContain('property="og:image:height"');
    expect(html).toContain('property="og:image:alt" content="Brandy');
    expect(html).toContain('property="og:site_name"'); // untouched
    expect(html).toContain('<link rel="canonical" href="https://resoniq-music.vercel.app/artist/UCb" />');
  });

  test("has readable content with crawlable links", () => {
    expect(html).toContain('<div id="app"><main>');
    expect(html).toContain('<a href="/album/MPRa">Never Say Never</a>');
    expect(html).toContain("Popular songs");
  });

  test("has schema.org music data", () => {
    const json = JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)[1]);
    expect(json["@type"]).toBe("MusicGroup");
    expect(json.track[0]).toMatchObject({ "@type": "MusicRecording", name: "The Boy Is Mine", duration: "PT4M54S" });
    expect(json.album[0].url).toBe("https://resoniq-music.vercel.app/album/MPRa");
  });
});

test("album page", () => {
  const page = albumPage({ title: "Afro", artist: "Brandy", artistId: "UCb", year: "2004", tracks: [ARTIST.songs[0]] }, "MPRa");
  expect(page.title).toBe("Afro by Brandy · Resoniq");
  expect(page.jsonLd).toMatchObject({ "@type": "MusicAlbum", numTracks: 1, datePublished: "2004" });
  expect(renderHtml(TEMPLATE, page)).toContain('<a href="/artist/UCb">Brandy</a>');
});

test("preserves dollar signs and rejects unsafe image URLs", () => {
  const html = renderHtml(
    TEMPLATE,
    artistPage({ name: "Joey Bada$$ A$'B", description: "$& test", thumbnail: "javascript:alert(1)", songs: [], albums: [] }, "UC1")
  );
  expect(html).toContain("<h1>Joey Bada$$ A$&#39;B</h1>");
  expect(html.match(/<\/html>/g)).toHaveLength(1);
  expect(html).toContain('property="og:image" content="https://resoniq-music.vercel.app/og-image.png"');
});

test("durations become ISO 8601", () => {
  expect(isoDuration("3:05")).toBe("PT3M5S");
  expect(isoDuration("1:02:03")).toBe("PT1H2M3S");
  expect(isoDuration("45")).toBeUndefined();
  expect(isoDuration("1:2:3:4")).toBeUndefined();
  expect(isoDuration(null)).toBeUndefined();
  expect(isoDuration("live")).toBeUndefined();
});
