import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

const databaseUrl = process.env.DATABASE_URL;

/**
 * Verdadeiro quando DATABASE_URL está configurada.
 * Sem DB o site continua a funcionar na mesma — apenas sem histórico
 * (scans não são guardados e as estatísticas globais ficam vazias).
 */
export const isDbConfigured = Boolean(databaseUrl);

const globalForDb = globalThis as typeof globalThis & {
  __arenaNextJsPostgresqlPool?: Pool;
};

function createPool(): Pool | null {
  if (!databaseUrl) return null;
  if (process.env.NODE_ENV !== "production") {
    if (!globalForDb.__arenaNextJsPostgresqlPool) {
      globalForDb.__arenaNextJsPostgresqlPool = new Pool({
        connectionString: databaseUrl,
      });
    }
    return globalForDb.__arenaNextJsPostgresqlPool;
  }
  return new Pool({ connectionString: databaseUrl });
}

export const pool = createPool();
export const db = pool ? drizzle(pool) : null;
