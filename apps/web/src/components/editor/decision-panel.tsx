"use client";

import type { OfficerProfile } from "@govnav/shared";
import { BadgeCheck, LoaderCircle, ShieldAlert, XCircle } from "lucide-react";
import { useId, useState } from "react";
import { useI18n } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import { issuePath, parentPath, type ValidationIssue } from "@/lib/editor";
import { fieldDomId } from "./editor-context";
import { scrollBehavior } from "@/lib/motion";

/** Focus the nearest rendered field for a record path (a path may point below what the form shows). */
function focusField(path: string): void {
  let p = path;
  while (p) {
    const el = document.getElementById(fieldDomId(p));
    if (el) {
      el.scrollIntoView({ block: "center", behavior: scrollBehavior() });
      el.focus({ preventScroll: true });
      return;
    }
    p = parentPath(p);
  }
}

const textArea =
  "min-h-20 w-full rounded-lg bg-surface px-3 py-2 text-sm ring-1 ring-line focus:ring-2 focus:ring-primary focus:outline-none";

/**
 * Approve (named officer, explicit confirmation, sample-data flag) or reject a draft.
 * The server stamps verifiedBy / verifiedAt; this panel only shows who that will be.
 */
export function DecisionPanel({
  officer,
  liveDemoData,
  busy,
  issues,
  onApprove,
  onReject,
}: {
  officer: OfficerProfile;
  /** The live record is marked as sample data: start ticked, since a circular rarely confirms every field. */
  liveDemoData: boolean;
  busy: "approve" | "reject" | "save" | null;
  issues: ValidationIssue[];
  onApprove: (demoData: boolean, note: string) => void;
  onReject: (note: string) => void;
}) {
  const { t } = useI18n();
  const uid = useId();
  const forcedDemo = officer.method === "access_code";
  const [demoData, setDemoData] = useState(liveDemoData);
  const [note, setNote] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [rejectNote, setRejectNote] = useState("");

  return (
    <section aria-labelledby={`${uid}-title`} className="rounded-2xl bg-surface p-4 ring-2 ring-primary/30">
      <h3 id={`${uid}-title`} className="flex items-center gap-2 text-base font-extrabold text-primary-deep">
        <BadgeCheck aria-hidden className="size-5 text-green" />
        {t("editor.approveTitle")}
      </h3>

      <dl className="mt-3 text-sm">
        <dt className="font-semibold text-muted">{t("editor.approver")}</dt>
        <dd className="font-bold">{officer.name}</dd>
      </dl>
      {forcedDemo && (
        <p className="mt-2 flex gap-2 rounded-lg bg-saffron/15 p-3 text-sm text-saffron-ink">
          <ShieldAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
          {t("editor.accessCodeApproval")}
        </p>
      )}

      <label className="mt-3 flex min-h-11 cursor-pointer items-start gap-3 text-sm">
        <input
          type="checkbox"
          className="mt-0.5 size-5 shrink-0 accent-primary"
          checked={forcedDemo || demoData}
          disabled={forcedDemo}
          onChange={(e) => setDemoData(e.target.checked)}
        />
        {t("editor.demoData")}
      </label>

      <label htmlFor={`${uid}-note`} className="mt-3 block text-sm font-semibold">
        {t("editor.note")}
      </label>
      <textarea id={`${uid}-note`} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} className={textArea} />

      <label className="mt-3 flex min-h-11 cursor-pointer items-start gap-3 text-sm font-semibold">
        <input
          type="checkbox"
          className="mt-0.5 size-5 shrink-0 accent-green"
          checked={confirmed}
          onChange={(e) => setConfirmed(e.target.checked)}
        />
        {t("editor.confirm")}
      </label>

      {issues.length > 0 && (
        <div role="alert" className="mt-3 rounded-lg bg-primary/10 p-3 text-sm">
          <p className="font-bold text-primary">{t("editor.invalid")}</p>
          <ul className="mt-1 grid gap-1">
            {issues.map((i, n) => {
              const path = issuePath(i.loc);
              return (
                <li key={n}>
                  <button type="button" className="text-left underline-offset-2 hover:underline" onClick={() => focusField(path)}>
                    <code className="font-mono font-semibold">{path}</code>: {i.msg}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <Button
        className="mt-4 w-full"
        disabled={!confirmed || busy !== null}
        onClick={() => onApprove(forcedDemo || demoData, note)}
      >
        {busy === "approve" ? <LoaderCircle aria-hidden className="size-4 animate-spin" /> : <BadgeCheck aria-hidden className="size-4" />}
        {busy === "approve" ? t("editor.approving") : t("editor.approve")}
      </Button>

      <div className="mt-4 border-t border-line pt-4">
        {!rejecting ? (
          <Button variant="ghost" className="w-full text-primary" disabled={busy !== null} onClick={() => setRejecting(true)}>
            <XCircle aria-hidden className="size-4" />
            {t("editor.reject")}
          </Button>
        ) : (
          <div>
            <label htmlFor={`${uid}-reject`} className="block text-sm font-semibold">
              {t("editor.rejectNote")}
            </label>
            <textarea
              id={`${uid}-reject`}
              maxLength={500}
              value={rejectNote}
              onChange={(e) => setRejectNote(e.target.value)}
              className={textArea}
            />
            <div className="mt-2 flex gap-2">
              <Button variant="outline" className="flex-1" disabled={busy !== null} onClick={() => onReject(rejectNote)}>
                {t("editor.rejectConfirm")}
              </Button>
              <Button variant="ghost" onClick={() => setRejecting(false)}>
                {t("editor.cancel")}
              </Button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
