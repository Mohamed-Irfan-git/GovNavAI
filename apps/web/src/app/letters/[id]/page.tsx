import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { api, ApiError } from "@/lib/api";
import { LetterView } from "./letter-view";

export const metadata: Metadata = { title: "Request letter" };
export const dynamic = "force-dynamic";

/** /letters/<procedureId>: an AI-written request letter the citizen checks and prints. */
export default async function LetterPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const detail = await api.procedure(id).catch((err: unknown) => {
    if (err instanceof ApiError && err.kind === "not_found") notFound();
    throw err;
  });
  const offices = await api.offices({ procedureId: id }).catch(() => ({ items: [], count: 0 }));
  return (
    <LetterView
      procedureId={id}
      procedureName={detail.procedure.name}
      hasForm={(detail.procedure.formIds?.length ?? 0) > 0}
      offices={offices.items.map((o) => ({ id: o.id, name: o.name }))}
    />
  );
}
