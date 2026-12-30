/**
 * Server-only database access (SQLite today, PostgreSQL in production).
 * Never import this from client components.
 * Migrations run automatically on first use (idempotent) so a fresh checkout
 * works with just `npm run dev` after `npm run db:seed` for reference data.
 */
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import fs from "node:fs";
import path from "node:path";
import * as schema from "./schema";

type Db = BetterSQLite3Database<typeof schema>;
const globalForDb = globalThis as unknown as { __db?: Db };

export function getDb(): Db {
  if (globalForDb.__db) return globalForDb.__db;
  const dbPath = process.env.DATABASE_PATH ?? "./data/app.db";
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const sqlite = new Database(dbPath);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  const db = drizzle(sqlite, { schema });
  migrate(db, { migrationsFolder: path.join(process.cwd(), "drizzle") });
  globalForDb.__db = db;
  return db;
}
