import type { Metadata } from "next";
import { OfficerComingSoon } from "@/components/officer/officer-shell";

export const metadata: Metadata = { title: "Insights" };

export default function Page() {
  return <OfficerComingSoon title="officer.insights" />;
}
