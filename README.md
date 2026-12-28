# Sniker Bot Checker 🔍🤖

Análise em tempo real da audiência de canais **Twitch** e **Kick**: deteção de
bots, contas suspeitas, cruzamento de chats e estatísticas completas — **sem
login, sem extensões, sem proxies CORS**.

## Funcionalidades

### Twitch (`/scan/canal`)
- **Deteção de bots melhorada** — baseline estatística robusta (mediana sem
  top-5 meses), picos mensais, rajadas de contas criadas no mesmo dia e
  heurísticas por conta (username, avatar, idade, seguidores). Sem o ponto
  cego de "botnets criadas este mês" das outras ferramentas.
- **Tracking ao vivo** — chatters, viewers e % de bots atualizados a cada 10s.
- **Perfis de viewers** — idade, seguidores, canais seguidos (quando a Twitch
  permite), verificação "segue este canal" e score 0–100 com razões.
- **Overlap de chat (Comunidade)** — cruza os viewers de dois canais e mostra
  a audiência partilhada em tempo real. As listas de "a seguir" são privadas
  desde 2024; o cruzamento de chats é a alternativa pública.
- **Histórico por canal** — cada análise é gravada (se houver DB) e a evolução
  da % de bots aparece num sparkline, além do ranking global de canais com
  mais bots.
- **Partilha e exportação** — link de partilha num clique e CSV com todos os
  viewers.

### Kick (`/kick/canal`) — beta
- Análise experimental via endpoints públicos do Kick (não-oficiais).
- Limitações da plataforma: o Kick **não expõe a lista de viewers** nem a
  **data de criação das contas** — a análise cobre só quem **escreve no chat**.
- Deteção por: padrão de username, perfil vazio (avatar/bio/seguidores),
  **ondas de spam** (mesma mensagem por 3+ contas), hiperatividade e conta
  verificada (limpa à partida).
- Feed de mensagens ao vivo + exportação CSV.
- Nota: os endpoints `/api/v2` do Kick estão por trás de Cloudflare; se
  bloquearem o servidor, o site mostra o erro claramente.

## Stack

- [Next.js 16](https://nextjs.org) (App Router, Turbopack) + React 19
- Tailwind CSS 4 · Framer Motion · Recharts (lazy-loaded)
- Drizzle ORM + PostgreSQL (opcional)
- Twitch GQL server-side (client-id público, sem OAuth)

## Correr localmente

```bash
npm install
npm run dev        # http://localhost:3000
```

### Variáveis de ambiente

| Variável            | Obrigatória | Descrição                                            |
| ------------------- | ----------- | ---------------------------------------------------- |
| `DATABASE_URL`      | não         | Postgres para histórico/scans. Sem ela o site corre na mesma (sem histórico). |
| `TWITCH_CLIENT_ID`  | não         | Client-id público da Twitch (tem um default funcional). |
| `NEXT_PUBLIC_SITE_URL` | não      | URL pública do site (metadados OG absolutos).        |

Para criar as tabelas: `npx drizzle-kit push` (ver `drizzle.config.json`).
Seed de demonstração: `node scripts/seed-scans.mjs`.

## Notas técnicas

- Todos os pedidos à Twitch são feitos **no servidor**, com timeout, retries e
  validação de logins (sem injeção de GQL).
- **Cache partilhado no servidor**: chatters (~4s), perfis de viewers (5min),
  perfis em massa (15min) + *request coalescing* — N visitantes a analisar o
  mesmo canal geram uma só leva de pedidos à Twitch.
- A amostra de chatters da Twitch roda (~100 por leitura); o tracker acumula
  viewers ao longo de ciclos, como a extensão original fazia.
- `/api/health` devolve `{ ok, db }` para monitorização.

*Projeto não afiliado à Twitch.*
