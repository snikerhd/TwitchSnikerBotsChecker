import type { Metadata } from "next";
import { notFound } from "next/navigation";
import KickApp from "./kick-app";

export const dynamic = "force-dynamic";

interface Props {
  params: Promise<{ channel: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { channel } = await params;
  return {
    title: `${channel} no Kick — análise de chat e bots`,
    description: `Análise em tempo real do chat de ${channel} no Kick: deteção de contas suspeitas, ondas de spam e mensagens ao vivo.`,
  };
}

export default async function KickScanPage({ params }: Props) {
  const { channel } = await params;
  const normalized = channel.trim().toLowerCase();

  if (!/^[a-z0-9_]{2,25}$/.test(normalized)) notFound();

  return <KickApp channel={normalized} />;
}
