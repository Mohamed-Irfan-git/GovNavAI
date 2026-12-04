"use client";

import type { AskResponse, GeoPoint } from "@govnav/shared";
import { ChevronLeft, LoaderCircle, RotateCcw, Sparkles } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { AskBar } from "@/components/chat/ask-bar";
import { AnswerCard, DeclineCard, ReadAloudButton } from "@/components/chat/answer-cards";
import { NearToggle } from "@/components/chat/near-toggle";
import { ProcedurePanel } from "@/components/procedure-panel";
import { useI18n } from "@/components/providers/i18n-provider";
import type { Lang, MessageKey } from "@/i18n/dictionaries";
import { api, ApiError } from "@/lib/api";
import { useReadAloud } from "@/lib/speech";
import { takePendingQuestion, touchRequest } from "@/lib/store";
import { scrollBehavior } from "@/lib/motion";

type Msg =
  | { id: string; role: "user"; text: string }
  | { id: string; role: "assistant"; response: AskResponse }
  | { id: string; role: "error"; key: MessageKey; retry: string };

// The conversation survives a visit to a procedure, form or letter and the way back.
// sessionStorage: this tab only, cleared when it closes or on "New chat"; never sent anywhere.
const CHAT_KEY = "govnav.chat";
const MAX_SAVED = 40;
type SavedChat = { messages: Msg[]; sessionId: string | null; activeProcedure: string | null };

function loadChat(): SavedChat | null {
  try {
    const raw = sessionStorage.getItem(CHAT_KEY);
    const saved = raw ? (JSON.parse(raw) as SavedChat) : null;
    return saved && Array.isArray(saved.messages) ? saved : null;
  } catch {
    return null;
  }
}

function saveChat(chat: SavedChat | null) {
  try {
    if (chat === null) sessionStorage.removeItem(CHAT_KEY);
    else sessionStorage.setItem(CHAT_KEY, JSON.stringify({ ...chat, messages: chat.messages.slice(-MAX_SAVED) }));
  } catch {
    /* private mode or storage full: the chat simply is not kept */
  }
}

