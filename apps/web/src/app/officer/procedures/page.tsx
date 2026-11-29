import type { Metadata } from "next";
import { ProceduresConsole } from "@/components/editor/procedures-console";

export const metadata: Metadata = { title: "Procedure editor", robots: { index: false } };

export default function Page() {
  return <ProceduresConsole />;
}
