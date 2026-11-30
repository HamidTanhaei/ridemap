// E2E: ride → stop 40 s → ride again → user Finish. Expect 2 rides; ride 1 ends at the stop.
import puppeteer from 'puppeteer';
import { readFileSync } from 'node:fs';
const sim = JSON.parse(readFileSync('/opt/data/cache/scratch/sim.json', 'utf8')).r1;
const proxy = (process.env.HTTPS_PROXY || process.env.https_proxy || '').replace(/^https?:\/\//, '').replace(/\/$/, '');
const browser = await puppeteer.launch({
  executablePath: '/opt/data/cache/pptr/shell/chrome-headless-shell-linux64/chrome-headless-shell',
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    ...(proxy ? [`--proxy-server=${proxy}`, '--proxy-bypass-list=localhost;127.0.0.1'] : [])],
});
const ctx = browser.defaultBrowserContext();
await ctx.overridePermissions('http://localhost:8765', ['geolocation']);
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 760, deviceScaleFactor: 2, isMobile: true });
page.on('pageerror', (e) => console.log('pageerror:', e.message));
const geo = (p) => page.setGeolocation({ latitude: p[0], longitude: p[1], accuracy: 5 });
await geo(sim[0]);
await page.goto('http://localhost:8765/', { waitUntil: 'load' });
await page.evaluate(async () => { const { db } = await import('./js/db.js'); for (const s of ['rides', 'segments', 'state']) await db.clear(s); });
await page.reload({ waitUntil: 'load' });
await new Promise((r) => setTimeout(r, 2000));
await page.click('#btn-start');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const state = () => page.evaluate(() => ({
  body: document.body.className, title: document.getElementById('rec-title').textContent,
  countdown: document.getElementById('autostop').classList.contains('hidden') ? null : document.getElementById('autostop-s').textContent,
  rec: window.ridemap.rec ? window.ridemap.rec.points.length : null, rides: window.ridemap.rides.length,
}));
let i = 0;
for (; i < 40; i++) { await geo(sim[i]); await sleep(2000); }
const stopPoint = sim[i - 1];
const stopWall = Date.now();
console.log('rode 40 pts', JSON.stringify(await state()));
for (let k = 0; k < 40; k++) {
  await geo([stopPoint[0] + (Math.random() - 0.5) * 2e-5, stopPoint[1] + (Math.random() - 0.5) * 2e-5]);
  await sleep(1000);
  if (k === 15) { console.log('stopped 16s', JSON.stringify(await state())); await page.screenshot({ path: '/opt/data/cache/scratch/countdown.png' }); }
}
console.log('stopped 40s', JSON.stringify(await state()));
for (let k = 0; k < 30; k++, i++) { await geo(sim[i]); await sleep(2000); }
console.log('rode again', JSON.stringify(await state()));
page.on('dialog', (d) => d.accept());
await page.click('#btn-finish');
await sleep(3000);
const rides = await page.evaluate(() => window.ridemap.rides.map((r) => ({ pts: r.points.length, km: +(r.distance / 1000).toFixed(2), start: r.start, end: r.end, lastPt: r.points[r.points.length - 1].slice(0, 3) })));
console.log('after finish', JSON.stringify(await state()));
console.log('rides', JSON.stringify(rides));
console.log('ride1 end vs stop wall time (s):', ((rides[0].end - stopWall) / 1000).toFixed(1), 'last point', rides[0].lastPt, 'stop point', stopPoint);
await sleep(5000);
console.log('watching after manual finish?', await page.evaluate(() => document.body.className));
await browser.close();
