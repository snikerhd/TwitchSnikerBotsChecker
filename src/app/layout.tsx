import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "@fontsource-variable/inter";
import "@fontsource-variable/space-grotesk";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: process.env.NEXT_PUBLIC_SITE_URL
    ? new URL(process.env.NEXT_PUBLIC_SITE_URL)
    : undefined,
  title: {
    default: "Sniker Bot Checker — Análise de Viewers e Bots na Twitch",
    template: "%s · Sniker Bot Checker",
  },
  description:
    "Analisa qualquer stream Twitch em tempo real: deteta bots, contas falsas, cruza audiências entre canais e obtém estatísticas detalhadas. Sem login, sem extensões.",
  openGraph: {
    title: "Sniker Bot Checker",
    description:
      "Deteta bots e analisa a audiência de qualquer canal Twitch em tempo real.",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
  },
};

export const viewport: Viewport = {
  themeColor: "#06060d",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="pt">
      <body className="antialiased">{children}</body>
    </html>
  );
}
