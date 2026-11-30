"use client";

import { LANGS } from "@/i18n/config";
import { useI18n } from "@/components/providers/i18n-provider";
import { cn } from "@/lib/cn";
import { radioGroupKeyDown } from "@/lib/radio-keys";

/** The සිං | த | En switch shown on every screen. */
export function LanguageToggle({ tone = "light" }: { tone?: "light" | "dark" }) {
  const { lang, setLang, t } = useI18n();
  return (
    <div
      role="radiogroup"
      aria-label={t("lang.label")}
      onKeyDown={(e) => radioGroupKeyDown(e, LANGS, lang, setLang)}
      className={cn(
        "inline-flex rounded-full p-0.5",
        tone === "dark" ? "bg-white/10 ring-1 ring-white/20" : "bg-surface-2 ring-1 ring-line",
      )}
    >
      {LANGS.map((l) => {
        const active = l === lang;
        const full = t(`lang.${l}Full` as const);
        return (
          <button
            key={l}
            type="button"
            role="radio"
            aria-checked={active}
            tabIndex={active ? 0 : -1}
            aria-label={full}
            lang={l}
            onClick={() => setLang(l)}
            className={cn(
              "min-h-12 min-w-12 rounded-full px-2 text-sm font-semibold transition-colors",
              active
                ? "bg-gold text-ink shadow-sm"
                : tone === "dark"
                  ? "text-white/85 hover:bg-white/10"
                  : "text-muted hover:bg-white",
            )}
          >
            {t(`lang.${l}` as const)}
          </button>
        );
      })}
    </div>
  );
}
