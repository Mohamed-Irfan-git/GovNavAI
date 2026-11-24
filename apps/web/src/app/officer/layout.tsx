import type { Metadata } from "next";
import type { ReactNode } from "react";
import { OfficerShell } from "@/components/officer/officer-shell";
import { OfficerSessionProvider } from "@/lib/officer-session";

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default function OfficerLayout({ children }: { children: ReactNode }) {
  return (
    <OfficerSessionProvider>
      <OfficerShell>{children}</OfficerShell>
    </OfficerSessionProvider>
  );
}
