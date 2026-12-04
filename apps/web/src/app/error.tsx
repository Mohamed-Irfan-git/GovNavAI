"use client";

import { RotateCcw } from "lucide-react";
import Link from "next/link";
import { useI18n } from "@/components/providers/i18n-provider";

/** Shown when a page cannot load its data (e.g. the agent service is restarting or offline). */
export default function ErrorPage({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const { t } = useI18n();
  return (
    <div className="mx-auto max-w-md px-4 py-12 text-center">
      <h1 className="text-xl font-extrabold">{t("app.errorTitle")}</h1>
      <p className="mt-2 text-muted">{t("app.errorBody")}</p>
      <button
        type="button"
        onClick={reset}
        className="mt-6 inline-flex min-h-12 items-center gap-2 rounded-xl bg-primary-deep px-5 font-bold text-white"
      >
        <RotateCcw aria-hidden className="size-5" />
        {t("app.retry")}
      </button>
      <p className="mt-4">
        <Link href="/" className="inline-flex min-h-12 items-center font-semibold text-primary underline">
          {t("app.home")}
        </Link>
      </p>
    </div>
  );
}
