import { NextResponse } from "next/server";
import {
  checkFollowById,
  getChannelInfo,
  getViewerProfile,
  isValidLogin,
} from "@/lib/twitch-gql";

export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ login: string }> },
) {
  const { login } = await params;
  const normalized = login.trim().toLowerCase();

  if (!isValidLogin(normalized)) {
    return NextResponse.json(
      { error: "Nome de utilizador inválido" },
      { status: 400 },
    );
  }

  // ?channel=x → verifica se este viewer segue o canal em análise
  const channel = new URL(req.url).searchParams.get("channel");
  const channelLogin =
    channel && isValidLogin(channel) ? channel.trim().toLowerCase() : null;

  try {
    const [profile, channelInfo] = await Promise.all([
      getViewerProfile(normalized),
      channelLogin
        ? getChannelInfo(channelLogin).catch(() => null)
        : Promise.resolve(null),
    ]);
    if (!profile) {
      return NextResponse.json(
        { error: "Utilizador não encontrado" },
        { status: 404 },
      );
    }

    let followsChannel: boolean | null = null;
    let followedChannelAt: string | null = null;

    if (channelLogin) {
      // 1) A lista de seguidos (quando disponível) já traz a resposta
      const listHit = profile.following.find(
        (f) => f.login === channelLogin,
      );
      if (listHit) {
        followsChannel = true;
        followedChannelAt = listHit.followedAt || null;
      }

      // 2) Campo GQL follow(id:) — resposta definitiva quando a Twitch o aceita
      if (profile.id && channelInfo?.id) {
        const check = await checkFollowById(profile.id, channelInfo.id);
        if (check) {
          followsChannel = check.follows;
          followedChannelAt = check.followedAt ?? followedChannelAt;
        }
      }
    }

    return NextResponse.json({
      ...profile,
      followsChannel,
      followedChannelAt,
    });
  } catch {
    return NextResponse.json(
      { error: "Falha ao obter perfil" },
      { status: 502 },
    );
  }
}
