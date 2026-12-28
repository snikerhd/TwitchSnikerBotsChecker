import "server-only";

/**
 * Cliente server-side para os endpoints públicos (não-oficiais) do Kick.
 *
 * Limitações conhecidas face à Twitch:
 *  - O Kick NÃO expõe a lista de viewers/chatters — apenas quem escreve
 *    mensagens (endpoint REST de mensagens recentes).
 *  - NÃO expõe a data de criação das contas — a deteção de bots assenta em
 *    heurísticas por conta e em ondas de spam, não em picos de criação.
 *  - Os endpoints /api/v2 são não-oficiais e protegidos por Cloudflare;
 *    usamos headers de browser e degradamos com erro claro se bloquearem.
 *
 * Docs comunitárias: kick.com/api/v2/channels/{slug} (canal + chatroom),
 * kick.com/api/v2/channels/{id}/messages (últimas mensagens + cursor).
 */

const KICK_API_BASE = "https://kick.com/api/v2";

// Headers de browser — sem eles o Cloudflare responde 403 na maioria dos casos.
const BROWSER_HEADERS: Record<string, string> = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Accept: "application/json, text/plain, */*",
  "Accept-Language": "pt-PT,pt;q=0.9,en;q=0.8",
  Referer: "https://kick.com/",
  "Sec-Fetch-Dest": "empty",
  "Sec-Fetch-Mode": "cors",
  "Sec-Fetch-Site": "same-origin",
};

const SLUG_RE = /^[a-zA-Z0-9_]{2,25}$/;

export function isValidKickSlug(slug: string): boolean {
  return SLUG_RE.test(slug);
}

export class KickError extends Error {
  constructor(
    message: string,
    public readonly status?: number,
    public readonly blocked?: boolean,
  ) {
    super(message);
    this.name = "KickError";
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function kickFetch<T>(path: string, attempt = 0): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12_000);
  try {
    const res = await fetch(`${KICK_API_BASE}${path}`, {
      headers: BROWSER_HEADERS,
      cache: "no-store",
      signal: controller.signal,
    });

    if (!res.ok) {
      if (res.status === 403 || res.status === 429) {
        // Cloudflare / rate limit — repetir uma vez com backoff
        if (attempt < 1) {
          await sleep(600 + Math.random() * 400);
          return kickFetch<T>(path, attempt + 1);
        }
        throw new KickError(
          res.status === 403
            ? "O Kick está a bloquear pedidos do nosso servidor (Cloudflare)"
            : "Limite de pedidos do Kick atingido — tenta novamente",
          res.status,
          true,
        );
      }
      if (res.status === 404) {
        throw new KickError("Canal não encontrado", 404);
      }
      throw new KickError(`O Kick respondeu ${res.status}`, res.status);
    }

    const text = await res.text();
    if (!text) throw new KickError("Resposta vazia do Kick", 502);
    return JSON.parse(text) as T;
  } catch (err) {
    if (err instanceof KickError) throw err;
    if (attempt < 1) {
      await sleep(500);
      return kickFetch<T>(path, attempt + 1);
    }
    throw new KickError(
      err instanceof Error && err.name === "AbortError"
        ? "O Kick demorou demasiado a responder"
        : "Falha ao contactar o Kick",
      502,
    );
  } finally {
    clearTimeout(timeout);
  }
}

/* ─── Cache + coalescing (partilhado entre visitantes) ─── */

function createTtlCache<T>(ttlMs: number, maxEntries = 2_000) {
  const map = new Map<string, { value: T; expires: number }>();
  return {
    get(key: string): T | undefined {
      const hit = map.get(key);
      if (!hit) return undefined;
      if (Date.now() > hit.expires) {
        map.delete(key);
        return undefined;
      }
      return hit.value;
    },
    set(key: string, value: T): void {
      map.delete(key);
      map.set(key, { value, expires: Date.now() + ttlMs });
      if (map.size > maxEntries) {
        const oldest = map.keys().next().value;
        if (oldest !== undefined) map.delete(oldest);
      }
    },
  };
}

const inflight = new Map<string, Promise<unknown>>();
async function coalesce<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const existing = inflight.get(key) as Promise<T> | undefined;
  if (existing) return existing;
  const p = fn().finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

const channelCache = createTtlCache<KickChannelInfo>(15_000, 500);
const userCache = createTtlCache<KickUserInfo>(15 * 60_000, 10_000);
const messagesCache = createTtlCache<KickMessagesPage>(3_000, 200);

/* ─── Tipos públicos ─── */

export interface KickLivestream {
  title: string;
  viewers: number;
  category: string;
  startedAt: string | null;
}

export interface KickChannelInfo {
  id: number;
  chatroomId: number;
  slug: string;
  username: string;
  avatar: string;
  banner: string;
  bio: string;
  followers: number;
  verified: boolean;
  createdAt: string | null;
  livestream: KickLivestream | null;
}

export interface KickMessage {
  id: string;
  content: string;
  createdAt: string | null;
  senderId: number;
  username: string;
  color: string;
}

export interface KickMessagesPage {
  messages: KickMessage[];
}

export interface KickUserInfo {
  username: string;
  avatar: string;
  bio: string;
  followers: number;
  verified: boolean;
  createdAt: string | null;
}

/* ─── Canal ─── */

