/**
 * The citizen's path through the app in this tab, so "Back" can say where it goes
 * ("Back to the chat", "Back to the form") and return there with the page as it was.
 * Kept in sessionStorage: this tab only, gone when it closes. Never sent anywhere.
 */
const KEY = "govnav.nav";
const MAX = 30;

function read(): string[] {
  try {
    const raw = sessionStorage.getItem(KEY);
    const list: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function write(list: string[]) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(list.slice(-MAX)));
  } catch {
    /* private mode or storage full: Back falls back to the page's parent */
  }
}

/** Record a page view. Returning to the page before the current one is a step back, not a new visit. */
export function recordVisit(path: string) {
  const list = read();
  if (list.at(-1) === path) return;
  if (list.at(-2) === path) {
    list.pop();
  } else {
    list.push(path);
  }
  write(list);
}

const pathOf = (path: string) => path.split(/[?#]/)[0] ?? path;

/** The page the citizen came to ``current`` (a pathname) from, if it was inside this app. */
export function previousPage(current: string): string | null {
  const list = read();
  const here = pathOf(current);
  // The shell records the current page after it renders, so the list may or may not end
  // with it yet; query strings (?form=…) do not make it a different page.
  const last = list.at(-1);
  const prev = last !== undefined && pathOf(last) === here ? list.at(-2) : last;
  return prev && pathOf(prev) !== here ? prev : null;
}

export type PageKind =
  | "chat"
  | "home"
  | "procedures"
  | "service"
  | "form"
  | "letter"
  | "pack"
  | "offices"
  | "office"
  | "requests"
  | "profile";

/** What kind of page a path is, for "Back to …" labels. */
export function pageKind(path: string): PageKind | null {
  const p = path.split(/[?#]/)[0]?.replace(/\/+$/, "") || "/";
  if (p === "/") return "home";
  if (p === "/ask") return "chat";
  if (p === "/procedures") return "procedures";
  if (p.startsWith("/procedures/")) return "service";
  if (p.startsWith("/forms/")) return "form";
  if (p.startsWith("/letters/")) return "letter";
  if (p.startsWith("/visit-pack/")) return "pack";
  if (p === "/offices") return "offices";
  if (p.startsWith("/offices/")) return "office";
  if (p === "/requests") return "requests";
  if (p === "/profile") return "profile";
  return null;
}

/** A same-app path from a ?next= parameter, or null (never another site). */
export function safeNext(next: string | string[] | undefined | null): string | null {
  if (typeof next !== "string" || !next.startsWith("/") || next.startsWith("//") || next.includes("\\")) return null;
  return pageKind(next) ? next : null;
}
