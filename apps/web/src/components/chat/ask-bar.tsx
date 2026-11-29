"use client";

import { LoaderCircle, Mic, Search, SendHorizontal, Square, X } from "lucide-react";
import { useCallback, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useI18n } from "@/components/providers/i18n-provider";
import { useVoiceInput } from "@/lib/speech";
import { cn } from "@/lib/cn";

interface AskBarProps {
  onSubmit: (text: string) => void;
  variant?: "hero" | "composer";
  disabled?: boolean;
  autoFocus?: boolean;
}

const MAX_CHARS = 1000;

/**
 * Five bars that rise with the microphone level (decorative; the status text says the same).
 * `null` means the engine gives no level (the browser's recogniser): the bars just pulse.
 */
function LevelMeter({ level }: { level: number | null }) {
  return (
    <span aria-hidden className={cn("flex h-5 shrink-0 items-end gap-0.5", level === null && "animate-pulse")}>
      {[0, 1, 2, 3, 4].map((i) => (
        <span
          key={i}
          className={cn(
            "w-1 rounded-full transition-all duration-75",
            level === null || level > i * 0.18 ? "bg-saffron" : "bg-line",
          )}
          style={{ height: `${30 + i * 17}%` }}
        />
      ))}
    </span>
  );
}

/**
 * The ask input with mic, used on Home (hero) and in the chat (composer).
 * Spoken words go into the input for the citizen to check; nothing is sent until they press send.
 */
export function AskBar({ onSubmit, variant = "hero", disabled, autoFocus }: AskBarProps) {
  const { t, lang } = useI18n();
  const [value, setValue] = useState("");
  const [fromVoice, setFromVoice] = useState(false);
  const inputId = useId();
  const statusId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  const submit = useCallback(
    (text: string) => {
      const q = text.trim();
      if (!q || disabled) return;
      onSubmit(q);
      setValue("");
      setFromVoice(false);
    },
    [disabled, onSubmit],
  );

  const onVoiceText = useCallback((text: string) => {
    setValue((prev) => (prev.trim() ? `${prev.trim()} ${text}` : text).slice(0, MAX_CHARS));
    setFromVoice(true);
    // Put the cursor at the end so the citizen can check and correct the words.
    setTimeout(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    }, 0);
  }, []);
  const voice = useVoiceInput(lang, onVoiceText);
  const recording = voice.status === "listening" || voice.status === "starting";
  const active = recording || voice.status === "transcribing";

  const onFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (active) return;
    submit(value);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape" && active) {
      e.preventDefault();
      voice.cancel();
    }
  };

  const micLabel =
    voice.status === "transcribing"
      ? t("voice.cancel")
      : recording
        ? t("voice.stop")
        : voice.supported
          ? t("voice.speak")
          : voice.languageUnsupported
            ? t("voice.unsupportedLang")
            : t("voice.unsupported");

  const statusText =
    voice.status === "starting"
      ? t("voice.starting")
      : voice.status === "listening"
        ? t("voice.listening")
        : voice.status === "transcribing"
          ? t("voice.transcribing")
          : voice.status === "error" && voice.error
            ? t(`voice.errors.${voice.error}`)
            : fromVoice && value.trim()
              ? t("voice.check")
              : "";

  const hero = variant === "hero";
  const showPanel = active || voice.status === "error" || (fromVoice && value.trim() !== "");
  return (
    <form
      onSubmit={onFormSubmit}
      onKeyDown={onKeyDown}
      role="search"
      className={cn("rounded-2xl bg-surface p-2", hero ? "shadow-lg shadow-black/20" : "ring-1 ring-line")}
    >
      <div className="flex items-center gap-2">
        {hero && <Search aria-hidden className="ml-2 size-5 shrink-0 text-primary" />}
        <label htmlFor={inputId} className="sr-only">
          {t("home.askLabel")}
        </label>
        <input
          ref={inputRef}
          id={inputId}
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            if (!e.target.value.trim()) setFromVoice(false);
          }}
          placeholder={hero ? t("home.askPlaceholder") : t("chat.placeholder")}
          maxLength={MAX_CHARS}
          autoComplete="off"
          enterKeyHint="send"
          autoFocus={autoFocus}
          disabled={disabled}
          aria-describedby={showPanel ? statusId : undefined}
          className="min-h-12 min-w-0 flex-1 bg-transparent px-2 text-base text-ink placeholder:text-muted focus:outline-none"
        />
        <button
          type="button"
          onClick={voice.toggle}
          disabled={(!voice.supported && !active) || disabled}
          aria-pressed={recording}
          aria-label={micLabel}
          title={micLabel}
          className={cn(
            "flex size-12 shrink-0 items-center justify-center rounded-xl transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold disabled:opacity-40",
            recording
              ? "bg-saffron text-white hover:bg-saffron/90"
              : voice.status === "transcribing"
                ? "bg-surface-2 text-primary-deep ring-1 ring-line"
                : "bg-gold/25 text-primary-deep hover:bg-gold/40",
          )}
        >
          {voice.status === "transcribing" ? (
            <LoaderCircle aria-hidden className="size-5 animate-spin" />
          ) : recording ? (
            <Square aria-hidden className="size-4 fill-current" />
          ) : (
            <Mic aria-hidden className="size-5" />
          )}
        </button>
        {value.trim() && !active && (
          <button
            type="submit"
            disabled={disabled}
            aria-label={t("chat.send")}
            className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-primary text-white hover:bg-primary-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold disabled:opacity-50"
          >
            <SendHorizontal aria-hidden className="size-5" />
          </button>
        )}
      </div>

      <div id={statusId} className={showPanel ? "mt-1 border-t border-line px-2 pt-2 pb-1" : "sr-only"}>
        <div className="flex items-start gap-2">
          {voice.status === "listening" && <LevelMeter level={voice.engine === "browser" ? null : voice.level} />}
          {voice.status === "starting" && (
            <LoaderCircle aria-hidden className="mt-0.5 size-4 shrink-0 animate-spin text-muted" />
          )}
          {/* Polite live region: announces each state change, not every interim word. */}
          <p
            role="status"
            aria-live="polite"
            className={cn("min-w-0 flex-1 text-sm", voice.status === "error" ? "font-semibold text-primary" : "text-ink")}
          >
            {statusText}
          </p>
          {voice.status === "error" && (
            <button
              type="button"
              onClick={voice.dismissError}
              aria-label={t("voice.dismiss")}
              className="-my-2 -mr-2 flex size-11 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-surface-2"
            >
              <X aria-hidden className="size-4" />
            </button>
          )}
        </div>
        {active && voice.interim && (
          <p className="mt-1 text-base break-words text-ink" lang={lang}>
            <span className="sr-only">{t("voice.heard")}: </span>
            <span aria-hidden className="text-muted">
              “
            </span>
            {voice.interim}
            <span aria-hidden className="text-muted">
              ”
            </span>
          </p>
        )}
        {showPanel && voice.status !== "error" && (
          <p className="mt-1 text-xs text-muted">
            {t("voice.notStored")}
            {voice.status === "listening" && ` ${t("voice.limit", { seconds: voice.maxSeconds })}`}
          </p>
        )}
      </div>
    </form>
  );
}
