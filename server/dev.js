// Local dev server on in-process Postgres (PGlite): node dev.js [port]
import { buildApp } from './src/app.js';
import { pgliteDb, migrate } from './src/db.js';

const db = await pgliteDb();
await migrate(db);
const app = buildApp({ db, secret: 'dev-secret' });
await app.listen({ port: Number(process.argv[2] || 8790), host: '127.0.0.1' });
console.log('dev api ready');
