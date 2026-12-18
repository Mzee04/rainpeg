import "server-only";

import { readdir, readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import pg from "pg";

const databaseUrl = process.env.DATABASE_URL?.trim() ?? "";
const published = (process.env.CURSOR_APP_ID?.trim() ?? "") !== "";
const cache = globalThis as unknown as {
  dbPool?: pg.Pool;
  dbLocal?: Promise<PGlite>;
  dbTail?: Promise<unknown>;
};

export type Sql = <T = Record<string, unknown>>(text: string, params?: unknown[]) => Promise<T[]>;

export async function sql<T = Record<string, unknown>>(
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  if (databaseUrl !== "") {
    await ensureMigrations();
    cache.dbPool ??= new pg.Pool({ connectionString: databaseUrl, max: 5 });
    return (await cache.dbPool.query(text, params)).rows as T[];
  }
  if (!published) return enqueue(() => queryLocal<T>(text, params));
  return queryLocal<T>(text, params);
}

export async function transaction<T>(fn: (query: Sql) => Promise<T>): Promise<T> {
  if (databaseUrl !== "") {
    await ensureMigrations();
    cache.dbPool ??= new pg.Pool({ connectionString: databaseUrl, max: 5 });
    const client = await cache.dbPool.connect();
    try {
      await client.query("begin");
      const query: Sql = async (text, params = []) => (await client.query(text, params)).rows;
      const result = await fn(query);
      await client.query("commit");
      return result;
    } catch (error) {
      await client.query("rollback");
      throw error;
    } finally {
      client.release();
    }
  }
  const run = () =>
    startLocal().then((db) =>
      db.transaction(async (tx) => {
        const query: Sql = async <T,>(text: string, params: unknown[] = []) =>
          (await tx.query<T>(text, params)).rows as T[];
        return fn(query);
      }),
    );
  if (!published) return enqueue(run);
  return run();
}

export async function withWriteLock<T>(fn: (query: Sql) => Promise<T>): Promise<T> {
  return transaction(async (query) => {
    if (databaseUrl !== "") {
      await query("select pg_advisory_xact_lock($1)", [7272742]);
    }
    return fn(query);
  });
}

async function queryLocal<T>(text: string, params: unknown[]): Promise<T[]> {
  const db = await startLocal();
  return (await db.query<T>(text, params)).rows;
}

function enqueue<T>(fn: () => Promise<T>): Promise<T> {
  const previous = cache.dbTail ?? Promise.resolve();
  const run = previous.then(fn, fn);
  cache.dbTail = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

let migrating: Promise<void> | null = null;

export function ensureMigrations(): Promise<void> {
  migrating ??= applyPostgresMigrations().catch((error: unknown) => {
    migrating = null;
    throw error;
  });
  return migrating;
}

async function applyPostgresMigrations(): Promise<void> {
  if (databaseUrl === "") return;
  cache.dbPool ??= new pg.Pool({ connectionString: databaseUrl, max: 5 });
  const client = await cache.dbPool.connect();
  try {
    await client.query("select pg_advisory_lock($1)", [7272741]);
    await client.query(
      "create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())",
    );
    const done = new Set(
      (await client.query<{ name: string }>("select name from schema_migrations")).rows.map((row) => row.name),
    );
    const files = (await readdir("migrations").catch(() => [])).filter((file) => file.endsWith(".sql")).sort();
    for (const file of files.filter((name) => !done.has(name))) {
      await client.query("begin");
      try {
        await client.query(await readFile(`migrations/${file}`, "utf8"));
        await client.query("insert into schema_migrations (name) values ($1)", [file]);
        await client.query("commit");
      } catch (error) {
        await client.query("rollback");
        throw error;
      }
    }
  } finally {
    await client.query("select pg_advisory_unlock($1)", [7272741]).catch(() => undefined);
    client.release();
  }
}

async function startLocal(): Promise<PGlite> {
  const building =
    process.env.npm_lifecycle_event === "build" || process.env.NEXT_PHASE === "phase-production-build";
  if (published && !building && databaseUrl === "") {
    throw new Error("DATABASE_URL is not set: declare the database in cursor-app.json and publish again");
  }
  cache.dbLocal ??= openLocal().catch((error: unknown) => {
    cache.dbLocal = undefined;
    throw error;
  });
  return cache.dbLocal;
}

async function openLocal(): Promise<PGlite> {
  const db = new PGlite(process.env.NODE_ENV === "production" ? undefined : ".pglite");
  try {
    await db.exec("create table if not exists schema_migrations (name text primary key)");
    const done = new Set(
      (await db.query<{ name: string }>("select name from schema_migrations")).rows.map((row) => row.name),
    );
    const files = (await readdir("migrations").catch(() => [])).filter((file) => file.endsWith(".sql")).sort();
    for (const file of files.filter((name) => !done.has(name))) {
      const migration = await readFile(`migrations/${file}`, "utf8");
      await db.transaction(async (tx) => {
        await tx.exec(migration);
        await tx.query("insert into schema_migrations (name) values ($1)", [file]);
      });
    }
    return db;
  } catch (error) {
    await db.close().catch(() => undefined);
    throw error;
  }
}
