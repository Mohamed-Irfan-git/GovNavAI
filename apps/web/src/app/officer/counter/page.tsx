import type { Metadata } from "next";
import { CounterView } from "@/components/counter/counter-view";

export const metadata: Metadata = { title: "Counter view" };

export default function Page() {
  return <CounterView />;
}
