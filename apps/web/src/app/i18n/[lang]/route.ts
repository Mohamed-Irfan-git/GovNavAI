import { dictionaries, isLang, LANGS } from "@/i18n/dictionaries";

/** One language's full messages, fetched by the I18nProvider when the citizen switches language. */
export const dynamic = "force-static";
export const dynamicParams = false;

export function generateStaticParams() {
  return LANGS.map((lang) => ({ lang }));
}

export async function GET(_req: Request, { params }: { params: Promise<{ lang: string }> }) {
  const { lang } = await params;
  if (!isLang(lang)) return new Response("Not found", { status: 404 });
  return Response.json(dictionaries[lang], {
    headers: { "cache-control": "public, max-age=3600, stale-while-revalidate=86400" },
  });
}
