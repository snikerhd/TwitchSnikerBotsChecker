import { NextResponse } from "next/server";
import { getKickUsers, isValidKickSlug } from "@/lib/kick-api";

export const dynamic = "force-dynamic";

const MAX_USERS = 40;

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "JSON inválido" }, { status: 400 });
  }

  const usernames = (body as { users?: unknown })?.users;
  if (!Array.isArray(usernames)) {
    return NextResponse.json({ error: "Esperado { users: string[] }" }, { status: 400 });
  }

  const clean = [
    ...new Set(
      usernames
        .filter((u): u is string => typeof u === "string")
        .map((u) => u.trim().toLowerCase())
        .filter(isValidKickSlug),
    ),
  ].slice(0, MAX_USERS);

  try {
    const users = await getKickUsers(clean);
    return NextResponse.json({ users });
  } catch {
    // Sem perfis, a lista funciona na mesma com as heurísticas base
    return NextResponse.json({ users: [] });
  }
}
