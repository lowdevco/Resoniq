// Vercel function: full HTML for crawlers on /artist/:id and /album/:id.
// vercel.json only routes crawler user-agents here; people get the normal app.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { albumPage, artistPage, renderHtml } from "../seo/render.js";

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const KINDS = { artist: artistPage, album: albumPage };
const TIMEOUT_MS = 9000; // a sleeping free-tier backend can be slow; crawlers wait

let template;

async function loadTemplate() {
  if (template) return template;
  try {
    template = await readFile(path.join(process.cwd(), "dist", "index.html"), "utf8");
  } catch {
    const host = process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL;
    const response = await fetch(`https://${host}/index.html`);
    if (!response.ok) throw new Error(`template ${response.status}`);
    template = await response.text();
  }
  return template;
}

export default async function handler(req, res) {
  const params = new URL(req.url, "http://localhost").searchParams;
  const kind = params.get("kind");
  const id = params.get("id") || "";
  const api = (process.env.API_BASE_URL || process.env.VITE_API_BASE_URL || "").replace(/\/+$/, "");
  res.setHeader("Content-Type", "text/html; charset=utf-8");

  let html;
  try {
    html = await loadTemplate();
  } catch {
    res.statusCode = 503;
    res.setHeader("Retry-After", "120");
    return res.end("Temporarily unavailable");
  }

  if (!KINDS[kind] || !ID.test(id) || !api) {
    res.statusCode = 404;
    return res.end(html);
  }

  try {
    const response = await fetch(`${api}/music/${kind}/${id}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (response.status === 404 || response.status === 400) {
      res.statusCode = 404;
      return res.end(html);
    }
    if (!response.ok) throw new Error(`backend ${response.status}`);
    const page = KINDS[kind](await response.json(), id);
    res.statusCode = 200;
    res.setHeader("Cache-Control", "public, max-age=0, s-maxage=86400, stale-while-revalidate=604800");
    return res.end(renderHtml(html, page));
  } catch {
    // Backend asleep or down: ask the crawler to come back rather than index an empty page.
    res.statusCode = 503;
    res.setHeader("Retry-After", "120");
    res.setHeader("Cache-Control", "no-store");
    return res.end(html);
  }
}
