export function readSessionValue(key, storage) {
  try {
    return JSON.parse((storage || window.sessionStorage).getItem(key));
  } catch {
    return null;
  }
}

export function writeSessionValue(key, value, storage) {
  try {
    const session = storage || window.sessionStorage;
    if (value === null) session.removeItem(key);
    else session.setItem(key, JSON.stringify(value));
  } catch {
    // The server can still recover active interviews and checkouts when storage is disabled.
  }
}

export async function interviewRequest(setup, key, storage) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(setup));
  const fingerprint = Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
  const saved = readSessionValue(key, storage);
  if (saved?.fingerprint === fingerprint && typeof saved.id === "string") return saved.id;
  const id = crypto.randomUUID();
  writeSessionValue(key, { fingerprint, id }, storage);
  return id;
}
