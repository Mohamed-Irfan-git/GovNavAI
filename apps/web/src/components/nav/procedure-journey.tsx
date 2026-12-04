"use client";

import { FilePen, FileText, Info, QrCode } from "lucide-react";
import Link from "next/link";
import { useI18n } from "@/components/providers/i18n-provider";
import { cn } from "@/lib/cn";

export type JourneyStep = "service" | "form" | "letter" | "pack";

/**
 * The steps of one service, on every page of it: Service · Official form · Request letter ·
 * Visit pack. The citizen can move between them in any order and always find the way back.
 */
export function ProcedureJourney({
  procedureId,
  current,
  hasForm,
  light = false,
  className,
}: {
  procedureId: string;
  current: JourneyStep;
  /** Only services with an official form get the form step; undefined while unknown. */
  hasForm: boolean | undefined;
  light?: boolean;
  className?: string;
}) {
  const { t } = useI18n();
  const id = encodeURIComponent(procedureId);
  const steps: { key: JourneyStep; href: string; icon: typeof Info }[] = [
    { key: "service", href: `/procedures/${id}`, icon: Info },
    ...(hasForm ? [{ key: "form" as const, href: `/forms/${id}`, icon: FileText }] : []),
    { key: "letter", href: `/letters/${id}`, icon: FilePen },
    { key: "pack", href: `/visit-pack/${id}`, icon: QrCode },
  ];
  return (
    <nav aria-label={t("journey.steps")} className={cn("print:hidden", className)}>
      <ol className="flex flex-wrap gap-2">
        {steps.map(({ key, href, icon: Icon }) => {
          const active = key === current;
          return (
            <li key={key}>
              <Link
                href={href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex min-h-12 items-center gap-1.5 rounded-2xl px-3 text-sm font-semibold ring-1",
                  active
                    ? light
                      ? "bg-gold text-ink ring-gold"
                      : "bg-primary text-white ring-primary"
                    : light
                      ? "bg-white/10 text-white ring-white/25 hover:bg-white/15"
                      : "bg-surface text-primary ring-line hover:ring-primary/40",
                )}
              >
                <Icon aria-hidden className="size-4" />
                {t(`journey.${key}`)}
              </Link>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
