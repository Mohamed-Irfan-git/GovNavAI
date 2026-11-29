"use client";

import type { FirstVisitReason } from "@govnav/shared";
import { CheckCircle2, RotateCcw } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useI18n } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import type { MessageKey } from "@/i18n/dictionaries";
import { ApiError } from "@/lib/api";
import { REASONS } from "@/lib/counter";
import { recordVisit, visitFeedback } from "@/lib/counter-api";
import { useOfficer } from "@/lib/officer-session";
import type { QrPayload } from "@/lib/visit-pack";

export const REASON_KEY: Record<FirstVisitReason, MessageKey> = {
  missing_document: "counter.reasons.missing_document",
  wrong_office: "counter.reasons.wrong_office",
  wrong_form: "counter.reasons.wrong_form",
  office_closed: "counter.reasons.office_closed",
  other: "counter.reasons.other",
};

type Phase = "idle" | "sending" | "recordedDone" | "recordedBack";
type Problem = "unavailable" | "failed" | null;

/**
 * Records the anonymous outcome of this visit: procedure, done or not, the reason, the citizen's
 * language and this office. Nothing else from the Visit pack is sent.
 */
export function VisitOutcome({
  payload,
  officeId,
  suggested,
}: {
  payload: QrPayload;
  officeId: string | null;
  suggested: FirstVisitReason;
}) {
  const { t } = useI18n();
  const { request } = useOfficer();
  const reasonId = useId();
  const [phase, setPhase] = useState<Phase>("idle");
  const [asking, setAsking] = useState(false);
  // null until the officer picks a reason, so the suggestion follows the summary (for example
  // after "My office" changes) without overwriting an explicit choice.
  const [chosen, setChosen] = useState<FirstVisitReason | null>(null);
  const reason = chosen ?? suggested;
  // The reason actually sent, so the confirmation does not change if the suggestion moves later.
  const [sentReason, setSentReason] = useState<FirstVisitReason | null>(null);
  const [problem, setProblem] = useState<Problem>(null);
  const statusRef = useRef<HTMLParagraphElement>(null);
  // A ref, not state, so a fast double tap cannot send twice before React re-renders.
  const inFlight = useRef(false);

  const send = async (success: boolean) => {
    if (inFlight.current || phase === "recordedDone" || phase === "recordedBack") return;
    inFlight.current = true;
    const sentNow = reason;
    setPhase("sending");
    setProblem(null);
    try {
      await recordVisit(request, visitFeedback(payload, success, sentNow, officeId));
      setSentReason(sentNow);
      setPhase(success ? "recordedDone" : "recordedBack");
    } catch (e) {
      setProblem(e instanceof ApiError && e.status === 404 ? "unavailable" : "failed");
      setPhase("idle");
    } finally {
      inFlight.current = false;
    }
  };

  const recorded = phase === "recordedDone" || phase === "recordedBack";
  const sending = phase === "sending";

  // The buttons unmount once the outcome is recorded (and are disabled while sending), so keep
  // keyboard focus on the confirmation or the error instead of letting it drop to the page.
  useEffect(() => {
    if (recorded || problem) statusRef.current?.focus();
  }, [recorded, problem]);

  return (
    <section aria-labelledby="counter-outcome" className="rounded-2xl bg-surface-2 p-5 ring-1 ring-line print:hidden">
      <h3 id="counter-outcome" className="text-lg font-bold">
        {t("counter.outcomeTitle")}
      </h3>
      <p className="mt-1 text-sm text-muted">{t("counter.outcomeBody")}</p>

      {!recorded && !asking && (
        <div className="mt-4 flex flex-wrap gap-2">
          <Button onClick={() => void send(true)} disabled={sending} className="bg-green hover:bg-green hover:brightness-110">
            <CheckCircle2 aria-hidden className="size-5" />
            {t("counter.done")}
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              setProblem(null);
              setAsking(true);
            }}
            disabled={sending}
          >
            <RotateCcw aria-hidden className="size-5" />
            {t("counter.comeBack")}
          </Button>
        </div>
      )}

      {!recorded && asking && (
        <form
          className="mt-4"
          onSubmit={(e) => {
            e.preventDefault();
            void send(false);
          }}
        >
          <label htmlFor={reasonId} className="text-sm font-semibold">
            {t("counter.reasonLabel")}
          </label>
          <select
            id={reasonId}
            value={reason}
            onChange={(e) => setChosen(e.target.value as FirstVisitReason)}
            className="mt-1 min-h-12 w-full max-w-sm rounded-xl bg-surface px-3 ring-1 ring-line focus:ring-2 focus:ring-primary focus:outline-none sm:block"
          >
            {REASONS.map((r) => (
              <option key={r} value={r}>
                {t(REASON_KEY[r])}
              </option>
            ))}
          </select>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button type="submit" disabled={sending}>
              {t("counter.record")}
            </Button>
            <Button variant="ghost" onClick={() => setAsking(false)} disabled={sending}>
              {t("counter.cancel")}
            </Button>
          </div>
        </form>
      )}

      <p
        ref={statusRef}
        tabIndex={-1}
        role="status"
        aria-live="polite"
        className="mt-3 min-h-6 text-sm font-semibold focus:outline-none"
      >
        {sending && <span className="text-muted">{t("counter.sending")}</span>}
        {phase === "recordedDone" && <span className="text-green">{t("counter.recordedDone")}</span>}
        {phase === "recordedBack" && (
          <span className="text-green">{t("counter.recordedBack", { reason: t(REASON_KEY[sentReason ?? reason]) })}</span>
        )}
        {problem === "unavailable" && <span className="text-saffron-ink">{t("counter.insightsUnavailable")}</span>}
        {problem === "failed" && <span className="text-primary">{t("counter.recordFailed")}</span>}
      </p>
    </section>
  );
}