export async function getKickChannel(
  slug: string,
): Promise<KickChannelInfo | null> {
  const key = slug.toLowerCase();
  const cached = channelCache.get(key);
  if (cached) return cached;

  return coalesce(`kick-channel:${key}`, async () => {
    const raw = (await kickFetch<Record<string, any>>(
      `/channels/${encodeURIComponent(key)}`,
    )) as Record<string, any>;

    if (!raw || (!raw.id && !raw.chatroom)) {
      // Pode ser {"message": "Channel not found"} com 200
      const msg = String(raw?.message ?? "");
      if (/not found|não encontrado/i.test(msg)) return null;
      return null;
    }

    const user = raw.user ?? {};
    const live = raw.livestream ?? null;

    const info: KickChannelInfo = {
      id: Number(raw.id ?? 0),
      chatroomId: Number(raw.chatroom?.id ?? raw.chatroom_id ?? 0),
      slug: String(raw.slug ?? key),
      username: String(user.username ?? raw.slug ?? key),
      avatar: String(user.profile_pic ?? raw.profile_image ?? ""),
      banner: String(raw.banner_image ?? raw.banner ?? ""),
      bio: String(user.bio ?? raw.bio ?? ""),
      followers: Number(
        raw.followers_count ?? raw.followersCount ?? user.followers_count ?? 0,
      ),
      verified: Boolean(raw.verified ?? user.verified ?? false),
      createdAt: user.created_at ?? raw.created_at ?? null,
      livestream: live
        ? {
            title: String(live.session_title ?? live.title ?? ""),
            viewers: Number(live.viewer_count ?? live.viewers ?? 0),
            category: String(
              live.categories?.[0]?.name ?? live.category ?? "",
            ),
            startedAt: live.created_at ?? live.start_time ?? null,
          }
        : null,
    };
    channelCache.set(key, info);
    return info;
  });
}

/* ─── Mensagens recentes do chat ─── */

function normalizeMessage(m: any): KickMessage | null {
  const sender = m?.sender ?? {};
  const username = String(sender.username ?? m?.username ?? "").trim();
  if (!username) return null;
  const identity = sender.identity ?? {};
  return {
    id: String(m?.id ?? `${username}-${m?.created_at ?? ""}`),
    content: String(m?.content ?? ""),
    createdAt: m?.created_at ?? null,
    senderId: Number(sender.id ?? 0),
    username,
    color: String(identity.color ?? "#a970ff"),
  };
}

export async function getKickMessages(
  channelId: number,
): Promise<KickMessagesPage> {
  const cacheKey = `msg:${channelId}`;
  const cached = messagesCache.get(cacheKey);
  if (cached) return cached;

  return coalesce(`kick-messages:${channelId}`, async () => {
    const raw = (await kickFetch<any>(`/channels/${channelId}/messages`)) as any;

    // O formato exato varia (array direto, {data:[...]}, {messages:[...]})
    const list: any[] = Array.isArray(raw)
      ? raw
      : Array.isArray(raw?.data)
        ? raw.data
        : Array.isArray(raw?.messages)
          ? raw.messages
          : [];

    const messages = list
      .map(normalizeMessage)
      .filter((m): m is KickMessage => m !== null);

    const page: KickMessagesPage = { messages };
    messagesCache.set(cacheKey, page);
    return page;
  });
}

/* ─── Perfil de utilizador (via endpoint do canal próprio) ─── */

export async function getKickUser(
  username: string,
): Promise<KickUserInfo | null> {
  const key = username.toLowerCase();
  const cached = userCache.get(key);
  if (cached) return cached;

  return coalesce(`kick-user:${key}`, async () => {
    try {
      const raw = (await kickFetch<Record<string, any>>(
        `/channels/${encodeURIComponent(key)}`,
      )) as Record<string, any>;
      if (!raw || (!raw.id && !raw.user)) return null;
      const user = raw.user ?? {};
      const info: KickUserInfo = {
        username: String(user.username ?? raw.slug ?? key),
        avatar: String(user.profile_pic ?? raw.profile_image ?? ""),
        bio: String(user.bio ?? ""),
        followers: Number(raw.followers_count ?? raw.followersCount ?? 0),
        verified: Boolean(raw.verified ?? user.verified ?? false),
        createdAt: user.created_at ?? null,
      };
      userCache.set(key, info);
      return info;
    } catch (err) {
      if (err instanceof KickError && err.status === 404) return null;
      throw err;
    }
  });
}

export async function getKickUsers(
  usernames: string[],
): Promise<KickUserInfo[]> {
  const unique = [...new Set(usernames.filter(isValidKickSlug))];
  const out: KickUserInfo[] = [];

  // Só os que não estão em cache; com paralelismo limitado para não bater
  // no rate limit do Kick (~100 pedidos / 10s por IP).
  const missing: string[] = [];
  for (const u of unique) {
    const hit = userCache.get(u.toLowerCase());
    if (hit) out.push(hit);
    else missing.push(u);
  }

  const BATCH = 10;
  for (let i = 0; i < missing.length; i += BATCH) {
    const group = missing.slice(i, i + BATCH);
    const results = await Promise.allSettled(
      group.map((u) => getKickUser(u)),
    );
    for (const r of results) {
      if (r.status === "fulfilled" && r.value) out.push(r.value);
    }
  }

  return out;
}
