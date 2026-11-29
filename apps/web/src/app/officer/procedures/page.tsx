import type { Metadata } from "next";
import { OfficerComingSoon } from "@/components/officer/officer-shell";

export const metadata: Metadata = { title: "Procedure editor" };

export default function Page() {
  return <OfficerComingSoon title="officer.procedures" />;
}
