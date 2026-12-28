"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowLeft,
  BadgeCheck,
  Bot,
  CircleAlert,
  Download,
  Eye,
  Gamepad2,
  History,
  LayoutDashboard,
  Loader2,
  MessageSquare,
  Pause,
  Play,
  RefreshCw,
  Search,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Users,
} from "lucide-react";
import {
  normalizeKickMessage,
  scoreKickHeuristics,
  type KickHeuristicResult,
} from "@/lib/kick-detector";
import { formatCompact, formatNumber } from "@/lib/format";
import KickIcon from "@/components/kick-icon";

/* ─── Tipos ─── */

interface KickChannel {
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
  livestream: { title: string; viewers: number; category: string; startedAt: string | null } | null;
}

interface KickMsg {
  id: string;
  content: string;
  createdAt: string | null;
  senderId: number;
  username: string;
  color: string;
}

interface KickUserProfile {
  username: string;
  avatar: string;
  bio: string;
  followers: number;
  verified: boolean;
  createdAt: string | null;
}

type Status = "bot" | "suspeito" | "ok";

interface ChatUser {
  username: string;
  avatar: string;
  bio: string;
  followers: number;
  verified: boolean;
  accountAgeDays: number | null;
  messageCount: number;
  spamHits: number;
  color: string;
  firstSeen: number;
  lastSeen: number;
  score: number;
  reasons: string[];
  status: Status;
  profileFetched: boolean;
}

interface FeedMessage {
  id: string;
  username: string;
  content: string;
  color: string;
  time: string;
  flagged: boolean;
}

type TabId = "resumo" | "viewers" | "mensagens";

const getAgeDays = (iso: string | null): number | null => {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return null;
  return Math.floor((Date.now() - t) / 86400000);
};

