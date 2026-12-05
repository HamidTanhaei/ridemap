// Entry point: env → migrate → listen.
import { buildApp } from './app.js';
import { pgDb, migrate } from './db.js';

const { DATABASE_URL, API_SECRET, PORT = '8080', HOST = '0.0.0.0' } = process.env;
if (!DATABASE_URL || !API_SECRET) { console.error('DATABASE_URL and API_SECRET are required'); process.exit(1); }

const db = await pgDb(DATABASE_URL);
for (let i = 0; ; i++) {
  try { await migrate(db); break; } catch (e) {
    if (i > 20) throw e;
    console.warn('waiting for postgres…', e.message);
    await new Promise((r) => setTimeout(r, 2000));
  }
}
const app = buildApp({ db, secret: API_SECRET, logger: { level: 'info' } });
await app.listen({ port: Number(PORT), host: HOST });
// close finished challenges + 24 h reminders
setInterval(() => app.closeDueChallenges().catch((e) => app.log.error(e)), 60_000);
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, async () => { await app.close(); await db.close(); process.exit(0); });