export function ChatView({ procedureCount }: { procedureCount: number | null }) {
  const { t, lang } = useI18n();
  const [messages, setMessages] = useState<Msg[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [activeProcedure, setActiveProcedure] = useState<string | null>(null);
  // Only set when the citizen opts in with the "offices near me" toggle; memory only.
  const [near, setNear] = useState<GeoPoint | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const started = useRef(false);
  const { speak, speakingId, supportedFor } = useReadAloud();

  const send = useCallback(
    async (text: string) => {
      const userMsg: Msg = { id: crypto.randomUUID(), role: "user", text };
      setMessages((m) => [...m.filter((x) => x.role !== "error"), userMsg]);
      setPending(true);
      try {
        const res = await api.ask({
          message: text,
          uiLanguage: lang,
          sessionId,
          procedureContext: activeProcedure,
          ...(near ? { near } : {}),
        });
        setSessionId(res.sessionId);
        setMessages((m) => [...m, { id: crypto.randomUUID(), role: "assistant", response: res }]);
        if (res.card.kind === "answer") {
          setActiveProcedure(res.card.procedureId);
          // The citizen's own words become the hint for the form's "purpose of request".
          void touchRequest(res.card.procedureId, res.language, { purpose: text });
        }
      } catch (err) {
        const key: MessageKey =
          err instanceof ApiError && err.kind === "rate_limited"
            ? "chat.rateLimited"
            : err instanceof ApiError && err.kind === "network"
              ? "chat.networkError"
              : "chat.error";
        setMessages((m) => [...m, { id: crypto.randomUUID(), role: "error", key, retry: text }]);
      } finally {
        setPending(false);
      }
    },
    [activeProcedure, lang, near, sessionId],
  );

  const restored = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    // Deferred so restoring and the first send happen after mount, not inside the effect body.
    queueMicrotask(() => {
      const saved = loadChat();
      if (saved) {
        // Errors are not kept: their retry belongs to the moment they happened.
        setMessages(saved.messages.filter((m) => m.role !== "error"));
        setSessionId(saved.sessionId);
        setActiveProcedure(saved.activeProcedure);
      }
      restored.current = true;
      const q = takePendingQuestion();
      if (q) void send(q);
    });
  }, [send]);

  useEffect(() => {
    if (restored.current) saveChat({ messages, sessionId, activeProcedure });
  }, [messages, sessionId, activeProcedure]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: scrollBehavior(), block: "end" });
  }, [messages, pending]);

  const reset = () => {
    saveChat(null);
    setMessages([]);
    setSessionId(null);
    setActiveProcedure(null);
  };

  return (
    <div className="lg:grid lg:h-dvh lg:grid-cols-[minmax(0,1fr)_400px]">
      <section className="flex min-h-[calc(100dvh-8rem)] flex-col lg:h-dvh lg:min-h-0" aria-label={t("chat.title")}>
        <header className="flex items-center gap-3 border-b border-line bg-surface px-4 py-3">
          <Link
            href="/"
            aria-label={t("common.back")}
            className="flex size-12 items-center justify-center rounded-xl bg-surface-2 lg:hidden"
          >
            <ChevronLeft aria-hidden className="size-5" />
          </Link>
          <div className="min-w-0 flex-1">
            <h1 className="font-extrabold">{t("chat.title")}</h1>
            {procedureCount !== null && (
              <p className="flex items-center gap-1.5 text-xs text-muted">
                <span className="size-2 rounded-full bg-green" aria-hidden />
                {t("chat.subtitle", { count: procedureCount })}
              </p>
            )}
          </div>
          {messages.length > 0 && (
            <button
              type="button"
              onClick={reset}
              aria-label={t("chat.newChat")}
              className="flex min-h-12 items-center gap-1 rounded-xl px-3 text-sm font-semibold text-primary hover:bg-primary/5"
            >
              <RotateCcw aria-hidden className="size-4" />
              <span className="hidden sm:inline">{t("chat.newChat")}</span>
            </button>
          )}
        </header>

        <div className="flex-1 space-y-4 overflow-y-auto px-4 py-5" role="log" aria-live="polite" aria-busy={pending}>
          {messages.length === 0 && !pending && (
            <div className="mx-auto max-w-md rounded-2xl bg-surface p-5 text-center ring-1 ring-line">
              <Sparkles aria-hidden className="mx-auto size-6 text-gold" />
              <p className="mt-2 text-muted">{t("chat.empty")}</p>
            </div>
          )}
          {messages.map((m) => {
            if (m.role === "user") {
              return (
                <div key={m.id} className="flex justify-end">
                  <p className="max-w-[85%] rounded-2xl rounded-br-md bg-primary-deep px-4 py-3 text-white">
                    <span className="sr-only">{t("chat.you")}: </span>
                    {m.text}
                  </p>
                </div>
              );
            }
            if (m.role === "error") {
              return (
                <div key={m.id} role="alert" className="rounded-2xl bg-saffron/10 p-4 ring-1 ring-saffron/30">
                  <p className="font-semibold text-saffron-ink">{t(m.key)}</p>
                  <button
                    type="button"
                    onClick={() => void send(m.retry)}
                    className="mt-2 min-h-12 rounded-xl bg-surface px-4 font-semibold ring-1 ring-line"
                  >
                    {t("chat.retry")}
                  </button>
                </div>
              );
            }
            const card = m.response.card;
            const lang = m.response.language as Lang;
            return (
              <div key={m.id} className="max-w-2xl">
                {card.kind === "answer" && (
                  <AnswerCard
                    card={card}
                    response={m.response}
                    readAloud={{
                      supported: supportedFor(lang),
                      speaking: speakingId === m.id,
                      onToggle: () => speak(m.id, `${card.procedureName}. ${card.text}`, lang),
                    }}
                  />
                )}
                {card.kind === "decline" && (
                  <DeclineCard
                    card={card}
                    response={m.response}
                    onSuggest={(name) => void send(name)}
                    readAloud={{
                      supported: supportedFor(lang),
                      speaking: speakingId === m.id,
                      onToggle: () => speak(m.id, card.text, lang),
                    }}
                  />
                )}
                {card.kind === "greeting" && (
                  <div className="rounded-2xl bg-surface p-4 ring-1 ring-line">
                    <p lang={lang}>{card.text}</p>
                    <ReadAloudButton
                      supported={supportedFor(lang)}
                      speaking={speakingId === m.id}
                      onToggle={() => speak(m.id, card.text, lang)}
                    />
                  </div>
                )}
              </div>
            );
          })}
          {pending && (
            <p className="flex items-center gap-2 text-sm text-muted" role="status">
              <LoaderCircle aria-hidden className="size-4 animate-spin" />
              {t("chat.thinking")}
            </p>
          )}
          <div ref={endRef} />
        </div>

        <div className="sticky bottom-16 border-t border-line bg-bg/95 p-3 backdrop-blur lg:bottom-0">
          <NearToggle onChange={setNear} />
          <AskBar variant="composer" onSubmit={(q) => void send(q)} disabled={pending} />
          <p className="mt-2 text-center text-[0.7rem] text-muted">{t("app.limits")}</p>
        </div>
      </section>

      <aside className="hidden overflow-y-auto border-l border-line bg-surface lg:block" aria-live="polite">
        {activeProcedure ? (
          <ProcedurePanel key={activeProcedure} procedureId={activeProcedure} />
        ) : (
          <div className="p-8 text-muted">
            <p>{t("chat.empty")}</p>
          </div>
        )}
      </aside>
    </div>
  );
}
