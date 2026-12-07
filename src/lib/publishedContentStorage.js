// Last known published course content, kept in localStorage so the app can
// show a course instantly on the next visit while it refreshes in the
// background. This is public course data, not user data.

const KEY_PREFIX = 's2s:published-content:v1:';

function getStorage() {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

function isValidItems(items) {
  return Array.isArray(items) && items.length > 0 &&
    items.every(item => item && typeof item === 'object' && item.id != null && typeof item.character === 'string');
}

export function readStoredCourse(courseId) {
  const storage = getStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(KEY_PREFIX + courseId);
    if (!raw) return null;
    const saved = JSON.parse(raw);
    if (!saved || !isValidItems(saved.items)) return null;
    return { items: saved.items, version: saved.version ?? null };
  } catch {
    return null;
  }
}

export function writeStoredCourse(courseId, { items, version }) {
  const storage = getStorage();
  if (!storage || !isValidItems(items)) return;
  try {
    storage.setItem(KEY_PREFIX + courseId, JSON.stringify({ items, version, savedAt: Date.now() }));
  } catch {
    // Storage full or blocked: the app still works, it just loads from the network next time.
  }
}

export function clearStoredCourse(courseId) {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.removeItem(KEY_PREFIX + courseId);
  } catch {
    // Ignore: nothing to clean up.
  }
}
