import { readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { format, lookup, type Lang } from "../src/i18n/config";

// The app imports its JSON dictionaries through the bundler; Node's ESM loader would want
// import attributes, so the test reads the same files with require and merges them the
// same way src/i18n/dictionaries.ts does (base file + one namespace per feature file).
const require = createRequire(import.meta.url);
const FEATURES = readdirSync(new URL("../src/i18n/features/", import.meta.url)).filter((f) => f.endsWith(".json"));

function load(lang: Lang): Record<string, unknown> {
  const dict: Record<string, unknown> = { ...require(`../src/i18n/${lang}.json`) };
  for (const file of FEATURES) {
    dict[file.replace(/\.json$/, "")] = (require(`../src/i18n/features/${file}`) as Record<Lang, unknown>)[lang];
  }
  return dict;
}

const dictionaries: Record<Lang, Record<string, unknown>> = { en: load("en"), si: load("si"), ta: load("ta") };

/** The interface text for `key` in `lang`, from the dictionaries the app ships. */
export function t(lang: Lang, key: string, vars?: Record<string, string | number>): string {
  const text = lookup(dictionaries[lang], key);
  if (text === key) throw new Error(`No ${lang} message for ${key}`);
  return format(text, vars);
}
