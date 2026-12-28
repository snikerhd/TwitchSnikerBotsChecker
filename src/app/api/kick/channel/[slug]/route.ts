import { NextResponse } from "next/server";
import { getKickChannel, isValidKickSlug, KickError } from "@/lib/kick-api";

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
    const channel = await getKickChannel(normalized);
    if (!channel) {
      return NextResponse.json({ error: "Canal não encontrado" }, { status: 404 });
    }
    return NextResponse.json(channel);
  } catch (err) {
    if (err instanceof KickError && err.status === 404) {
      return NextResponse.json({ error: "Canal não encontrado" }, { status: 404 });
    }
    const message =
      err instanceof KickError ? err.message : "Falha ao contactar o Kick";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
