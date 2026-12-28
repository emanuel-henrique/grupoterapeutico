import type { PgDatabase } from "drizzle-orm/pg-core";
import type * as schema from "./schema";

/**
 * Tipo genérico compatível tanto com `drizzle-orm/neon-serverless` (produção)
 * quanto com `drizzle-orm/pglite` (testes locais em PostgreSQL em memória).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AppDatabase = PgDatabase<any, typeof schema, any>;
