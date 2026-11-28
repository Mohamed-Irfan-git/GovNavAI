"use client";

import type { CitizenRequest } from "@govnav/shared";
import { CheckCircle2, Lock, RotateCcw } from "lucide-react";
import { useId, useState } from "react";
import { useI18n } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import type { MessageKey } from "@/i18n/dictionaries";
import { ApiError } from "@/lib/api";
import { cn } from "@/lib/cn";
import { dismissForSession, FIRST_VISIT_REASONS, sendVisitFeedback, type FirstVisitReason } from "@/lib/insights";
import { setRequestOutcome } from "@/lib/store";

const REASON_LABEL: Record<FirstVisitReason, MessageKey> = {
  missing_document: "feedback.reason.missing_document",
  wrong_office: "feedback.reason.wrong_office",
  wrong_form: "feedback.reason.wrong_form",
  office_closed: "feedback.reason.office_closed",
  other: "feedback.reason.other",
};

/**
 * "How did your visit go?" for one request. The report is anonymous (procedure,
 * outcome, reason and language only); the answer is then kept on this device so the
 * question is asked once. "Not yet" hides it for this browser session.
 */
export function VisitQuestion({
  request,
  onAnswered,
  onDismiss,
}: {
  request: CitizenRequest;
  onAnswered: (next: CitizenRequest) => void;
  onDismiss: () => void;
}) {
  const { t } = useI18n();
  const titleId = useId();
  const [step, setStep] = useState<"ask" | "why">("ask");
  const [reason, setReason] = useState<FirstVisitReason | null>(null);
  const [status, setStatus] = useState<"idle" | "sending" | "error">("idle");
  const [lastSuccess, setLastSuccess] = useState<boolean | null>(null);
  const busy = status === "sending";

  async function submit(success: boolean) {
    setLastSuccess(success);
    setStatus("sending");
    try {
      await sendVisitFeedback({
        procedureId: request.procedureId,
        success,
        reason: success ? null : reason,
        language: request.language,
      });
    } catch (err) {
      // 422: the procedure is no longer in the knowledge base, so a retry cannot help; just remember the answer.
      if (!(err instanceof ApiError && err.status === 422)) {
        setStatus("error");
        return;
      }
    }
    const outcome = success ? "first_visit_success" : "needed_return";
    const saved = await setRequestOutcome(request.id, outcome);
    onAnswered(saved ?? { ...request, outcome });
  }

  function notYet() {
    dismissForSession(request.id);
    onDismiss();
  }

  return (
    <section aria-labelledby={titleId} className="rounded-2xl bg-gold/15 p-4 ring-1 ring-gold/60">
      <h2 id={titleId} className="font-bold">
        {t("feedback.title")}
      </h2>

      {step === "ask" ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button onClick={() => void submit(true)} disabled={busy}>
            <CheckCircle2 aria-hidden className="size-5" />
            {t("feedback.success")}
          </Button>
          <Button variant="outline" onClick={() => setStep("why")} disabled={busy}>
            <RotateCcw aria-hidden className="size-5" />
            {t("feedback.needReturn")}
          </Button>
          <Button variant="ghost" onClick={notYet} disabled={busy}>
            {t("feedback.notYet")}
          </Button>
        </div>
      ) : (
        <fieldset className="mt-3" disabled={busy}>
          <legend className="text-sm font-semibold">{t("feedback.whyTitle")}</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {FIRST_VISIT_REASONS.map((r) => (
              <button
                key={r}
                type="button"
                aria-pressed={reason === r}
                onClick={() => setReason((cur) => (cur === r ? null : r))}
                className={cn(
                  "min-h-11 rounded-full px-4 text-sm font-semibold ring-1 transition-colors",
                  reason === r ? "bg-primary text-white ring-primary" : "bg-surface text-ink ring-line hover:ring-primary/40",
                )}
              >
                {t(REASON_LABEL[r])}
              </button>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button onClick={() => void submit(false)}>{t("feedback.send")}</Button>
            <Button variant="ghost" onClick={notYet}>
              {t("feedback.notYet")}
            </Button>
          </div>
        </fieldset>
      )}

      <div aria-live="polite" className="mt-2 text-sm">
        {busy && <p className="text-muted">{t("common.loading")}</p>}
        {status === "error" && (
          <div role="alert" className="flex flex-wrap items-center gap-2 font-semibold text-primary">
            {t("feedback.error")}
            {lastSuccess !== null && (
              <Button variant="outline" onClick={() => void submit(lastSuccess)}>
                {t("feedback.send")}
              </Button>
            )}
          </div>
        )}
      </div>

      <p className="mt-2 flex items-start gap-1.5 text-xs text-muted">
        <Lock aria-hidden className="mt-0.5 size-3.5 shrink-0" />
        {t("feedback.anonymous")}
      </p>
    </section>
  );
}
