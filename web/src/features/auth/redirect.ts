/**
 * Pure helpers for the sign-in flow (D-01): `?next=` sanitising, and the short-lived "where to go
 * after the emailed link" memory. No React, no alias imports, so `node --test` can load this file.
 */

/**
 * Returns `next` only if it is a same-origin relative path (starts with a single "/"), else null.
 * Rejects protocol-relative ("//evil.com"), backslash tricks ("/\evil.com"), control characters,
 * absolute URLs, and anything that resolves to another origin.
 */
export function safeNext(next: string | null | undefined): string | null {
  if (!next || !next.startsWith("/") || next.startsWith("//")) return null;
  if (next.includes("\\") || /[\u0000-\u001f\u007f]/.test(next)) return null;
  try {
    const base = "http://forte.invalid";
    const url = new URL(next, base);
    if (url.origin !== base) return null;
  } catch {
    return null;
  }
  return next;
}

/** "/login" or "/login?next=%2Fme%2Fhours". Drops an unsafe `next`. */
export function loginHref(next?: string | null): string {
  const safe = safeNext(next);
  return safe ? `/login?next=${encodeURIComponent(safe)}` : "/login";
}

const NEXT_KEY = "forte:next";
export const NEXT_TTL_MS = 30 * 60 * 1000;

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function browserStorage(): StorageLike | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

/**
 * The emailed link is always `/auth/verify?token=...` (the API doesn't know about `next`), so the
 * login page remembers `next` in this browser. Best effort: it works when the link is opened in the
 * same browser, and quietly does nothing otherwise.
 */
export function rememberNext(next: string | null, now = Date.now(), storage = browserStorage()): void {
  try {
    if (!storage) return;
    const safe = safeNext(next);
    if (safe) storage.setItem(NEXT_KEY, JSON.stringify({ next: safe, at: now }));
    else storage.removeItem(NEXT_KEY);
  } catch {
    /* storage blocked: fall back to the role's home screen */
  }
}

/** Reads and clears the remembered `next`. Returns null if absent, expired or unsafe. */
export function takeRememberedNext(now = Date.now(), storage = browserStorage()): string | null {
  try {
    if (!storage) return null;
    const raw = storage.getItem(NEXT_KEY);
    storage.removeItem(NEXT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { next?: unknown; at?: unknown };
    if (typeof parsed.at !== "number" || now - parsed.at > NEXT_TTL_MS) return null;
    return safeNext(typeof parsed.next === "string" ? parsed.next : null);
  } catch {
    return null;
  }
}
