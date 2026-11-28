import type { Metadata } from "next";
import { api, tryServer } from "@/lib/api";
import { OfficesView } from "./offices-view";

export const metadata: Metadata = { title: "Offices" };
export const dynamic = "force-dynamic";

const PROCEDURE_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export default async function OfficesPage({
  searchParams,
}: {
  searchParams: Promise<{ procedure?: string | string[] }>;
}) {
  const sp = await searchParams;
  const raw = typeof sp.procedure === "string" ? sp.procedure : undefined;
  const procedureId = raw && raw.length <= 64 && PROCEDURE_ID.test(raw) ? raw : null;
  // All offices, nothing about the citizen: distances and filters are worked out on the device.
  const [offices, procedures] = await Promise.all([tryServer(() => api.offices()), tryServer(() => api.procedures())]);
  return <OfficesView items={offices?.items ?? null} procedures={procedures?.items ?? []} procedureId={procedureId} />;
}
