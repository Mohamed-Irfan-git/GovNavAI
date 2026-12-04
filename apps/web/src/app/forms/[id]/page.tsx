import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { api, ApiError } from "@/lib/api";
import { FormView } from "./form-view";

export const metadata: Metadata = { title: "Official form" };
export const dynamic = "force-dynamic";

/** /forms/<procedureId>[?form=<formId>]: find the procedure's official form and pre-fill it. */
export default async function FormPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ form?: string | string[] }>;
}) {
  const { id } = await params;
  const { form } = await searchParams;
  const detail = await api.procedure(id).catch((err: unknown) => {
    if (err instanceof ApiError && err.kind === "not_found") notFound();
    throw err;
  });
  return (
    <FormView
      key={typeof form === "string" ? form : "default"}
      procedureId={id}
      formIds={detail.procedure.formIds ?? []}
      preferred={typeof form === "string" ? form : null}
    />
  );
}
