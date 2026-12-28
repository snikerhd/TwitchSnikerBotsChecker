import { NextResponse } from "next/server";
import {
  getKickChannel,
  getKickMessages,
  isValidKickSlug,
  KickError,
} from "@/lib/kick-api";

export const dynamic = "force-dynamic";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ slug: string }> },
) {
  const { slug } = await params;
  const normalized = slug.trim().toLowerCase();

  if (!isValidKickSlug(normalized)) {
    return NextResponse.json({ error: "Nome de canal inválido" }, { status: 400 });
  }

  try {
    // Resolve slug → id numérico (com cache de 15s no servidor)
    const channel = await getKickChannel(normalized);
    if (!channel || !channel.id) {
      return NextResponse.json({ error: "Canal não encontrado" }, { status: 404 });
    }

    const page = await getKickMessages(channel.id);
    return NextResponse.json({
      channelId: channel.id,
      viewers: channel.livestream?.viewers ?? 0,
      messages: page.messages,
    });
  } catch (err) {
    if (err instanceof KickError && err.status === 404) {
      return NextResponse.json({ error: "Canal não encontrado" }, { status: 404 });
    }
    const message =
      err instanceof KickError ? err.message : "Falha ao contactar o Kick";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
