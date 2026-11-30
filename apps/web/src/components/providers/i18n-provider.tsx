"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  format,
  isLang,
  isTextScale,
  LANG_COOKIE,
  lookup,
  messagesUrl,
  TEXT_SCALE_COOKIE,
  type Lang,
  type MessageKey,
  type TextScale,
} from "@/i18n/config";

/** One language's messages (a whole dictionary, or the citizen part of one). */
export type Messages = Record<string, unknown>;

interface I18nValue {
  lang: Lang;
  /** Switches language; another language's messages are fetched once, then kept. */
  setLang: (lang: Lang) => void;
  t: (key: MessageKey, vars?: Record<string, string | number>) => string;
  textScale: TextScale;
  setTextScale: (scale: TextScale) => void;
  /** The current language's messages (used by I18nExtend). */
  messages: Messages;
}

interface Entry {
  messages: Messages;
  /** False for the citizen-only messages a page starts with (no officer namespaces). */
  full: boolean;
}

const I18nContext = createContext<I18nValue | null>(null);
const YEAR = 60 * 60 * 24 * 365;

function writeCookie(name: string, value: string): void {
  document.cookie = `${name}=${value}; path=/; max-age=${YEAR}; samesite=lax`;
}

/**
 * The server renders the page with one language's messages (initialMessages), so the
 * three dictionaries are not in every page's JavaScript. Switching language fetches that
 * language from /i18n/<lang> (cached by the service worker, so it also works offline
 * once loaded) and keeps the current language until it arrives.
 */
export function I18nProvider({
  initialLang,
  initialMessages,
  initialTextScale,
  children,
}: {
  initialLang: Lang;
  initialMessages: Messages;
  initialTextScale: TextScale;
  children: ReactNode;
}) {
  const [lang, setLangState] = useState<Lang>(initialLang);
  const [catalog, setCatalog] = useState<Partial<Record<Lang, Entry>>>({
    [initialLang]: { messages: initialMessages, full: false },
  });
  const [textScale, setTextScaleState] = useState<TextScale>(initialTextScale);
  const catalogRef = useRef(catalog);
  useEffect(() => {
    catalogRef.current = catalog;
  }, [catalog]);
  /** The language most recently asked for, so a slow fetch cannot override a later choice. */
  const wanted = useRef<Lang>(initialLang);
  const current = useRef<Lang>(initialLang);

  const setLang = useCallback((next: Lang) => {
    wanted.current = next;
    const apply = () => {
      if (wanted.current !== next) return;
      current.current = next;
      setLangState(next);
      writeCookie(LANG_COOKIE, next);
      document.documentElement.lang = next;
    };
    const cached = catalogRef.current[next];
    if (cached) apply();
    if (cached?.full) return;
    fetch(messagesUrl(next))
      .then((res) => (res.ok ? (res.json() as Promise<Messages>) : Promise.reject(new Error(String(res.status)))))
      .then((messages) => {
        catalogRef.current = { ...catalogRef.current, [next]: { messages, full: true } };
        setCatalog(catalogRef.current);
        apply();
      })
      .catch(() => {
        // Offline and never loaded: stay in the current language.
        if (!cached && wanted.current === next) wanted.current = current.current;
      });
  }, []);

  const setTextScale = useCallback((next: TextScale) => {
    setTextScaleState(next);
    writeCookie(TEXT_SCALE_COOKIE, next);
    document.documentElement.dataset.textScale = next;
  }, []);

  // A page from the offline cache (or the back/forward cache) may have been rendered with
  // an older language or text size than the one the citizen picked since: follow the cookies.
  useEffect(() => {
    const cookie = (name: string) => document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`))?.[1];
    const savedLang = cookie(LANG_COOKIE);
    const savedScale = cookie(TEXT_SCALE_COOKIE);
    const id = window.setTimeout(() => {
      if (isLang(savedLang) && savedLang !== initialLang) setLang(savedLang);
      if (isTextScale(savedScale) && savedScale !== initialTextScale) setTextScale(savedScale);
    }, 0);
    return () => window.clearTimeout(id);
  }, [initialLang, initialTextScale, setLang, setTextScale]);

  const messages = catalog[lang]?.messages ?? initialMessages;
  const value = useMemo<I18nValue>(
    () => ({
      lang,
      setLang,
      t: (key, vars) => format(lookup(messages, key), vars),
      textScale,
      setTextScale,
      messages,
    }),
    [lang, setLang, messages, textScale, setTextScale],
  );
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

/**
 * Adds the messages of one part of the app (the officer console's namespaces) in the
 * language the server rendered them in. Once the provider holds a whole dictionary for
 * the current language, that dictionary wins.
 */
export function I18nExtend({ lang, messages, children }: { lang: Lang; messages: Messages; children: ReactNode }) {
  const parent = useI18n();
  const value = useMemo<I18nValue>(() => {
    const merged = parent.lang === lang ? { ...messages, ...parent.messages } : parent.messages;
    return { ...parent, messages: merged, t: (key, vars) => format(lookup(merged, key), vars) };
  }, [parent, lang, messages]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error("useI18n must be used inside <I18nProvider>");
  return ctx;
}
