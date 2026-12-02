// Trophy UI: Activity sections, trophy case, detail, share card, ride-end celebration.
import { TROPHIES, TROPHY_BY_ID, FAMILIES, trophyProgress } from './awards.js';
import { medalSVG, badgeURL, RIBBONS, TIER_NAMES } from './medals.js';
import { ringsSVG, RING_COLORS } from './activity.js';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const fmtDate = (t) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const n1 = (v) => (v >= 100 ? Math.round(v).toLocaleString('en-US') : v.toFixed(1));
const unitVal = (family, v) => family === 'climb' ? `${Math.round(v).toLocaleString('en-US')}` : family === 'streak' || family === 'rings' || family === 'special' ? `${Math.round(v)}` : n1(v);
const FLAME = '<svg viewBox="0 0 24 24" width="18" height="18"><path d="M12 22c-4.4 0-7.2-2.9-7.2-6.8 0-3.6 2.5-5.5 3.6-8.6.5 1.8 1.3 2.9 2.4 3.3 0-3.8 1.8-6.4 4.4-7.7 0 4 3.9 6.2 3.9 11.7 0 5.1-3 8.1-7.1 8.1z" fill="#ff9f0a"/><path d="M12 22c-1.8 0-3-1.2-3-3 0-2 1.8-2.8 2.4-4.4 1 1.1 3.5 2.3 3.5 4.4 0 1.8-1.2 3-2.9 3z" fill="#ffd60a"/></svg>';
export const flameSVG = FLAME;

function progressText(t, p) {
  const u = FAMILIES[t.family].unit;
  if (p.gate) return `Unlocks at ${t.after} km · ${n1(p.value)} / ${t.after} km`;
  if (t.family === 'team') return `${Math.round(p.value)} / ${t.threshold.toLocaleString('en-US')} ${t.id.startsWith('goodfriend') ? 'days' : t.id.startsWith('lightning') ? 'firsts' : t.id.startsWith('rally') ? 'combo' : 'celebrations'}`;
  if (t.family === 'special' || t.family === 'weather') return t.id === 'friday-4' ? `${p.value} / ${p.target} Fridays` : 'Not yet';
  return `${unitVal(t.family, p.value)} / ${t.threshold.toLocaleString('en-US')} ${u}`;
}

// ---------- Activity home sections ----------
export function awardsHomeHTML(res) {
  const total = TROPHIES.length, got = res.earned.length;
  const latest = [...res.earned].reverse().slice(0, 8);
  const next = TROPHIES.filter((t) => !res.byId[t.id] && !['special', 'weather'].includes(t.family))
    .map((t) => ({ t, p: trophyProgress(t, res) })).sort((a, b) => b.p.frac - a.p.frac).slice(0, 3);
  let h = `<div class="aw-head"><h3 class="act-h">Awards</h3><button class="act-link" data-act="awards">${got} of ${total} ›</button></div>`;
  h += `<div class="aw-strip">`;
  if (latest.length) h += latest.map((e) => `<button class="aw-mini" data-trophy="${e.id}">${medalSVG(e.id, { size: 64 })}<span>${esc(TROPHY_BY_ID[e.id].name)}</span></button>`).join('');
  h += next.map(({ t, p }) => `<button class="aw-mini locked" data-trophy="${t.id}">${medalSVG(t.id, { size: 64, locked: true })}<span>${esc(t.name)}</span><i class="aw-bar"><b style="width:${Math.round(p.frac * 100)}%"></b></i></button>`).join('');
  h += `</div>`;
  return h;
}

export function streakRecordsHTML(res, fmt) {
  const r = res.records;
  const rec = (label, v, unit, color) => `<div class="rec-card"><span>${label}</span><b style="color:${color}">${v}<small> ${unit}</small></b></div>`;
  return `<div class="streak-card">
      <div class="streak-main">${FLAME}<b>${res.streak.current}</b><span>day streak</span></div>
      <div class="streak-best">Best <b>${res.streak.best}</b> days</div>
    </div>
    <h3 class="act-h">Personal Records</h3>
    <div class="rec-grid">
      ${rec('Longest ride', r.longest ? fmt.km(r.longest.value) : '—', 'km', RING_COLORS[0])}
      ${rec('Fastest average', r.fastest ? r.fastest.value.toFixed(1) : '—', 'km/h', RING_COLORS[1])}
      ${rec('Biggest climb', r.climb ? Math.round(r.climb.value) : '—', 'm', '#34c759')}
      ${rec('Most new streets', r.explore ? r.explore.value.toFixed(1) : '—', 'km', RING_COLORS[2])}
    </div>`;
}

