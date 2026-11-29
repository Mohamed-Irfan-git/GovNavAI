"use client";

import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useI18n } from "@/components/providers/i18n-provider";

export default function OfficeNotFound() {
  const { t } = useI18n();
  return (
    <div className="mx-auto max-w-3xl px-4 py-6">
      <Link href="/offices" className="inline-flex min-h-12 items-center gap-1 font-semibold text-primary">
        <ArrowLeft aria-hidden className="size-4" />
        {t("offices.allOffices")}
      </Link>
      <h1 className="mt-4 text-xl font-extrabold">{t("offices.notFound")}</h1>
    </div>
  );
}
