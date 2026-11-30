import type { Metadata } from "next";
import { dictionaries, LANGS } from "@/i18n/dictionaries";
import { OfflineView, type OfflineMessages } from "./offline-view";

export const metadata: Metadata = { title: "Offline", robots: { index: false } };

const MESSAGES = Object.fromEntries(
  LANGS.map((l) => [l, { title: dictionaries[l].offline.title, body: dictionaries[l].offline.body }]),
) as OfflineMessages;

/** Served by the service worker when a page was never saved and there is no connection. */
export default function OfflinePage() {
  return <OfflineView messages={MESSAGES} />;
}
