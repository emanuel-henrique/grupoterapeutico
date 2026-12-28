import { Pool, neonConfig } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-serverless";
import ws from "ws";
import * as schema from "./schema";
import type { AppDatabase } from "./types";

// Habilita WebSocket no ambiente Node.js para suportar transações completas (FOR UPDATE).
if (typeof WebSocket === "undefined") {
  neonConfig.webSocketConstructor = ws;
}

const globalForDb = globalThis as unknown as {
  __neonPool?: Pool;
  __drizzleDb?: AppDatabase;
};

export function isDatabaseConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL?.trim());
}

export function getDb(): AppDatabase {
  if (globalForDb.__drizzleDb) {
    return globalForDb.__drizzleDb;
  }

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error(
      "DATABASE_URL não está configurada. Defina-a nas variáveis de ambiente.",
    );
  }

  const pool = new Pool({ connectionString });
  const db = drizzle(pool, { schema }) as unknown as AppDatabase;

  if (process.env.NODE_ENV !== "production") {
    globalForDb.__neonPool = pool;
    globalForDb.__drizzleDb = db;
  }

  return db;
}

export type { AppDatabase };
