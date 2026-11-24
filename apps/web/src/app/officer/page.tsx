"use client";

import Link from "next/link";
import { OFFICER_TOOLS } from "@/components/officer/officer-shell";
import { useI18n } from "@/components/providers/i18n-provider";

export default function OfficerHome() {
  const { t } = useI18n();
  return (
    <div className="mx-auto max-w-6xl px-4 py-8">
      <h1 className="text-2xl font-extrabold">{t("officer.title")}</h1>
      <p className="mt-1 text-muted">{t("officer.subtitle")}</p>
      <ul className="mt-6 grid gap-3 sm:grid-cols-2">
        {OFFICER_TOOLS.map(({ href, label, description, icon: Icon }) => (
          <li key={href}>
            <Link
              href={href}
              className="flex h-full items-start gap-3 rounded-2xl bg-surface p-5 ring-1 ring-line hover:ring-primary/40"
            >
              <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
                <Icon aria-hidden className="size-5" />
              </span>
              <span>
                <span className="block text-lg font-bold">{t(label)}</span>
                <span className="text-sm text-muted">{t(description)}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
