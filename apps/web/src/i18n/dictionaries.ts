/**
 * All three languages' messages. Server code and tests only: client components import
 * ./config and receive their messages from the server (see I18nProvider).
 */
import enBase from "./en.json";
import answer from "./features/answer.json";
import counter from "./features/counter.json";
import editor from "./features/editor.json";
import feedback from "./features/feedback.json";
import insights from "./features/insights.json";
import journey from "./features/journey.json";
import letter from "./features/letter.json";
import officer from "./features/officer.json";
import voice from "./features/voice.json";
import siBase from "./si.json";
import taBase from "./ta.json";
import { format, lookup, OFFICER_NAMESPACES, type Lang, type OfficerNamespace } from "./config";

export * from "./config";

// Each M3+ feature keeps its strings for all three languages in one file
// (src/i18n/features/<namespace>.json), so features can grow without touching each other.
const features = { answer, counter, editor, feedback, insights, journey, letter, officer, voice };
type Features = { [K in keyof typeof features]: (typeof features)[K]["en"] };

function withFeatures<T extends object>(base: T, lang: Lang): T & Features {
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

export function translate(lang: Lang, key: MessageKey, vars?: Record<string, string | number>): string {
  return format(lookup(dictionaries[lang], key), vars);
}

/** Messages a citizen page needs: everything except the officer console's namespaces. */
export type CitizenMessages = Omit<Dictionary, OfficerNamespace>;
export type OfficerMessages = Pick<Dictionary, OfficerNamespace>;

export function citizenMessages(lang: Lang): CitizenMessages {
  const out: Record<string, unknown> = { ...dictionaries[lang] };
  for (const ns of OFFICER_NAMESPACES) delete out[ns];
  return out as CitizenMessages;
}

export function officerMessages(lang: Lang): OfficerMessages {
  const d = dictionaries[lang];
  return Object.fromEntries(OFFICER_NAMESPACES.map((ns) => [ns, d[ns]])) as OfficerMessages;
}
