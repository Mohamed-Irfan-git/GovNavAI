"use client";

import { Lock, ScanLine, UserRoundPlus } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useI18n } from "@/components/providers/i18n-provider";
import { Button } from "@/components/ui/button";
import { api, type OfficeRow } from "@/lib/api";
import { officeStore } from "@/lib/counter";
import type { QrPayload } from "@/lib/visit-pack";
import { QrScanner } from "./qr-scanner";
import { QueuePanel } from "./queue-panel";
import { VisitResult } from "./visit-result";

/**
 * /officer/counter: scanner and queue controls on the left, the citizen's visit on the right.
 * Desktop-first, stacks on a tablet in portrait.
 */
export function CounterView() {
  const { t } = useI18n();
  const [offices, setOffices] = useState<OfficeRow[] | null>(null);
  const [officesError, setOfficesError] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [scan, setScan] = useState<{ id: number; payload: QrPayload } | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    api.offices().then(
      (r) => {
        if (!alive) return;
        setOffices(r.items);
        const saved = officeStore.get();
        if (saved && r.items.some((o) => o.id === saved)) setSelectedId(saved);
      },
      () => alive && setOfficesError(true),
    );
    return () => {
      alive = false;
    };
  }, []);

  const select = useCallback((id: string | null) => {
    setSelectedId(id);
    officeStore.set(id);
  }, []);

  const onOfficeUpdated = useCallback((patch: Partial<OfficeRow> & { id: string }) => {
    setOffices((list) => list?.map((o) => (o.id === patch.id ? { ...o, ...patch } : o)) ?? list);
  }, []);

  const onPayload = useCallback((payload: QrPayload) => {
    setScan((s) => ({ id: (s?.id ?? 0) + 1, payload }));
    setAttempt(0);
  }, []);

  return (
    <div className="mx-auto max-w-6xl px-4 py-6">
      <div className="print:hidden">
        <h1 className="flex items-center gap-2 text-2xl font-extrabold">
          <ScanLine aria-hidden className="size-6 text-primary" />
          {t("counter.title")}
        </h1>
        <p className="mt-1 text-muted">{t("counter.subtitle")}</p>
        <p className="mt-2 flex items-start gap-2 text-sm text-muted">
          <Lock aria-hidden className="mt-0.5 size-4 shrink-0 text-green" />
          {t("counter.privacy")}
        </p>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] print:block">
        <div className="space-y-6 print:hidden">
          <QueuePanel
            offices={offices}
            officesError={officesError}
            selectedId={selectedId}
            onSelect={select}
            onOfficeUpdated={onOfficeUpdated}
          />
          <QrScanner onPayload={onPayload} />
        </div>

        <div className="min-w-0">
          {scan ? (
            <>
              <VisitResult
                key={scan.id}
                payload={scan.payload}
                offices={offices}
                selectedOfficeId={selectedId}
                attempt={attempt}
                onRetry={() => setAttempt((a) => a + 1)}
              />
              <Button variant="secondary" className="mt-5 print:hidden" onClick={() => setScan(null)}>
                <UserRoundPlus aria-hidden className="size-5" />
                {t("counter.nextCitizen")}
              </Button>
            </>
          ) : (
            <div className="flex h-full min-h-64 flex-col items-center justify-center rounded-2xl border-2 border-dashed border-line p-8 text-center print:hidden">
              <ScanLine aria-hidden className="size-10 text-muted" />
              <h2 className="mt-3 text-lg font-bold">{t("counter.emptyTitle")}</h2>
              <p className="mt-1 max-w-sm text-sm text-muted">{t("counter.emptyBody")}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
