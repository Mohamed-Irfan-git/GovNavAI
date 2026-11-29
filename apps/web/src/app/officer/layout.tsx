import type { Metadata } from "next";
import { cookies } from "next/headers";
import type { ReactNode } from "react";
import { OfficerShell } from "@/components/officer/officer-shell";
import { I18nExtend } from "@/components/providers/i18n-provider";
import { DEFAULT_LANG, isLang, LANG_COOKIE, officerMessages } from "@/i18n/dictionaries";
import { OfficerSessionProvider } from "@/lib/officer-session";

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function OfficerLayout({ children }: { children: ReactNode }) {
  // Citizen pages are sent without the console's strings; they are added here.
  const langCookie = (await cookies()).get(LANG_COOKIE)?.value;
  const lang = isLang(langCookie) ? langCookie : DEFAULT_LANG;
  return (
    <I18nExtend lang={lang} messages={officerMessages(lang)}>
      <OfficerSessionProvider>
        <OfficerShell>{children}</OfficerShell>
      </OfficerSessionProvider>
    </I18nExtend>
  );
}
