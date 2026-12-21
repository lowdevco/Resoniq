import { API_BASE_URL } from "./config";

const SESSION_HEADER = "X-Session-Key";
const SESSION_STORAGE_KEY = "resoniq-session";
const DEFAULT_TIMEOUT_MS = 20000;

// In-memory fallback when localStorage is unavailable (e.g. strict private browsing).
let memorySessionKey = null;

// Safari and strict tracking protection drop the backend's cross-site cookie,
// so the session key also travels in a header and lives in localStorage.
export function getSessionKey() {
  try {
    return localStorage.getItem(SESSION_STORAGE_KEY);
  } catch {
    return memorySessionKey;
  }
}

function saveSessionKey(key) {
  if (!key) return;
  try {
    localStorage.setItem(SESSION_STORAGE_KEY, key);
    memorySessionKey = null;
  } catch {
    memorySessionKey = key;
  }
}

function buildUrl(endpoint) {
  if (endpoint.startsWith("http")) return endpoint;
  const url = `${API_BASE_URL}${endpoint}`;
  const schemeEnd = url.indexOf("://");
  if (schemeEnd === -1) return url;
  const rest = url.slice(schemeEnd + 3);
  const queryAt = rest.search(/[?#]/);
  const pathPart = queryAt === -1 ? rest : rest.slice(0, queryAt);
  const tail = queryAt === -1 ? "" : rest.slice(queryAt);
  return `${url.slice(0, schemeEnd + 3)}${pathPart.replace(/\/+/g, "/")}${tail}`;
}

function shouldSendSession(url, explicitAuth) {
  if (typeof explicitAuth === "boolean") return explicitAuth;
  try {
    const { pathname } = new URL(url, API_BASE_URL);
    return !pathname.startsWith("/music/") && pathname !== "/api/health";
  } catch {
    return true;
  }
}

export async function apiFetch(endpoint, options = {}) {
  const { auth, timeoutMs = DEFAULT_TIMEOUT_MS, signal: callerSignal, ...fetchOptions } = options;
  const url = buildUrl(endpoint);
  const headers = new Headers(fetchOptions.headers);
  const sendSession = shouldSendSession(url, auth);

  if (sendSession) {
    const sessionKey = getSessionKey();
    if (sessionKey) headers.set(SESSION_HEADER, sessionKey);
  }

  let controller = null;
  let timeout = null;
  let signal = callerSignal;
  if (!callerSignal && timeoutMs > 0) {
    controller = new AbortController();
    signal = controller.signal;
    timeout = setTimeout(() => controller.abort(new DOMException("Request timed out", "TimeoutError")), timeoutMs);
  }

  try {
    const response = await fetch(url, {
      ...fetchOptions,
      headers,
      signal,
      credentials: sendSession ? "include" : fetchOptions.credentials ?? "omit",
    });
    if (sendSession) saveSessionKey(response.headers.get(SESSION_HEADER));
    return response;
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}
