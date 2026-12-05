// Local dev server on in-process Postgres (PGlite): node dev.js [port]
import { buildApp } from './src/app.js';
import { pgliteDb, migrate } from './src/db.js';

const db = await pgliteDb();
await migrate(db);
// dev-only: POST /dev/advance {ms} moves the server clock forward and closes due challenges
let offset = 0;
const app = buildApp({ db, secret: 'dev-secret', now: () => Date.now() + offset });
app.post('/dev/advance', async (req) => { offset += Number(req.body?.ms) || 0; return { offset, closed: await app.closeDueChallenges() }; });
await app.listen({ port: Number(process.argv[2] || 8790), host: '127.0.0.1' });
console.log('dev api ready');