const fmtClock = () =>
  new Date().toLocaleTimeString("pt-PT", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

function exportCsv(users: ChatUser[], channel: string) {
  const header = "username;seguidores;mensagens;spam_hits;score;estado";
  const rows = users.map((u) =>
    [u.username, u.followers, u.messageCount, u.spamHits, u.score, u.status].join(";"),
  );
  const blob = new Blob(["\uFEFF" + [header, ...rows].join("\n")], {
    type: "text/csv;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `sniker-kick-${channel}-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

/* ─── Cronómetro isolado ─── */
function LiveElapsed({ running }: { running: boolean }) {
  const [secs, setSecs] = useState(0);
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setSecs((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [running]);
  return (
    <>
      {String(Math.floor(secs / 60)).padStart(2, "0")}:{String(secs % 60).padStart(2, "0")}
    </>
  );
}

/* ─── Componente principal ─── */

export default function KickApp({ channel }: { channel: string }) {
  const [channelInfo, setChannelInfo] = useState<KickChannel | null>(null);
  const [phase, setPhase] = useState<"loading" | "ready" | "error">("loading");
  const [loadError, setLoadError] = useState("");
  const [isTracking, setIsTracking] = useState(false);
  const [apiStatus, setApiStatus] = useState<"ok" | "fetching" | "error">("ok");
  const [notice, setNotice] = useState("");
  const [activeTab, setActiveTab] = useState<TabId>("resumo");
  const [viewers, setViewers] = useState(0);
  const [messagesRead, setMessagesRead] = useState(0);
  const [cycles, setCycles] = useState(0);

  const [users, setUsers] = useState<ChatUser[]>([]);
  const [feed, setFeed] = useState<FeedMessage[]>([]);
  const [spamWaves, setSpamWaves] = useState<{ content: string; senders: string[] }[]>([]);

  // filtros
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | Status>("all");
  const [sortBy, setSortBy] = useState<"score" | "messages" | "name" | "followers">("score");
  const [showCount, setShowCount] = useState(24);

  const [toast, setToast] = useState<{ id: number; msg: string } | null>(null);

  // Fonte de verdade mutável — apenas lida/escrita em callbacks
  const usersRef = useRef(new Map<string, ChatUser>());
  const messagesRef = useRef(new Map<string, KickMsg>());
  const channelInfoRef = useRef<KickChannel | null>(null);
  const trackingRef = useRef(false);
  const inFlightRef = useRef(false);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    document.title = `${channel} no Kick · Sniker Bot Checker`;
    return () => {
      document.title = "Sniker Bot Checker";
    };
  }, [channel]);

  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(id);
  }, [toast]);

  const showToast = useCallback((msg: string) => {
    setToast({ id: Date.now(), msg });
  }, []);

  /* ─── Análise: scores + ondas de spam ─── */
  const recomputeAnalysis = useCallback(() => {
    const msgs = [...messagesRef.current.values()];

    // Ondas de spam: mesma mensagem normalizada por >= 3 contas distintas
    const byContent = new Map<string, Set<string>>();
    for (const m of msgs) {
      const norm = normalizeKickMessage(m.content);
      if (norm.length < 3) continue;
      let senders = byContent.get(norm);
      if (!senders) {
        senders = new Set();
        byContent.set(norm, senders);
      }
      senders.add(m.username);
    }

    const waveContents = new Set<string>();
    const waves: { content: string; senders: string[] }[] = [];
    for (const [norm, senders] of byContent) {
      if (senders.size >= 3) {
        waveContents.add(norm);
        waves.push({ content: norm, senders: [...senders] });
      }
    }
    waves.sort((a, b) => b.senders.length - a.senders.length);
    setSpamWaves(waves.slice(0, 6));

    // Spam hits por utilizador
    const spamHitsByUser = new Map<string, number>();
    for (const w of waves) {
      for (const u of w.senders) {
        spamHitsByUser.set(u, (spamHitsByUser.get(u) ?? 0) + 1);
      }
    }

    // Scores
    for (const u of usersRef.current.values()) {
      const h: KickHeuristicResult = scoreKickHeuristics({
        username: u.username,
        avatar: u.avatar,
        bio: u.bio,
        followers: u.followers,
        verified: u.verified,
        accountAgeDays: u.accountAgeDays,
        messageCount: u.messageCount,
        spamHits: spamHitsByUser.get(u.username) ?? 0,
      });
      u.score = h.score;
      u.reasons = h.reasons;
      u.status = h.level;
      u.spamHits = spamHitsByUser.get(u.username) ?? 0;
    }

    setUsers([...usersRef.current.values()]);

    // Feed com flag de onda
    const recent = msgs
      .slice()
      .sort((a, b) => (a.createdAt ?? "").localeCompare(b.createdAt ?? ""))
      .slice(-60);
    setFeed(
      recent.map((m) => ({
        id: m.id,
        username: m.username,
        content: m.content,
        color: m.color,
        time: fmtClock(),
        flagged: waveContents.has(normalizeKickMessage(m.content)),
      })),
    );
  }, []);

  /* ─── Ciclo de recolha ─── */
  const doFetch = useCallback(async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setApiStatus("fetching");
    try {
      const res = await fetch(`/api/kick/messages/${encodeURIComponent(channel)}`);
      if (!res.ok) {
        const err = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(err?.error ?? "Falha a obter mensagens");
      }
      const data = (await res.json()) as { messages: KickMsg[]; viewers: number };

      if (data.viewers > 0) setViewers(data.viewers);

      const now = Date.now();
      for (const m of data.messages) {
        if (messagesRef.current.has(m.id)) {
          // atualiza cor, caso mude
          continue;
        }
        messagesRef.current.set(m.id, m);

        const existing = usersRef.current.get(m.username);
        if (existing) {
          existing.messageCount++;
          existing.lastSeen = now;
          existing.color = m.color || existing.color;
        } else {
          usersRef.current.set(m.username, {
            username: m.username,
            avatar: "",
            bio: "",
            followers: 0,
            verified: false,
            accountAgeDays: null,
            messageCount: 1,
            spamHits: 0,
            color: m.color,
            firstSeen: now,
            lastSeen: now,
            score: 0,
            reasons: [],
            status: "ok",
            profileFetched: false,
          });
        }
      }

      // Poda: mensagens antigas saem do mapa (mantém ~300 recentes)
      if (messagesRef.current.size > 300) {
        const sorted = [...messagesRef.current.entries()].sort((a, b) =>
          (a[1].createdAt ?? "").localeCompare(b[1].createdAt ?? ""),
        );
        for (let i = 0; i < sorted.length - 300; i++) {
          messagesRef.current.delete(sorted[i][0]);
        }
      }

      // Perfis de utilizadores novos (máx. 25 por ciclo)
      const missing = [...usersRef.current.values()]
        .filter((u) => !u.profileFetched)
        .slice(0, 25)
        .map((u) => u.username);

      if (missing.length > 0) {
        try {
          const r = await fetch("/api/kick/users", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ users: missing }),
          });
          if (r.ok) {
            const { users: profiles } = (await r.json()) as { users: KickUserProfile[] };
            const byName = new Map(profiles.map((p) => [p.username.toLowerCase(), p]));
            for (const name of missing) {
              const u = usersRef.current.get(name);
              const p = byName.get(name.toLowerCase());
              if (u && p) {
                u.avatar = p.avatar;
                u.bio = p.bio;
                u.followers = p.followers;
                u.verified = p.verified;
                u.accountAgeDays = getAgeDays(p.createdAt);
              }
              if (u) u.profileFetched = true;
            }
          } else {
            // marca na mesma para não repetir no próximo ciclo imediatamente
            for (const name of missing) {
              const u = usersRef.current.get(name);
              if (u) u.profileFetched = true;
            }
          }
        } catch {
          /* perfis falham silenciosamente — heurísticas base continuam */
          for (const name of missing) {
            const u = usersRef.current.get(name);
            if (u) u.profileFetched = true;
          }
        }
      }

      // Poda de utilizadores silenciosos há mais de 15 min
      const cutoff = now - 15 * 60 * 1000;
      for (const [key, u] of usersRef.current) {
        if (u.lastSeen < cutoff && u.messageCount < 2) usersRef.current.delete(key);
      }

      recomputeAnalysis();
      setMessagesRead(messagesRef.current.size);
      setCycles((c) => c + 1);
      setApiStatus("ok");
      setNotice("");
    } catch (e) {
      setApiStatus("error");
      setNotice(e instanceof Error ? e.message : "Falha num ciclo de recolha — a tentar novamente…");
    } finally {
      inFlightRef.current = false;
    }
  }, [channel, recomputeAnalysis]);

  const startTracking = useCallback(() => {
    if (trackingRef.current) return;
    trackingRef.current = true;
    setIsTracking(true);
    void doFetch();
    pollRef.current = setInterval(() => {
      if (trackingRef.current) void doFetch();
    }, 10_000);
  }, [doFetch]);

  const stopTracking = useCallback(() => {
    trackingRef.current = false;
    setIsTracking(false);
    if (pollRef.current) clearInterval(pollRef.current);
  }, []);

  // Carrega canal e auto-inicia o tracking
  useEffect(() => {
    let cancelled = false;
    fetch(`/api/kick/channel/${encodeURIComponent(channel)}`)
      .then(async (r) => {
        if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? "Erro");
        return r.json();
      })
      .then((info: KickChannel) => {
        if (cancelled) return;
        channelInfoRef.current = info;
        setChannelInfo(info);
        setViewers(info.livestream?.viewers ?? 0);
        setPhase("ready");
        startTracking();
      })
      .catch((e) => {
        if (cancelled) return;
        setLoadError(e.message ?? "Falha ao carregar");
        setPhase("error");
      });
    return () => {
      cancelled = true;
      stopTracking();
    };
  }, [channel, startTracking, stopTracking]);

  // "/" foca a pesquisa
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      e.preventDefault();
      setActiveTab("viewers");
      searchInputRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  /* ─── Dados derivados ─── */
  const filtered = useMemo(() => {
    let arr = users;
    if (search) {
      const q = search.toLowerCase();
      arr = arr.filter((u) => u.username.toLowerCase().includes(q));
    }
    if (statusFilter !== "all") arr = arr.filter((u) => u.status === statusFilter);
    const sorted = [...arr].sort((a, b) => {
      switch (sortBy) {
        case "score":
          return b.score - a.score;
        case "messages":
          return b.messageCount - a.messageCount;
        case "followers":
          return b.followers - a.followers;
        default:
          return a.username.localeCompare(b.username);
      }
    });
    return sorted;
  }, [users, search, statusFilter, sortBy]);

  const counts = useMemo(() => {
    let bots = 0,
      susp = 0;
    for (const u of users) {
      if (u.status === "bot") bots++;
      else if (u.status === "suspeito") susp++;
    }
    return {
      total: users.length,
      bots,
      susp,
      ok: users.length - bots - susp,
      flagged: bots + susp,
    };
  }, [users]);

  const topSuspects = useMemo(
    () =>
      users
        .filter((u) => u.status !== "ok")
        .sort((a, b) => b.score - a.score)
        .slice(0, 12),
    [users],
  );

  const onShare = useCallback(async () => {
    const url = window.location.href;
    const name = channelInfo?.username ?? channel;
    if (navigator.share) {
      try {
        await navigator.share({
          title: `${name} no Kick · Sniker Bot Checker`,
          text: `Análise do chat de ${name} no Kick`,
          url,
        });
        return;
      } catch {
        /* cancelado */
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      showToast("Link copiado para a área de transferência");
    } catch {
      showToast(url);
    }
  }, [channel, channelInfo, showToast]);

  /* ─── Render ─── */
  const tabs: { id: TabId; label: string; icon: LucideIcon; badge?: string }[] = [
    { id: "resumo", label: "Resumo", icon: LayoutDashboard },
    { id: "viewers", label: "Contas", icon: Users, badge: counts.total ? String(counts.total) : undefined },
    { id: "mensagens", label: "Mensagens", icon: MessageSquare, badge: messagesRead ? String(messagesRead) : undefined },
  ];

  if (phase === "loading") {
    return (
      <div className="relative flex min-h-svh items-center justify-center">
        <div className="pointer-events-none absolute inset-0"><div className="absolute inset-0 bg-grid" /></div>
        <div className="flex flex-col items-center gap-4">
          <Loader2 className="h-10 w-10 animate-spin text-[#53fc18]" />
          <p className="text-sm text-zinc-400">A ligar a <span className="font-semibold text-white">kick.com/{channel}</span>…</p>
          <p className="text-xs text-zinc-600">Análise experimental do chat do Kick</p>
        </div>
      </div>
    );
  }

  if (phase === "error") {
    return (
      <div className="relative flex min-h-svh items-center justify-center px-4">
        <div className="pointer-events-none absolute inset-0"><div className="absolute inset-0 bg-grid" /></div>
        <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }}
          className="glass max-w-md rounded-3xl p-8 text-center">
          <CircleAlert className="mx-auto h-10 w-10 text-red-400" />
          <h1 className="font-display mt-4 text-xl font-bold text-white">{loadError}</h1>
          <p className="mt-2 text-sm text-zinc-400">
            Verifica se o canal existe no Kick. Se o erro for do Cloudflare, o Kick
            pode estar a bloquear pedidos do nosso servidor temporariamente.
          </p>
          <div className="mt-6 flex items-center justify-center gap-3">
            <Link href="/" className="flex items-center gap-2 rounded-xl border border-white/10 px-4 py-2.5 text-sm text-zinc-300 transition hover:border-white/20 hover:text-white">
              <ArrowLeft className="h-4 w-4" /> Voltar
            </Link>
            <button onClick={() => window.location.reload()}
              className="flex items-center gap-2 rounded-xl bg-gradient-to-r from-[#53fc18] to-emerald-500 px-4 py-2.5 text-sm font-semibold text-black transition hover:brightness-110">
              <RefreshCw className="h-4 w-4" /> Tentar de novo
            </button>
          </div>
        </motion.div>
      </div>
    );
  }

  const flaggedPct = counts.total > 0 ? Math.round((counts.flagged / counts.total) * 100) : 0;

  return (
    <div className="relative min-h-svh pb-10">
      <div className="pointer-events-none fixed inset-0">
        <div className="absolute inset-0 bg-grid" />
        <div className="absolute -top-32 left-1/2 h-[380px] w-[720px] -translate-x-1/2 rounded-full bg-[#53fc18]/8 blur-[130px]" />
      </div>

      {/* Header */}
      <header className="sticky top-0 z-40 border-b border-white/5 bg-void/80 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-[1400px] items-center gap-3 px-4 sm:px-6">
          <Link href="/" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/10 text-zinc-400 transition hover:border-white/25 hover:text-white" aria-label="Voltar">
            <ArrowLeft className="h-4 w-4" />
          </Link>

          {channelInfo?.avatar ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={channelInfo.avatar} alt="" className="h-9 w-9 shrink-0 rounded-full object-cover" />
          ) : (
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#53fc18]/15 font-bold text-[#53fc18]">
              {channel.charAt(0).toUpperCase()}
            </div>
          )}

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <a href={`https://kick.com/${channel}`} target="_blank" rel="noreferrer"
                className="font-display truncate text-[15px] font-bold text-white hover:text-[#53fc18]">
                {channelInfo?.username ?? channel}
              </a>
              {channelInfo?.verified && <BadgeCheck className="h-4 w-4 shrink-0 text-[#53fc18]" />}
              {channelInfo?.livestream && (
                <span className="flex shrink-0 items-center gap-1 rounded-full bg-red-500/15 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-red-400">
                  <span className="live-dot h-1.5 w-1.5 rounded-full bg-red-500" /> Live
                </span>
              )}
              <span className="hidden shrink-0 items-center gap-1 rounded-full bg-[#53fc18]/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#53fc18] sm:flex">
                <KickIcon className="h-2.5 w-2.5" /> Kick
              </span>
            </div>
            <div className="flex items-center gap-2 text-[11px] text-zinc-500">
              {channelInfo?.livestream ? (
                <span className="flex items-center gap-1 truncate">
                  <Gamepad2 className="h-3 w-3 shrink-0" /> {channelInfo.livestream.category || "Ao vivo"}
                </span>
              ) : (
                <span>Offline — o chat não anda sem stream</span>
              )}
              {channelInfo && channelInfo.followers > 0 && (
                <span className="hidden shrink-0 items-center gap-1 md:flex">
                  <span className="text-zinc-600">·</span>
                  {formatCompact(channelInfo.followers)} seguidores
                </span>
              )}
            </div>
          </div>

          <div className="hidden items-center gap-4 text-xs text-zinc-400 md:flex">
            <span className="flex items-center gap-1.5">
              <Eye className="h-3.5 w-3.5 text-[#53fc18]" />
              {formatCompact(viewers)}
            </span>
            <span className="flex items-center gap-1.5">
              <MessageSquare className={`h-3.5 w-3.5 ${apiStatus === "error" ? "text-red-400" : apiStatus === "fetching" ? "text-amber-400" : "text-[#53fc18]"}`} />
              ciclo {cycles}
            </span>
            <span className="flex items-center gap-1.5">
              <History className="h-3.5 w-3.5" />
              <LiveElapsed running={isTracking} />
            </span>
          </div>

          <button
            onClick={onShare}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/10 text-zinc-400 transition hover:border-[#53fc18]/40 hover:text-[#53fc18] active:scale-95"
            aria-label="Partilhar análise"
            title="Partilhar esta análise"
          >
            <Share2 className="h-4 w-4" />
          </button>

          <button
            onClick={isTracking ? stopTracking : startTracking}
            className={`flex shrink-0 items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition active:scale-[0.98] ${
              isTracking
                ? "border border-white/15 text-zinc-200 hover:border-red-400/40 hover:text-red-300"
                : "bg-gradient-to-r from-[#53fc18] to-emerald-500 text-black hover:brightness-110"
            }`}
          >
            {isTracking ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
            <span className="hidden sm:inline">{isTracking ? "Pausar" : "Retomar"}</span>
          </button>
        </div>
      </header>

      <main className="relative z-10 mx-auto max-w-[1400px] px-4 pt-6 sm:px-6">
        {notice && (
          <div className="mb-4 flex items-center gap-2 rounded-xl border border-amber-500/20 bg-amber-500/10 px-4 py-2.5 text-sm text-amber-300">
            <CircleAlert className="h-4 w-4 shrink-0" /> {notice}
          </div>
        )}

        {/* Badge experimental */}
        <div className="mb-4 flex items-center gap-2 rounded-xl border border-[#53fc18]/20 bg-[#53fc18]/[0.05] px-4 py-2.5 text-xs leading-relaxed text-zinc-300">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-[#53fc18]/15 text-[#53fc18]">
            <KickIcon className="h-3 w-3" />
          </span>
          Análise do Kick em <strong className="text-white">beta</strong>: o Kick não expõe a lista de
          viewers nem a data de criação das contas, por isso a deteção cobre só quem <strong className="text-white">escreve no chat</strong>.
        </div>

        {/* Tabs */}
        <div className="mb-6 flex gap-1.5 overflow-x-auto rounded-2xl border border-white/5 bg-white/[0.02] p-1.5">
          {tabs.map((t) => (
            <button key={t.id} onClick={() => setActiveTab(t.id)}
              className={`flex flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-xl px-4 py-2.5 text-sm font-medium transition ${
                activeTab === t.id ? "bg-[#53fc18]/15 text-white" : "text-zinc-400 hover:bg-white/5 hover:text-zinc-200"
              }`}>
              <t.icon className="h-4 w-4" />
              {t.label}
              {t.badge && (
                <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${t.id === "viewers" && counts.bots ? "bg-red-500/25 text-red-300" : "bg-white/10 text-zinc-300"}`}>
                  {t.badge}
                </span>
              )}
            </button>
          ))}
        </div>

        <AnimatePresence mode="wait">
          {/* ════ RESUMO ════ */}
          {activeTab === "resumo" && (
            <motion.div key="resumo" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.25 }}>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
                {[
                  { label: "Viewers na stream", value: formatCompact(viewers), icon: Eye, cls: "text-[#53fc18]", sub: undefined as string | undefined },
                  { label: "Contas que falaram", value: formatCompact(counts.total), icon: Users, cls: "text-sky-400", sub: "no período de análise" },
                  { label: "Mensagens lidas", value: formatCompact(messagesRead), icon: MessageSquare, cls: "text-zinc-300", sub: undefined as string | undefined },
                  { label: "Ondas de spam", value: String(spamWaves.length), icon: ShieldAlert, cls: spamWaves.length > 0 ? "text-red-400" : "text-emerald-400", sub: "mensagem repetida por 3+ contas" },
                  { label: "Contas sinalizadas", value: formatCompact(counts.flagged), icon: Bot, cls: "text-red-400", sub: counts.susp ? `${counts.bots} bots + ${counts.susp} suspeitas` : "bots prováveis" },
                  { label: "% sinalizada", value: `${flaggedPct}%`, icon: ShieldAlert, cls: flaggedPct > 30 ? "text-red-400" : flaggedPct > 10 ? "text-amber-400" : "text-emerald-400", sub: counts.total > 0 ? `${formatNumber(counts.flagged)} de ${formatNumber(counts.total)} que falaram` : undefined },
                ].map((s, i) => (
                  <motion.div key={s.label} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.04 }}
                    className="glass rounded-2xl p-4">
                    <s.icon className={`h-4 w-4 ${s.cls}`} />
                    <div className="font-display mt-2 text-2xl font-bold text-white">{s.value}</div>
                    <div className="text-[11px] uppercase tracking-wider text-zinc-500">{s.label}</div>
                    {s.sub && <div className="mt-0.5 text-[10px] text-zinc-500">{s.sub}</div>}
                  </motion.div>
                ))}
              </div>

              {/* Como ler */}
              {counts.total > 0 && (
                <div className={`mt-3 flex items-start gap-2.5 rounded-xl border px-4 py-3 text-xs leading-relaxed ${
                  counts.total < 15
                    ? "border-amber-500/25 bg-amber-500/[0.07] text-amber-200"
                    : "border-white/5 bg-white/[0.02] text-zinc-400"
                }`}>
                  {counts.total < 15 ? (
                    <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                  ) : (
                    <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-zinc-500" />
                  )}
                  <span>
                    Como ler: o Kick não mostra quem está a ver — só quem <strong className="text-white">escreve</strong>.
                    A % cobre as <strong className="text-white">{formatNumber(counts.total)} contas que mandaram mensagem</strong>{" "}
                    {viewers > 0 ? `(não os ${formatCompact(viewers)} viewers)` : ""}. Deixa a análise correr 2–3 minutos
                    para o chat ter atividade suficiente. Sinais usados: padrão do username, perfil vazio, ondas de
                    spam e hiperatividade (o Kick não expõe a data de criação das contas).
                  </span>
                </div>
              )}

              {viewers === 0 && channelInfo?.livestream === null && (
                <div className="mt-3 flex items-center gap-2 rounded-xl border border-sky-500/20 bg-sky-500/[0.07] px-4 py-2.5 text-xs text-sky-300">
                  <Eye className="h-3.5 w-3.5 shrink-0" />
                  A stream está offline — o chat do Kick não recebe mensagens sem stream. Volta quando o streamer estiver ao vivo.
                </div>
              )}

              <div className="mt-4 grid gap-4 lg:grid-cols-2">
                {/* Top suspeitas */}
                <div className="glass rounded-3xl p-5">
                  <h3 className="font-display mb-4 flex items-center gap-2 text-sm font-semibold text-white">
                    <Bot className="h-4 w-4 text-red-400" /> Top contas suspeitas ({counts.flagged})
                  </h3>
                  {topSuspects.length === 0 ? (
                    <div className="flex h-40 flex-col items-center justify-center gap-2 text-center">
                      <ShieldCheck className="h-7 w-7 text-emerald-500/70" />
                      <p className="text-sm text-zinc-400">Nenhuma conta suspeita detetada no chat.</p>
                    </div>
                  ) : (
                    <ul className="space-y-2">
                      {topSuspects.map((u) => (
                        <li key={u.username}>
                          <div className="flex w-full items-center gap-3 rounded-xl border border-white/5 bg-white/[0.02] px-3 py-2.5">
                            <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[11px] font-bold ${
                              u.status === "bot" ? "bg-red-500/15 text-red-300" : "bg-amber-500/15 text-amber-300"
                            }`}>
                              {u.score}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="truncate text-sm font-medium text-white">{u.username}</div>
                              <div className="truncate text-[11px] text-zinc-500">
                                {u.reasons[0] ?? "Sinais fracos"}
                              </div>
                            </div>
                            <span className="shrink-0 text-[11px] text-zinc-500">{u.messageCount} msg</span>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {/* Ondas de spam */}
                <div className="glass rounded-3xl p-5">
                  <h3 className="font-display mb-4 flex items-center gap-2 text-sm font-semibold text-white">
                    <ShieldAlert className="h-4 w-4 text-amber-400" /> Ondas de spam detetadas
                  </h3>
                  {spamWaves.length === 0 ? (
                    <p className="text-sm leading-relaxed text-zinc-400">
                      Nenhuma mensagem idêntica repetida por várias contas — sem sinais de
                      botnet de chat coordenada. (Uma onda aparece quando 3+ contas
                      enviam exatamente a mesma mensagem.)
                    </p>
                  ) : (
                    <ul className="space-y-2">
                      {spamWaves.map((w) => (
                        <li key={w.content} className="rounded-xl border border-red-500/20 bg-red-500/[0.05] p-3">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="truncate font-medium text-red-300">“{w.content.slice(0, 60)}”</span>
                            <span className="shrink-0 font-bold text-red-400">{w.senders.length} contas</span>
                          </div>
                          <div className="mt-1 truncate text-[11px] text-zinc-500">
                            {w.senders.slice(0, 8).join(", ")}{w.senders.length > 8 ? ` +${w.senders.length - 8}` : ""}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              {counts.total === 0 && (
                <div className="glass mt-4 rounded-3xl p-10 text-center">
                  <MessageSquare className="mx-auto h-8 w-8 text-zinc-600" />
                  <p className="mt-3 text-sm text-zinc-400">
                    Ainda ninguém escreveu no chat. A análise do Kick baseia-se nas mensagens —
                    precisa de atividade no chat para funcionar.
                  </p>
                </div>
              )}
            </motion.div>
          )}

          {/* ════ CONTAS ════ */}
          {activeTab === "viewers" && (
            <motion.div key="viewers" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.25 }}>
              <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center">
                <div className="relative flex-1">
                  <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
                  <input
                    ref={searchInputRef}
                    value={search}
                    onChange={(e) => {
                      setSearch(e.target.value);
                      setShowCount(24);
                    }}
                    placeholder="Procurar conta…  (tecla /)"
                    className="w-full rounded-xl border border-white/10 bg-white/[0.03] py-2.5 pl-10 pr-4 text-sm text-white placeholder-zinc-500 outline-none transition focus:border-[#53fc18]/50"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex rounded-xl border border-white/10 bg-white/[0.03] p-1">
                    {([["all", "Todas"], ["bot", "Bots"], ["suspeito", "Suspeitas"], ["ok", "Legítimas"]] as const).map(([id, label]) => (
                      <button key={id} onClick={() => { setStatusFilter(id); setShowCount(24); }}
                        className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${statusFilter === id ? "bg-[#53fc18]/20 text-white" : "text-zinc-400 hover:text-white"}`}>
                        {label}
                      </button>
                    ))}
                  </div>
                  <select
                    value={sortBy}
                    onChange={(e) => {
                      setSortBy(e.target.value as typeof sortBy);
                      setShowCount(24);
                    }}
                    className="rounded-xl border border-white/10 bg-[#12121f] px-3 py-2.5 text-xs text-zinc-300 outline-none focus:border-[#53fc18]/50"
                  >
                    <option value="score">Maior score</option>
                    <option value="messages">Mais mensagens</option>
                    <option value="followers">Mais seguidores</option>
                    <option value="name">Nome (A–Z)</option>
                  </select>
                  <button onClick={() => exportCsv(filtered, channel)}
                    className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5 text-xs font-medium text-zinc-300 transition hover:border-[#53fc18]/40 hover:text-white">
                    <Download className="h-3.5 w-3.5" /> CSV
                  </button>
                </div>
              </div>

              <div className="mb-3 text-xs text-zinc-500">
                {formatNumber(filtered.length)} de {formatNumber(counts.total)} contas que falaram
                {counts.bots > 0 && <span className="ml-2 text-red-400">· {counts.bots} bots</span>}
                {counts.susp > 0 && <span className="ml-2 text-amber-400">· {counts.susp} suspeitas</span>}
              </div>

              <div className="glass overflow-hidden rounded-3xl">
                {filtered.length === 0 ? (
                  <div className="p-12 text-center text-sm text-zinc-500">
                    {counts.total === 0 ? "À espera de mensagens no chat…" : "Nenhuma conta corresponde aos filtros."}
                  </div>
                ) : (
                  <ul className="divide-y divide-white/[0.04]">
                    {filtered.slice(0, showCount).map((u) => (
                      <li key={u.username} className="flex w-full items-center gap-3 px-4 py-3 transition hover:bg-white/[0.03] sm:px-5">
                        {u.avatar ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={u.avatar} alt="" className="h-9 w-9 shrink-0 rounded-full object-cover" loading="lazy" />
                        ) : (
                          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/5 text-xs font-bold text-zinc-400">
                            {u.username.charAt(0).toUpperCase()}
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-sm font-medium" style={{ color: u.color || "#fff" }}>
                              {u.username}
                            </span>
                            {u.verified && <BadgeCheck className="h-3.5 w-3.5 shrink-0 text-[#53fc18]" />}
                          </div>
                          <div className="mt-0.5 flex items-center gap-2 text-[11px] text-zinc-500">
                            <span>{formatNumber(u.followers)} seguidores</span>
                            <span className="text-zinc-600">·</span>
                            <span>{u.messageCount} msg</span>
                            {u.spamHits > 0 && <span className="text-red-400">· {u.spamHits} onda(s) de spam</span>}
                          </div>
                        </div>

                        {/* Score bar */}
                        <div className="hidden w-28 shrink-0 sm:block">
                          <div className="mb-1 flex items-center justify-between text-[10px] text-zinc-500">
                            <span>score</span>
                            <span className={u.score >= 60 ? "text-red-400" : u.score >= 35 ? "text-amber-400" : "text-zinc-400"}>{u.score}</span>
                          </div>
                          <div className="h-1.5 overflow-hidden rounded-full bg-white/5">
                            <div
                              className={`h-full rounded-full transition-all ${u.score >= 60 ? "bg-red-500" : u.score >= 35 ? "bg-amber-400" : "bg-emerald-500"}`}
                              style={{ width: `${Math.max(4, u.score)}%` }}
                            />
                          </div>
                        </div>

                        <span className={`flex w-24 shrink-0 items-center justify-end gap-1 text-[11px] font-semibold ${
                          u.status === "bot" ? "text-red-400" : u.status === "suspeito" ? "text-amber-400" : "text-emerald-500/80"
                        }`}>
                          {u.status === "bot" ? <Bot className="h-3.5 w-3.5" /> : u.status === "suspeito" ? <CircleAlert className="h-3.5 w-3.5" /> : <ShieldCheck className="h-3.5 w-3.5" />}
                          {u.status === "bot" ? "Bot" : u.status === "suspeito" ? "Suspeito" : "OK"}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                {filtered.length > showCount && (
                  <button onClick={() => setShowCount((c) => c + 24)}
                    className="w-full border-t border-white/5 py-3.5 text-center text-xs font-medium text-[#53fc18] transition hover:bg-white/[0.03]">
                    Mostrar mais {Math.min(24, filtered.length - showCount)} de {formatNumber(filtered.length - showCount)} restantes
                  </button>
                )}
              </div>
            </motion.div>
          )}

          {/* ════ MENSAGENS ════ */}
          {activeTab === "mensagens" && (
            <motion.div key="mensagens" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.25 }}>
              <div className="glass overflow-hidden rounded-3xl">
                {feed.length === 0 ? (
                  <div className="p-12 text-center text-sm text-zinc-500">
                    À espera de mensagens no chat…
                  </div>
                ) : (
                  <ul className="divide-y divide-white/[0.04]">
                    {feed
                      .slice()
                      .reverse()
                      .map((m) => (
                        <li key={m.id} className={`flex items-start gap-3 px-4 py-2.5 sm:px-5 ${m.flagged ? "bg-red-500/[0.05]" : ""}`}>
                          <span className="shrink-0 text-[11px] tabular-nums text-zinc-600">{m.time}</span>
                          <span className="shrink-0 text-sm font-semibold" style={{ color: m.color || "#a970ff" }}>
                            {m.username}
                          </span>
                          <span className="min-w-0 flex-1 break-words text-sm text-zinc-300">
                            {m.content}
                            {m.flagged && (
                              <span className="ml-2 inline-flex items-center gap-1 rounded border border-red-500/30 bg-red-500/10 px-1.5 py-px text-[10px] font-bold text-red-400">
                                <Bot className="h-2.5 w-2.5" /> spam
                              </span>
                            )}
                          </span>
                        </li>
                      ))}
                  </ul>
                )}
              </div>
              <p className="mt-2 text-center text-[11px] text-zinc-600">
                Últimas {feed.length} mensagens — a análise corre sobre tudo o que o chat escreve.
              </p>
            </motion.div>
          )}
        </AnimatePresence>
      </main>

      {/* Toast */}
      <AnimatePresence>
        {toast && (
          <motion.div
            key={toast.id}
            initial={{ opacity: 0, y: 16, x: "-50%" }}
            animate={{ opacity: 1, y: 0, x: "-50%" }}
            exit={{ opacity: 0, y: 16, x: "-50%" }}
            className="fixed bottom-6 left-1/2 z-[90] flex items-center gap-2 rounded-xl border border-white/10 bg-[#16162a] px-4 py-2.5 text-sm text-white shadow-2xl"
          >
            <Share2 className="h-4 w-4 text-[#53fc18]" />
            <span className="max-w-xs truncate">{toast.msg}</span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
