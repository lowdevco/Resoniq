// Vercel function: full HTML for crawlers on /artist/:id and /album/:id.
// vercel.json only routes crawler user-agents here; people get the normal app.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { albumPage, artistPage, renderHtml } from "../seo/render.js";

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const KINDS = { artist: artistPage, album: albumPage };
const TIMEOUT_MS = 9000; // a sleeping free-tier backend can be slow; crawlers wait
const TEMPLATE_TIMEOUT_MS = 5000;

let template;

async function loadTemplate() {
  if (template) return template;
  try {
    template = await readFile(path.join(process.cwd(), "dist", "index.html"), "utf8");
  } catch {
    const host = process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL;
    if (!host) throw new Error("missing template host");
    const response = await fetch(`https://${host}/index.html`, {
      signal: AbortSignal.timeout(TEMPLATE_TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`template ${response.status}`);
    template = await response.text();
  }
  return template;
}

function notFoundHtml(html) {
  return html
    .replace(/<link\s+rel="canonical"[^>]*>\s*/i, "")
    .replace(/<meta\s+name="robots"[^>]*>/i, () => '<meta name="robots" content="noindex, follow" />');
}

function isValidPayload(kind, data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return false;
  return kind === "artist" ? typeof data.name === "string" : typeof data.title === "string";
}

function sendUnavailable(res, body) {
  res.statusCode = 503;
  res.setHeader("Retry-After", "120");
  res.setHeader("Cache-Control", "no-store");
  return res.end(body);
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
    return sendUnavailable(res, "Temporarily unavailable");
  }

  if (!KINDS[kind] || !ID.test(id)) {
    res.statusCode = 404;
    res.setHeader("Cache-Control", "public, max-age=300");
    return res.end(notFoundHtml(html));
  }

  if (!/^https?:\/\//i.test(api)) {
    return sendUnavailable(res, html);
  }

  try {
    const response = await fetch(`${api}/music/${kind}/${encodeURIComponent(id)}`, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.status === 404 || response.status === 400) {
      res.statusCode = 404;
      res.setHeader("Cache-Control", "public, max-age=300");
      return res.end(notFoundHtml(html));
    }
    if (!response.ok) throw new Error(`backend ${response.status}`);
    const data = await response.json();
    if (!isValidPayload(kind, data)) throw new Error("invalid payload");
    const page = KINDS[kind](data, id);
    res.statusCode = 200;
    res.setHeader("Cache-Control", "public, max-age=0, s-maxage=86400, stale-while-revalidate=604800");
    return res.end(renderHtml(html, page));
  } catch {
    // Backend asleep or down: ask the crawler to come back rather than index an empty page.
    return sendUnavailable(res, html);
  }
}
