const STORAGE_KEY = "audio-morph-youtube-cookies";
export const YOUTUBE_AUTH_EVENT = "audio-morph:youtube-auth-required";

export class YoutubeAuthRequiredError extends Error {
  constructor(message: string, readonly hadCookies: boolean) {
    super(message);
    this.name = "YoutubeAuthRequiredError";
  }
}

/** Latest expiry (unix seconds) in a cookies.txt export; 0 when only session cookies exist. */
function latestExpiry(cookieText: string): number {
  let latest = 0;
  for (const line of cookieText.split(/\r?\n/)) {
    const fields = line.split("\t");
    if (fields.length !== 7) continue;
    const expiry = Number(fields[4]);
    if (Number.isFinite(expiry) && expiry > latest) latest = expiry;
  }
  return latest;
}

export function looksLikeCookieFile(cookieText: string): boolean {
  return cookieText
    .split(/\r?\n/)
    .some((line) => line.split("\t").length === 7 && /(youtube|google)\.com/.test(line));
}

/** Stored cookies, or null when none are saved or every cookie in them has expired. */
export function getStoredYoutubeCookies(): string | null {
  if (typeof window === "undefined") return null;
  const stored = window.localStorage.getItem(STORAGE_KEY);
  if (!stored) return null;
  const expiry = latestExpiry(stored);
  if (expiry > 0 && expiry * 1000 < Date.now()) {
    window.localStorage.removeItem(STORAGE_KEY);
    return null;
  }
  return stored;
}

export function saveYoutubeCookies(cookieText: string) {
  window.localStorage.setItem(STORAGE_KEY, cookieText.trim());
}

export function clearYoutubeCookies() {
  window.localStorage.removeItem(STORAGE_KEY);
}
