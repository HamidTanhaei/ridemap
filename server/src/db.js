// Tiny DB adapter: the same query(sql, params) → {rows} interface over node-postgres (prod)
// and PGlite (tests, in-process WASM Postgres). tx(fn) runs fn(q) in a transaction.
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const MIGRATIONS = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');

export async function pgDb(connectionString) {
  const { default: pg } = await import('pg');
  pg.types.setTypeParser(1082, (v) => v); // date → 'YYYY-MM-DD' string (no timezone shifts)
  const pool = new pg.Pool({ connectionString, max: 10 });
  return {
    query: (sql, params) => pool.query(sql, params),
    async tx(fn) {
      const c = await pool.connect();
      try {
        await c.query('begin');
        const r = await fn((sql, params) => c.query(sql, params));
        await c.query('commit');
        return r;
      } catch (e) { await c.query('rollback'); throw e; } finally { c.release(); }
    },
    exec: (sql) => pool.query(sql),
    close: () => pool.end(),
  };
}

export async function pgliteDb() {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite({ parsers: { 1082: (v) => v } }); // date → 'YYYY-MM-DD' string
  await db.waitReady;
  let chain = Promise.resolve(); // PGlite is single-connection: serialise transactions
  return {
    query: (sql, params) => db.query(sql, params),
    tx(fn) {
      const run = chain.then(() => db.transaction((t) => fn((sql, params) => t.query(sql, params))));
      chain = run.catch(() => {});
      return run;
    },
    exec: (sql) => db.exec(sql),
    close: () => db.close(),
  };
}

export async function migrate(db) {
  await db.exec('create table if not exists schema_migrations (name text primary key, applied_at timestamptz default now())');
  const done = new Set((await db.query('select name from schema_migrations')).rows.map((r) => r.name));
  for (const f of readdirSync(MIGRATIONS).filter((n) => n.endsWith('.sql')).sort()) {
    if (done.has(f)) continue;
    await db.exec(readFileSync(join(MIGRATIONS, f), 'utf8'));
    await db.query('insert into schema_migrations (name) values ($1)', [f]);
  }
}
