"use client";

import { BarChart3, FileStack, KeyRound, LogOut, ScanLine, ShieldCheck, SquarePen, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import { useI18n } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import type { MessageKey } from "@/i18n/dictionaries";
import { cn } from "@/lib/cn";
import { useOfficer } from "@/lib/officer-session";

export interface OfficerTool {
  href: string;
  label: MessageKey;
  description: MessageKey;
  icon: LucideIcon;
}

export const OFFICER_TOOLS: OfficerTool[] = [
  { href: "/officer/counter", label: "officer.counter", description: "officer.counterDesc", icon: ScanLine },
  { href: "/officer/form-studio", label: "officer.formStudio", description: "officer.formStudioDesc", icon: FileStack },
  { href: "/officer/procedures", label: "officer.procedures", description: "officer.proceduresDesc", icon: SquarePen },
  { href: "/officer/insights", label: "officer.insights", description: "officer.insightsDesc", icon: BarChart3 },
];

function GoogleMark() {
  return (
    <svg aria-hidden viewBox="0 0 48 48" className="size-5">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3A12 12 0 1 1 24 12a11.9 11.9 0 0 1 8.4 3.3l5.7-5.7A20 20 0 1 0 44 24c0-1.2-.1-2.3-.4-3.5z" />
      <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8A12 12 0 0 1 24 12a11.9 11.9 0 0 1 8.4 3.3l5.7-5.7A20 20 0 0 0 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44a20 20 0 0 0 13.5-5.2l-6.2-5.3A12 12 0 0 1 12.7 28l-6.5 5A20 20 0 0 0 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3a12 12 0 0 1-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.2-.1-2.3-.4-3.5z" />
    </svg>
  );
}

function SignInCard() {
  const { t } = useI18n();
  const { config, googleAvailable, error, signInWithGoogle, signInWithCode } = useOfficer();
  const [code, setCode] = useState("");
  const errorKey: MessageKey | null =
    error === "notAllowed" ? "officer.notAllowed" : error === "failed" ? "officer.failed" : error === "disabled" ? "officer.disabled" : null;

  return (
    <div className="mx-auto max-w-md px-4 py-10">
      <div className="rounded-2xl bg-surface p-6 shadow-sm ring-1 ring-line">
        <ShieldCheck aria-hidden className="size-10 text-primary" />
        <h1 className="mt-3 text-2xl font-extrabold">{t("officer.signInTitle")}</h1>
        <p className="mt-1 text-sm text-muted">{t("officer.signInBody")}</p>
        {errorKey && (
          <p role="alert" className="mt-4 rounded-xl bg-primary/10 p-3 text-sm font-semibold text-primary">
            {t(errorKey)}
          </p>
        )}
        {googleAvailable && (
          <Button variant="secondary" className="mt-5 w-full" onClick={() => void signInWithGoogle()}>
            <GoogleMark />
            {t("officer.google")}
          </Button>
        )}
        {googleAvailable && config?.accessCode && (
          <p className="my-4 text-center text-xs font-semibold uppercase tracking-wide text-muted">{t("officer.or")}</p>
        )}
        {config?.accessCode && (
          <form
            className={googleAvailable ? "" : "mt-5"}
            onSubmit={(e) => {
              e.preventDefault();
              void signInWithCode(code);
            }}
          >
            <label htmlFor="officer-code" className="text-sm font-semibold">
              {t("officer.code")}
            </label>
            <input
              id="officer-code"
              type="password"
              autoComplete="off"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              className="mt-1 min-h-12 w-full rounded-xl bg-surface-2 px-3 ring-1 ring-line focus:ring-2 focus:ring-primary focus:outline-none"
            />
            <p className="mt-1 text-xs text-muted">{t("officer.codeHint")}</p>
            <Button type="submit" variant="outline" className="mt-3 w-full" disabled={!code.trim()}>
              <KeyRound aria-hidden className="size-4" />
              {t("officer.codeSubmit")}
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}

/** Sign-in gate and tool tabs for every /officer page. Desktop-first, same tokens as the citizen app. */
export function OfficerShell({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  const pathname = usePathname();
  const { status, officer, signOut } = useOfficer();

  if (status === "loading") {
    return (
      <p role="status" className="mx-auto max-w-md px-4 py-10 text-muted">
        {t("officer.checking")}
      </p>
    );
  }
  if (status === "signed-out" || !officer) return <SignInCard />;

  return (
    <div className="flex min-h-full flex-col print:block">
      <header className="border-b border-line bg-surface print:hidden">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
          <Link href="/officer" className="flex items-center gap-2 font-extrabold text-primary-deep">
            <ShieldCheck aria-hidden className="size-5 text-primary" />
            {t("officer.title")}
          </Link>
          <nav aria-label={t("officer.title")} className="order-3 w-full overflow-x-auto sm:order-none sm:w-auto sm:flex-1">
            <ul className="flex gap-1">
              {OFFICER_TOOLS.map(({ href, label, icon: Icon }) => {
                const active = pathname.startsWith(href);
                return (
                  <li key={href}>
                    <Link
                      href={href}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "flex min-h-11 items-center gap-1.5 rounded-lg px-3 text-sm font-semibold whitespace-nowrap",
                        active ? "bg-primary text-white" : "text-ink hover:bg-surface-2",
                      )}
                    >
                      <Icon aria-hidden className="size-4" />
                      {t(label)}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>
          <div className="ml-auto flex items-center gap-2 text-sm">
            <span className="hidden text-right leading-tight md:block">
              <span className="block font-semibold">{t("officer.signedInAs", { name: officer.name })}</span>
              <span className="text-xs text-muted">
                {officer.method === "google" ? t("officer.viaGoogle") : t("officer.viaCode")}
              </span>
            </span>
            <Button variant="ghost" size="md" onClick={() => void signOut()} aria-label={t("officer.signOut")}>
              <LogOut aria-hidden className="size-4" />
              <span className="hidden sm:inline">{t("officer.signOut")}</span>
            </Button>
          </div>
        </div>
      </header>
      <div className="flex-1">{children}</div>
    </div>
  );
}

/** Placeholder body for a tool page that is still being built. */
export function OfficerComingSoon({ title }: { title: MessageKey }) {
  const { t } = useI18n();
  return (
    <div className="mx-auto max-w-6xl px-4 py-8">
      <h1 className="text-2xl font-extrabold">{t(title)}</h1>
      <p className="mt-2 text-muted">{t("officer.comingSoon")}</p>
    </div>
  );
}
