import { getScanStats } from "@/lib/scan-stats";
import LandingHome from "@/components/landing-home";

// Estatísticas da landing com ISR: a página fica em cache 60s em vez de
// consultar a DB a cada visita — muito mais rápida e leve.
export const revalidate = 60;

export default async function Page() {
  const stats = await getScanStats();
  return <LandingHome stats={stats} />;
}
