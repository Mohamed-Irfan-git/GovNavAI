import enBase from "./en.json";
import answer from "./features/answer.json";
import counter from "./features/counter.json";
import editor from "./features/editor.json";
import feedback from "./features/feedback.json";
import insights from "./features/insights.json";
import officer from "./features/officer.json";
import voice from "./features/voice.json";
import siBase from "./si.json";
import taBase from "./ta.json";

export const LANGS = ["si", "ta", "en"] as const;
export type Lang = (typeof LANGS)[number];
export const DEFAULT_LANG: Lang = "si";
export const LANG_COOKIE = "govnav-lang";
export const TEXT_SCALE_COOKIE = "govnav-text";
export const TEXT_SCALES = ["md", "lg", "xl"] as const;
export type TextScale = (typeof TEXT_SCALES)[number];

// Each M3+ feature keeps its strings for all three languages in one file
// (src/i18n/features/<namespace>.json), so features can grow without touching each other.
const features = { answer, counter, editor, feedback, insights, officer, voice };
type Features = { [K in keyof typeof features]: (typeof features)[K]["en"] };

function withFeatures<T extends object>(base: T, lang: "en" | "si" | "ta"): T & Features {
  const merged = { ...base } as T & Features;
  for (const [ns, byLang] of Object.entries(features)) {
    (merged as Record<string, unknown>)[ns] = byLang[lang];
  }
  return merged;
}

const en = withFeatures(enBase, "en");
export type Dictionary = typeof en;
export const dictionaries: Record<Lang, Dictionary> = {
  en,
  si: withFeatures(siBase, "si"),
  ta: withFeatures(taBase, "ta"),
};

// "home.title" | "chat.office" | … derived from en.json, so a typo is a type error.
type Leaves<T, P extends string = ""> = {
  [K in keyof T & string]: T[K] extends string ? `${P}${K}` : Leaves<T[K], `${P}${K}.`>;
}[keyof T & string];
export type MessageKey = Leaves<Dictionary>;

export function isLang(v: unknown): v is Lang {
  return typeof v === "string" && (LANGS as readonly string[]).includes(v);
}

export function isTextScale(v: unknown): v is TextScale {
  return typeof v === "string" && (TEXT_SCALES as readonly string[]).includes(v);
}

export function lookup(dict: Dictionary, key: string): string {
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

export function translate(lang: Lang, key: MessageKey, vars?: Record<string, string | number>): string {
  return format(lookup(dictionaries[lang], key), vars);
}
