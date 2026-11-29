import { api, tryServer } from "@/lib/api";
import { HomeView } from "./home-view";

export const dynamic = "force-dynamic";

export default function HomePage() {
  // Not awaited: the hero streams first and the cards follow (see HomeView).
  const procedures = tryServer(() => api.procedures()).then((data) => data?.items ?? null);
  return <HomeView procedures={procedures} />;
}
