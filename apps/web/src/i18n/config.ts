/**
 * Language settings and the lookup helpers, with no dictionary data.
 *
 * Client components import from here, so the three dictionaries are not bundled into the
 * JavaScript of every page. The server picks one language's messages (see dictionaries.ts)
 * and the browser fetches another from /i18n/<lang> only when the citizen switches.
 */
import type { Dictionary, MessageKey } from "./dictionaries";

export type { Dictionary, MessageKey };

export const LANGS = ["si", "ta", "en"] as const;
export type Lang = (typeof LANGS)[number];
export const DEFAULT_LANG: Lang = "si";
export const LANG_COOKIE = "govnav-lang";
export const TEXT_SCALE_COOKIE = "govnav-text";
export const TEXT_SCALES = ["md", "lg", "xl"] as const;
export type TextScale = (typeof TEXT_SCALES)[number];

/** Feature namespaces only the officer console uses; citizen pages are sent without them. */
export const OFFICER_NAMESPACES = ["counter", "editor", "insights", "officer"] as const;
export type OfficerNamespace = (typeof OFFICER_NAMESPACES)[number];

/**
 * URL of one language's full messages (served by app/i18n/[lang]/route.ts). The `v` query is
 * a hash of the dictionaries (next.config.ts), so each build's messages have their own URL in
 * the browser cache; the service worker keeps one offline copy per language, whatever `v` is.
 */
export function messagesUrl(lang: Lang): string {
  const v = process.env.NEXT_PUBLIC_I18N_VERSION;
  return v ? `/i18n/${lang}?v=${v}` : `/i18n/${lang}`;
}

export function isLang(v: unknown): v is Lang {
  return typeof v === "string" && (LANGS as readonly string[]).includes(v);
}

export function isTextScale(v: unknown): v is TextScale {
  return typeof v === "string" && (TEXT_SCALES as readonly string[]).includes(v);
}

export function lookup(dict: unknown, key: string): string {
  let node: unknown = dict;
  for (const part of key.split(".")) {
    if (node && typeof node === "object" && part in node) node = (node as Record<string, unknown>)[part];
    else return key;
  }
  return typeof node === "string" ? node : key;
}

export function format(template: string, vars?: Record<string, string | number>): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}
