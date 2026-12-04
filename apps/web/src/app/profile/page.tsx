import type { Metadata } from "next";
import { safeNext } from "@/lib/nav-history";
import { ProfileView } from "./profile-view";

export const metadata: Metadata = { title: "My profile" };

/** /profile[?next=/forms/<id>]: a form or letter can send the citizen here and get them back. */
export default async function ProfilePage({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const { next } = await searchParams;
  return <ProfileView next={safeNext(next)} />;
}
