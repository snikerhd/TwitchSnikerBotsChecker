/**
 * Deteção de bots para o Kick — adaptada às limitações da plataforma.
 *
 * O Kick NÃO expõe a data de criação das contas nem a lista de viewers
 * ligados. A deteção assenta em:
 *  1. Heurísticas por conta: padrão do username, avatar, bio, seguidores,
 *     verificação (contas verificadas ficam limpas).
 *  2. Idade da conta — apenas se o perfil a expuser (nem sempre acontece).
 *  3. Ondas de spam: a MESMA mensagem enviada por várias contas diferentes
 *     num curto espaço de tempo — o sinal clássico de botnet de chat.
 *  4. Hiperatividade: uma conta a mandar dezenas de mensagens em minutos.
 */

export interface KickHeuristicInput {
  username: string;
  avatar: string;
  bio: string;
  followers: number;
  verified: boolean;
  /** idade da conta em dias (se o perfil expuser created_at) */
  accountAgeDays?: number | null;
  /** nº de mensagens enviadas durante a análise */
  messageCount: number;
  /** nº de ondas de spam em que esta conta participou */
  spamHits: number;
}

export interface KickHeuristicResult {
  score: number;
  reasons: string[];
  level: "bot" | "suspeito" | "ok";
}

const BOT_USERNAME_PATTERNS: { re: RegExp; weight: number; reason: string }[] =
  [
    {
      re: /^[a-z]+_[a-z]+_\d{2,6}$/i,
      weight: 30,
      reason: "Nome no formato palavra_palavra_número (típico de bots gerados)",
    },
    {
      re: /^[a-z]+_\d{3,8}$/i,
      weight: 25,
      reason: "Nome no formato palavra_número (típico de bots gerados)",
    },
    {
      re: /^(user|viewer|guest|kick|chat)[-_]?\d{3,}$/i,
      weight: 35,
      reason: "Nome genérico com números (user/viewer/guest + número)",
    },
    {
      re: /(?:[a-z]{2}\d{2}){2,}/i,
      weight: 25,
      reason: "Padrão letras+números repetido (ex: ab12cd34)",
    },
    { re: /^\d+$/, weight: 40, reason: "Nome composto apenas por números" },
    {
      re: /^[a-z]{8,}\d{4,}$/i,
      weight: 20,
      reason: "Sequência de letras seguida de muitos números",
    },
  ];

/** Normaliza uma mensagem para detetar ondas de spam idênticas. */
export function normalizeKickMessage(content: string): string {
  return content
    // emotes do Kick vêm como [emote:12345:nome] — remover
    .replace(/\[emote:\d+:[^\]]*\]/gi, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export function scoreKickHeuristics(
  input: KickHeuristicInput,
): KickHeuristicResult {
  const reasons: string[] = [];
  let score = 0;

  // 1) Conta verificada — sinal forte de legitimidade, sai já limpa
  if (input.verified) {
    return { score: 0, reasons: [], level: "ok" };
  }

  // 2) Username com padrão de bot
  for (const p of BOT_USERNAME_PATTERNS) {
    if (p.re.test(input.username)) {
      score += p.weight;
      reasons.push(p.reason);
      break;
    }
  }

  // 3) Perfil vazio (avatar/bio default são a norma em contas falsas)
  const hasAvatar = Boolean(input.avatar);
  const hasBio = input.bio.trim().length > 0;
  if (!hasAvatar) {
    score += 12;
    reasons.push("Sem avatar personalizado");
  }
  if (!hasBio) {
    score += 8;
    reasons.push("Sem bio no perfil");
  }
  if (input.followers === 0) {
    score += 12;
    reasons.push("0 seguidores");
  }

  // 4) Idade da conta (apenas quando o Kick expõe a data)
  if (typeof input.accountAgeDays === "number" && input.accountAgeDays >= 0) {
    if (input.accountAgeDays < 30) {
      score += 20;
      reasons.push("Conta com menos de 30 dias");
    } else if (input.accountAgeDays < 90) {
      score += 10;
      reasons.push("Conta com menos de 90 dias");
    }
  }

  // 5) Onda de spam — a mesma mensagem repetida por várias contas
  if (input.spamHits >= 2) {
    score += 30;
    reasons.push(`Repetiu mensagens idênticas em ${input.spamHits} ondas de spam`);
  } else if (input.spamHits === 1) {
    score += 25;
    reasons.push("Mensagem idêntica enviada por várias contas ao mesmo tempo");
  }

  // 6) Hiperatividade anormal
  if (input.messageCount >= 15) {
    score += 12;
    reasons.push(`${input.messageCount} mensagens em poucos minutos (hiperativo)`);
  } else if (input.messageCount >= 8) {
    score += 6;
    reasons.push(`${input.messageCount} mensagens em poucos minutos`);
  }

  // 7) Redução: perfil cuidado e com audiência
  if (input.followers > 100 && (hasBio || hasAvatar)) score -= 12;

  score = Math.max(0, Math.min(100, score));
  const level: KickHeuristicResult["level"] =
    score >= 60 ? "bot" : score >= 35 ? "suspeito" : "ok";
  return { score, reasons, level };
}
