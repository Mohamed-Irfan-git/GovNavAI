"use client";

import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useSyncExternalStore } from "react";
import { useI18n } from "@/components/providers/i18n-provider";
import type { MessageKey } from "@/i18n/dictionaries";
import { cn } from "@/lib/cn";
import { pageKind, previousPage } from "@/lib/nav-history";

const noSubscribe = () => () => {};

/** "Back to the chat" / "Back to the form" …: where the citizen really came from, else ``fallback``. */
export function BackLink({ fallback, className, light = false }: { fallback: string; className?: string; light?: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const pathname = usePathname();
  // The server cannot see this tab's history, so it renders the fallback; the client the real page.
  const prev = useSyncExternalStore(noSubscribe, () => previousPage(pathname), () => null);

  const target = prev ?? fallback;
  const kind = pageKind(target);
  const label = kind ? t(`journey.backTo.${kind}` as MessageKey) : t("common.back");
  return (
    <Link
      href={target}
      onClick={(e) => {
        // A real step back keeps the page as the citizen left it (the chat, a half-filled form).
        if (prev && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
          e.preventDefault();
          router.back();
        }
      }}
      className={cn(
        "inline-flex min-h-12 items-center gap-1.5 rounded-xl px-2 text-sm font-semibold print:hidden",
        light ? "text-white/90 hover:bg-white/10" : "text-primary hover:bg-primary/5",
        className,
      )}
    >
      <ArrowLeft aria-hidden className="size-4" />
      {label}
    </Link>
  );
}