// ---------- full trophy case ----------
export function awardsGridHTML(res) {
  let h = `<div class="aw-summary">${res.earned.length}<small> of ${TROPHIES.length} earned</small></div>`;
  for (const [fam, info] of Object.entries(FAMILIES)) {
    const list = TROPHIES.filter((t) => t.family === fam);
    h += `<div class="aw-fam"><i style="background:${RIBBONS[fam][0]}"></i>${info.name}</div><div class="aw-grid">`;
    for (const t of list) {
      const e = res.byId[t.id], p = trophyProgress(t, res);
      h += `<button class="aw-cell${e ? '' : ' locked'}" data-trophy="${t.id}">${medalSVG(t.id, { size: 84, locked: !e })}
        <b>${esc(t.name)}</b>${e ? `<span>${fmtDate(e.at)}</span>` : (['special', 'weather'].includes(fam) && t.id !== 'friday-4'
          ? '<span>Locked</span>' : `<i class="aw-bar"><b style="width:${Math.round(p.frac * 100)}%"></b></i><span>${progressText(t, p)}</span>`)}</button>`;
    }
    h += `</div>`;
  }
  return h;
}

// ---------- trophy detail ----------
export function trophyDetailHTML(id, res) {
  const t = TROPHY_BY_ID[id], e = res.byId[id], p = trophyProgress(t, res);
  const fam = TROPHIES.filter((x) => x.family === t.family);
  const nextT = fam.find((x) => !res.byId[x.id] && x.threshold > t.threshold);
  return `<div class="tr-detail">
    <div class="tr-stage${e ? ' earned' : ''}" style="--glow:${RIBBONS[t.family][0]}"><span class="tr-medal">${medalSVG(id, { size: 210, locked: !e })}<i class="tr-shine" style="--badge:url(${badgeURL(id)})"></i></span></div>
    <div class="tr-tier tier-${t.tier}">${TIER_NAMES[t.tier]} · ${FAMILIES[t.family].name}</div>
    <h2>${esc(t.name)}</h2>
    <p>${esc(t.desc)}</p>
    ${e ? `<div class="tr-earned">Earned ${fmtDate(e.at)}</div>
      <button class="tr-share" data-act="share" data-trophy="${id}"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 15V3M7.5 7.5 12 3l4.5 4.5"/><path d="M5 12v6.5A2.5 2.5 0 0 0 7.5 21h9a2.5 2.5 0 0 0 2.5-2.5V12"/></svg>Share</button>`
      : `<div class="tr-progress">${['special', 'weather'].includes(t.family) && t.id !== 'friday-4' ? 'Keep riding to unlock it.'
        : `<i class="aw-bar big"><b style="width:${Math.round(p.frac * 100)}%"></b></i><span>${progressText(t, p)}</span>`}</div>`}
    ${e && nextT ? `<div class="tr-next">Next: <b>${esc(nextT.name)}</b> — ${progressText(nextT, trophyProgress(nextT, res))}</div>` : ''}
    ${fam.length > 1 ? `<div class="tr-series"><div class="tr-series-h">${esc(FAMILIES[t.family].name)} series</div><div class="tr-series-row">
      ${fam.map((x) => `<button class="aw-mini${res.byId[x.id] ? '' : ' locked'}${x.id === id ? ' current' : ''}" data-trophy="${x.id}">${medalSVG(x.id, { size: 54, locked: !res.byId[x.id] })}<span>${esc(x.name)}</span></button>`).join('')}
    </div></div>` : ''}
  </div>`;
}

// ---------- share card (1080×1350 PNG) ----------

function wrap(ctx, text, maxW) {
  const words = text.split(' '), lines = [];
  let line = '';
  for (const w of words) {
    const t = line ? line + ' ' + w : w;
    if (ctx.measureText(t).width > maxW && line) { lines.push(line); line = w; } else line = t;
  }
  if (line) lines.push(line);
  return lines;
}

export async function trophyCard(id, res, stats) {
  const t = TROPHY_BY_ID[id], e = res.byId[id];
  const W = 1080, H = 1350, c = document.createElement('canvas');
  c.width = W; c.height = H;
  const x = c.getContext('2d');
  const F = '-apple-system, "SF Pro Display", "Segoe UI", Roboto, sans-serif';
  const glow = RIBBONS[t.family][0];
  // background
  const bg = x.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#16161a'); bg.addColorStop(1, '#000');
  x.fillStyle = bg; x.fillRect(0, 0, W, H);
  const rg = x.createRadialGradient(W / 2, 520, 40, W / 2, 520, 560);
  rg.addColorStop(0, glow + '66'); rg.addColorStop(1, glow + '00');
  x.fillStyle = rg; x.fillRect(0, 0, W, H);
  // rays
  x.save(); x.translate(W / 2, 520); x.globalAlpha = 0.045; x.fillStyle = '#fff';
  for (let i = 0; i < 24; i++) { x.rotate(Math.PI / 12); x.beginPath(); x.moveTo(0, 0); x.lineTo(-30, -700); x.lineTo(30, -700); x.fill(); }
  x.restore();
  // header
  x.textAlign = 'center'; x.fillStyle = glow;
  x.font = `700 30px ${F}`;
  if ('letterSpacing' in x) x.letterSpacing = '8px';
  x.fillText(stats.celebratedBy ? `CELEBRATED BY ${stats.celebratedBy} FRIEND${stats.celebratedBy > 1 ? 'S' : ''}` : 'TROPHY UNLOCKED', W / 2, 110);
  if ('letterSpacing' in x) x.letterSpacing = '0px';
  // medal
  const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = badgeURL(id); });
  x.shadowColor = 'rgba(0,0,0,.6)'; x.shadowBlur = 40; x.shadowOffsetY = 18;
  x.drawImage(img, W / 2 - 280, 160, 560, 560);
  x.shadowColor = 'transparent';
  // name + description
  x.fillStyle = '#fff'; x.font = `800 88px ${F}`;
  x.fillText(t.name, W / 2, 830);
  x.fillStyle = '#b8b8be'; x.font = `500 38px ${F}`;
  wrap(x, t.desc, 860).slice(0, 2).forEach((l, i) => x.fillText(l, W / 2, 900 + i * 50));
  x.fillStyle = '#8e8e93'; x.font = `600 32px ${F}`;
  x.fillText(`${TIER_NAMES[t.tier]} · earned ${e ? fmtDate(e.at) : ''}`, W / 2, 1010);
  // stats
  const cols = [[stats.totalKm, 'km ridden', RING_COLORS[0]], [`${stats.streak}`, 'best streak', '#ff9f0a'], [`${stats.trophies}`, 'trophies', RING_COLORS[2]]];
  x.fillStyle = 'rgba(255,255,255,.08)';
  x.beginPath(); x.roundRect ? x.roundRect(90, 1070, W - 180, 150, 36) : x.rect(90, 1070, W - 180, 150); x.fill();
  cols.forEach(([v, l, col], i) => {
    const cx = 90 + ((W - 180) / 3) * (i + 0.5);
    x.fillStyle = col; x.font = `800 60px ${F}`; x.fillText(v, cx, 1150);
    x.fillStyle = '#98989f'; x.font = `600 26px ${F}`; x.fillText(l, cx, 1192);
  });
  // brand
  try {
    const logo = await new Promise((res2, rej) => { const i = new Image(); i.onload = () => res2(i); i.onerror = rej; i.src = 'icon.svg'; });
    x.drawImage(logo, W / 2 - 150, 1262, 48, 48);
  } catch { /* fine without logo */ }
  x.textAlign = 'left'; x.fillStyle = '#fff'; x.font = `800 36px ${F}`;
  x.fillText('RideMap', W / 2 - 88, 1298);
  return c;
}

const toBlob = (canvas) => new Promise((r) => canvas.toBlob(r, 'image/png'));

// Share: Android app → system share sheet via Capacitor; browser → Web Share with file, else download.
export async function shareCanvas(canvas, { title, text, filename, native }) {
  if (native) {
    const base64 = canvas.toDataURL('image/png').split(',')[1];
    const { uri } = await native.fs.writeFile({ path: filename, data: base64, directory: 'CACHE' });
    await native.share.share({ title, text, files: [uri], dialogTitle: 'Share your trophy' });
    return 'shared';
  }
  const blob = await toBlob(canvas);
  const file = new File([blob], filename, { type: 'image/png' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title, text }); return 'shared'; } catch (e) { if (e.name === 'AbortError') return 'cancelled'; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  return 'downloaded';
}

// ---------- ride-end celebration ----------
export function celebrationHTML({ ride, dayVals, newIds, records, fmt }) {
  const stat = (label, v, unit, color) => `<div><span>${label}</span><b style="color:${color}">${v}<small>${unit}</small></b></div>`;
  return `<div class="cel-inner">
    <div class="cel-kicker">Ride Complete</div>
    <div class="cel-sub">${new Date(ride.start).toLocaleString(undefined, { weekday: 'long', hour: '2-digit', minute: '2-digit' })}</div>
    <div class="cel-rings">${ringsSVG(dayVals, 170)}</div>
    <div class="cel-stats">
      ${stat('Distance', fmt.km(ride.distance / 1000), ' km', RING_COLORS[0])}
      ${stat('Time', fmt.dur(ride.duration), '', '#ffd60a')}
      ${stat('Climb', ride.climb != null ? Math.round(ride.climb) : '—', ' m', '#34c759')}
      ${stat('New streets', fmt.km(ride.newKm || 0), ' km', RING_COLORS[2])}
    </div>
    ${records.length ? `<div class="cel-records">${records.map((r) => `<div class="cel-rec"><svg viewBox="0 0 24 24" width="18" height="18"><path d="m12 3 2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 16.8l-5.4 2.9 1.1-6.1-4.5-4.2 6.1-.8z" fill="#ffd60a"/></svg><b>New record</b><span>${r}</span></div>`).join('')}</div>` : ''}
    ${newIds.length ? `<div class="cel-h">${newIds.length === 1 ? 'New award' : `${newIds.length} new awards`}</div>
      <div class="cel-medals">${newIds.map((id, i) => `<button class="cel-medal" data-trophy="${id}" style="animation-delay:${0.5 + i * 0.25}s">${medalSVG(id, { size: 96 })}<span>${esc(TROPHY_BY_ID[id].name)}</span></button>`).join('')}</div>
      <div class="cel-hint">Tap an award to share it</div>` : ''}
    <button class="cel-done" data-act="cel-done">Done</button>
  </div>`;
}

// small confetti burst on a canvas laid over the celebration
export function confetti(canvas, colors = ['#fa114f', '#a6ff00', '#00e0ff', '#ffd60a', '#bf5af2', '#fff']) {
  const ctx = canvas.getContext('2d');
  const dpr = Math.min(2, devicePixelRatio || 1);
  canvas.width = innerWidth * dpr; canvas.height = innerHeight * dpr; ctx.scale(dpr, dpr);
  const parts = Array.from({ length: 140 }, () => ({
    x: innerWidth / 2 + (Math.random() - 0.5) * 80, y: innerHeight * 0.35,
    vx: (Math.random() - 0.5) * 14, vy: -6 - Math.random() * 12, r: Math.random() * Math.PI,
    vr: (Math.random() - 0.5) * 0.3, w: 6 + Math.random() * 6, h: 4 + Math.random() * 6, c: colors[(Math.random() * colors.length) | 0],
  }));
  const t0 = performance.now();
  (function frame(now) {
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    for (const p of parts) {
      p.vy += 0.35; p.vx *= 0.99; p.x += p.vx; p.y += p.vy; p.r += p.vr;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.fillStyle = p.c; ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); ctx.restore();
    }
    if (now - t0 < 3500) requestAnimationFrame(frame); else ctx.clearRect(0, 0, innerWidth, innerHeight);
  })(t0);
}
