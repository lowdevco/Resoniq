import { useEffect } from "react";

const SITE = "Resoniq";
const ORIGIN = "https://resoniq-music.vercel.app";
export const DEFAULT_DESCRIPTION =
  "Stream music free and listen together in real time. Search songs, explore artists and albums, read lyrics, and start a listening party with friends on Resoniq.";

function setMeta(selector, attr, value) {
  let el = document.head.querySelector(selector);
  if (!el) {
    el = document.createElement(selector.startsWith("link") ? "link" : "meta");
    const [, key, name] = selector.match(/\[(\w+(?::\w+)?)="([^"]+)"\]/);
    el.setAttribute(key, name);
    document.head.appendChild(el);
  }
  el.setAttribute(attr, value);
}

/** Per-page <title>, description, canonical URL, social tags and robots. */
export default function usePageMeta({ title, description = DEFAULT_DESCRIPTION, path, image, noindex = false, jsonLd = null }) {
  useEffect(() => {
    const fullTitle = title ? `${title} · ${SITE}` : `${SITE} — Listen Together. Feel Everything.`;
    document.title = fullTitle;
    const desc = description.length > 160 ? `${description.slice(0, 157).trimEnd()}…` : description;
    setMeta('meta[name="description"]', "content", desc);
    setMeta('meta[property="og:title"]', "content", fullTitle);
    setMeta('meta[property="og:description"]', "content", desc);
    setMeta('meta[name="twitter:title"]', "content", fullTitle);
    setMeta('meta[name="twitter:description"]', "content", desc);
    setMeta('meta[name="robots"]', "content", noindex ? "noindex, follow" : "index, follow");
    if (image) {
      setMeta('meta[property="og:image"]', "content", image);
      setMeta('meta[name="twitter:image"]', "content", image);
    }
    if (path != null) {
      const url = `${ORIGIN}${path}`;
      setMeta('link[rel="canonical"]', "href", url);
      setMeta('meta[property="og:url"]', "content", url);
    }
  }, [title, description, path, image, noindex]);

  // Page-specific schema.org data (artist, album). Removed when the page goes away.
  const json = jsonLd ? JSON.stringify(jsonLd) : "";
  useEffect(() => {
    if (!json) return undefined;
    const script = document.createElement("script");
    script.type = "application/ld+json";
    script.id = "page-jsonld";
    script.textContent = json;
    document.getElementById("page-jsonld")?.remove();
    document.head.appendChild(script);
    return () => script.remove();
  }, [json]);
}
