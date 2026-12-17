import { API_BASE_URL } from "./config";

const SESSION_HEADER = "X-Session-Key";
const SESSION_STORAGE_KEY = "resoniq-session";

// Safari and strict tracking protection drop the backend's cross-site cookie,
// so the session key also travels in a header and lives in localStorage.
export function getSessionKey() {
  try {
    return localStorage.getItem(SESSION_STORAGE_KEY);
  } catch {
    return null;
  }
}

function saveSessionKey(key) {
  try {
    if (key) localStorage.setItem(SESSION_STORAGE_KEY, key);
  } catch {
    // Storage disabled: fall back to the cookie alone.
  }
}

export async function apiFetch(endpoint, options = {}) {
  let url = endpoint.startsWith("http") ? endpoint : `${API_BASE_URL}${endpoint}`;

  if (!endpoint.startsWith("http")) {
    const parts = url.split("://");
    if (parts.length === 2) {
      url = parts[0] + "://" + parts[1].replace(/\/+/g, "/");
    }
  }

  const headers = new Headers(options.headers);
  const sessionKey = getSessionKey();
  if (sessionKey) headers.set(SESSION_HEADER, sessionKey);

  const response = await fetch(url, { ...options, headers, credentials: "include" });
  saveSessionKey(response.headers.get(SESSION_HEADER));
  return response;
}
