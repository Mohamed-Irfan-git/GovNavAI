import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { DEFAULT_LANG, isLang, LANG_COOKIE } from "@/i18n/dictionaries";
import { api, ApiError, tryServer } from "@/lib/api";
import { fetchOffice } from "@/lib/offices";
import { OfficeDetailView } from "./office-detail-view";

export const metadata: Metadata = { title: "Office" };
export const dynamic = "force-dynamic";

export default async function OfficePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const langCookie = (await cookies()).get(LANG_COOKIE)?.value;
  // The language only picks the wording of Google's optional Places block.
  const lang = isLang(langCookie) ? langCookie : DEFAULT_LANG;
  const [office, procedures] = await Promise.all([
    fetchOffice(id, lang).catch((err: unknown) => {
      if (err instanceof ApiError && err.kind === "not_found") notFound();
      return null;
    }),
    tryServer(() => api.procedures()),
  ]);
  return <OfficeDetailView office={office} procedures={procedures?.items ?? []} placesLang={lang} />;
}
