const NAME_KEY = "resoniq-name";
export const MAX_NAME_LENGTH = 32;

export function getDisplayName() {
  try {
    const saved = localStorage.getItem(NAME_KEY);
    if (saved) return saved;
    const name = `Guest ${Math.floor(1000 + Math.random() * 9000)}`;
    localStorage.setItem(NAME_KEY, name);
    return name;
  } catch {
    return "Guest";
  }
}

export function saveDisplayName(name) {
  const clean = name.replace(/\s+/g, " ").trim().slice(0, MAX_NAME_LENGTH);
  if (!clean) return getDisplayName();
  try {
    localStorage.setItem(NAME_KEY, clean);
  } catch {
    // Storage disabled: the name lasts for this visit only.
  }
  return clean;
}
