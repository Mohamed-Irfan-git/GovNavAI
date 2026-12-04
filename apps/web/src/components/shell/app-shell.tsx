"use client";

import { UserRound } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { type ReactNode, useEffect } from "react";
import { useI18n } from "@/components/providers/i18n-provider";
import { cn } from "@/lib/cn";
import { recordVisit } from "@/lib/nav-history";
import { LanguageToggle } from "./language-toggle";
import { NAV_ITEMS } from "./nav-items";
import { ServiceWorker } from "./service-worker";
import { TextSizeControl } from "./text-size-control";

/**
 * Mobile: top header + tricolour strip + bottom navigation (matches the hi-fi screens).
 * Desktop (lg+): left navigation rail; pages may render a two-pane layout.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { t } = useI18n();
  const darkHeader = pathname === "/";

  // The tab's path through the app, so every "Back" can say where it goes (lib/nav-history).
  useEffect(() => {
    recordVisit(window.location.pathname + window.location.search);
  }, [pathname]);

  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[248px_1fr] print:block">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-gold focus:px-4 focus:py-2 focus:text-ink"
      >
        {t("app.skip")}
      </a>

      {/* Desktop rail */}
      <header className="hidden print:hidden lg:sticky lg:top-0 lg:flex lg:h-dvh lg:flex-col lg:border-r lg:border-line lg:bg-surface">
        <div className="px-5 pt-6 pb-4">
          <Link href="/" aria-label={t("app.name")}>
            <Image src="/brand/wordmark.webp" alt={t("app.name")} width={960} height={168} priority className="h-auto w-48" />
          </Link>
          <p className="mt-2 text-xs text-muted">{t("app.tagline")}</p>
        </div>
        <div className="tricolour" aria-hidden />
        <nav aria-label={t("nav.main")} className="flex-1 px-3 py-4">
          <ul className="space-y-1">
            {NAV_ITEMS.map(({ href, label, icon: Icon, match }) => {
              const active = match(pathname);
              return (
                <li key={href}>
                  <Link
                    href={href}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "flex min-h-12 items-center gap-3 rounded-xl px-3 font-semibold",
                      active ? "bg-primary text-white" : "text-ink hover:bg-surface-2",
                    )}
                  >
                    <Icon aria-hidden className="size-5" />
                    {t(label)}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
        <div className="space-y-3 border-t border-line p-4">
          <Link
            href="/profile"
            aria-current={pathname.startsWith("/profile") ? "page" : undefined}
            className={cn(
              "flex min-h-12 items-center gap-3 rounded-xl px-3 font-semibold",
              pathname.startsWith("/profile") ? "bg-primary text-white" : "text-ink hover:bg-surface-2",
            )}
          >
            <UserRound aria-hidden className="size-5" />
            {t("nav.profile")}
          </Link>
          <LanguageToggle />
          <TextSizeControl />
          <p className="text-xs leading-snug text-muted">{t("app.limits")}</p>
        </div>
      </header>

      <div className="flex min-h-dvh min-w-0 flex-col">
        {/* Mobile header */}
        <header
          className={cn(
            "sticky top-0 z-30 print:hidden lg:hidden",
            darkHeader ? "bg-primary-deep text-white" : "bg-surface/95 backdrop-blur",
          )}
        >
          {/* Wraps onto two rows when the larger text sizes make the controls too wide for the phone. */}
          <div className="flex flex-wrap items-center justify-between gap-1 px-2 py-2 min-[360px]:gap-2 min-[360px]:px-3 min-[400px]:px-4">
            <Link href="/" aria-label={t("app.name")} className="flex min-h-12 min-w-12 shrink-0 items-center gap-2">
              <Image src="/brand/mark.png" alt="" width={30} height={30} priority />
              <span
                className={cn(
                  "hidden text-lg font-extrabold tracking-tight min-[400px]:inline",
                  darkHeader ? "text-white" : "text-primary",
                )}
              >
                GovNav<span className="text-gold">AI</span>
              </span>
            </Link>
            <div className="ml-auto flex flex-wrap items-center justify-end gap-1">
              <TextSizeControl compact tone={darkHeader ? "dark" : "light"} />
              <LanguageToggle tone={darkHeader ? "dark" : "light"} />
              <Link
                href="/profile"
                aria-label={t("nav.profile")}
                className={cn(
                  "flex size-12 items-center justify-center rounded-full",
                  darkHeader ? "text-white ring-1 ring-white/25 hover:bg-white/10" : "text-primary ring-1 ring-line hover:bg-surface-2",
                )}
              >
                <UserRound aria-hidden className="size-5" />
              </Link>
            </div>
          </div>
          <div className="tricolour" aria-hidden />
        </header>

        <ServiceWorker />
        <main id="main" tabIndex={-1} className="flex-1 pb-24 focus:outline-none print:pb-0 lg:pb-0">
          {children}
        </main>

        {/* Mobile bottom navigation */}
        <nav
          aria-label={t("nav.main")}
          className="fixed inset-x-0 bottom-0 z-30 border-t print:hidden border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden"
        >
          <ul className="grid grid-cols-4">
            {NAV_ITEMS.map(({ href, label, icon: Icon, match }) => {
              const active = match(pathname);
              return (
                <li key={href}>
                  <Link
                    href={href}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "flex min-h-16 min-w-0 flex-col items-center justify-center gap-0.5 px-0.5 text-center text-xs font-semibold leading-tight",
                      active ? "text-primary" : "text-muted",
                    )}
                  >
                    <span className={cn("rounded-full px-4 py-1", active && "bg-primary/10")}>
                      <Icon aria-hidden className="size-5" />
                    </span>
                    {/* Long Tamil labels, and every language at A++, may break rather than run into the next one. */}
                    <span className="max-w-full [overflow-wrap:anywhere]">{t(label)}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      </div>
    </div>
  );
}
