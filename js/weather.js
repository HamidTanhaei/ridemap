// Rain warning: Open-Meteo forecast (free, no key) → falling-rain overlay on the map + a banner.
// States: 'now' (raining/snowing here), 'soon' (expected within ~2 h), null (dry).

const RAIN_CODES = new Set([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82]);
const SNOW_CODES = new Set([71, 73, 75, 77, 85, 86]);
const STORM_CODES = new Set([95, 96, 99]);
const SOON_MS = 2 * 3600 * 1000;

export async function fetchWeather(lat, lon) {
  const u = 'https://api.open-meteo.com/v1/forecast?' + new URLSearchParams({
    latitude: lat.toFixed(3), longitude: lon.toFixed(3),
    current: 'precipitation,snowfall,weather_code',
    minutely_15: 'precipitation,weather_code', forecast_minutely_15: '12',
    hourly: 'precipitation_probability', forecast_hours: '3', timezone: 'auto',
  });
  const r = await fetch(u);
  if (!r.ok) throw new Error(`weather ${r.status}`);
  return classify(await r.json(), Date.now());
}

// Pure: API response → {state, kind, mmh, inMin, prob}
export function classify(j, now) {
  const off = (j.utc_offset_seconds || 0) * 1000;
  const t = (s) => Date.parse(s + 'Z') - off;
  const kindOf = (code, snow) => (STORM_CODES.has(code) ? 'storm' : SNOW_CODES.has(code) || snow > 0 ? 'snow' : 'rain');
  const c = j.current || {};
  const step = (c.interval || 900) / 3600; // hours per value
  const wet = (code, mm) => mm >= 0.05 || RAIN_CODES.has(code) || SNOW_CODES.has(code) || STORM_CODES.has(code);
  if (wet(c.weather_code, c.precipitation || 0)) {
    return { state: 'now', kind: kindOf(c.weather_code, c.snowfall), mmh: (c.precipitation || 0) / step };
  }
  const m = j.minutely_15 || {};
  for (let i = 0; i < (m.time || []).length; i++) {
    const at = t(m.time[i]);
    if (at < now - 15 * 60000 || at > now + SOON_MS) continue;
    if (wet(m.weather_code?.[i], m.precipitation?.[i] || 0)) {
      return { state: at <= now ? 'now' : 'soon', kind: kindOf(m.weather_code?.[i], 0), mmh: (m.precipitation[i] || 0) * 4, inMin: Math.max(0, Math.round((at - now) / 60000)) };
    }
  }
  const h = j.hourly || {};
  for (let i = 0; i < (h.time || []).length; i++) {
    const at = t(h.time[i]);
    if (at + 3600000 < now || at > now + SOON_MS) continue;
    const p = h.precipitation_probability?.[i] ?? 0;
    if (p >= 60) return { state: 'soon', kind: 'rain', prob: p, inMin: Math.max(0, Math.round((at - now) / 60000)) };
  }
  return { state: null };
}

// Full-screen canvas of falling drops (or flakes). Doesn't block taps.
export function createRainLayer(canvas) {
  const ctx = canvas.getContext('2d');
  let drops = [], raf = null, cfg = null, flashAt = 0;

  function resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = innerWidth * dpr; canvas.height = innerHeight * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  addEventListener('resize', resize);

  function spawn(randomY) {
    const snow = cfg.kind === 'snow';
    return {
      x: Math.random() * (innerWidth + 100) - 50,
      y: randomY ? Math.random() * innerHeight : -20 - Math.random() * 100,
      len: snow ? 0 : 10 + Math.random() * 14,
      r: snow ? 1.2 + Math.random() * 2.4 : 0,
      v: snow ? 0.6 + Math.random() * 1.0 : (cfg.state === 'soon' ? 7 : 11) + Math.random() * 7,
      a: (cfg.state === 'soon' ? 0.22 : 0.45) + Math.random() * 0.3,
      sway: Math.random() * Math.PI * 2,
    };
  }

  let last = 0;
  function frame(ts) {
    raf = requestAnimationFrame(frame);
    // 30 fps is plenty for rain and halves the work (the glass controls above re-blur every frame)
    if (ts - last < 31) return;
    const step = last ? Math.min(3, (ts - last) / 16.7) : 2;
    last = ts;
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    const snow = cfg.kind === 'snow', wind = 1.6;
    if (cfg.kind === 'storm' && ts > flashAt) { // occasional lightning
      if (flashAt) { ctx.fillStyle = 'rgba(220,230,255,.18)'; ctx.fillRect(0, 0, innerWidth, innerHeight); }
      flashAt = ts + 4000 + Math.random() * 9000;
    }
    ctx.lineCap = 'round';
    for (const d of drops) {
      if (snow) {
        d.sway += 0.02 * step;
        d.x += Math.sin(d.sway) * 0.5 * step; d.y += d.v * step;
        ctx.fillStyle = `rgba(255,255,255,${d.a})`;
        ctx.beginPath(); ctx.arc(d.x, d.y, d.r, 0, 7); ctx.fill();
      } else {
        d.x += wind * (d.v / 12) * step; d.y += d.v * step;
        ctx.strokeStyle = `rgba(180,215,255,${d.a})`;
        ctx.lineWidth = 1.3;
        ctx.beginPath(); ctx.moveTo(d.x, d.y); ctx.lineTo(d.x - wind * (d.len / 12), d.y - d.len); ctx.stroke();
      }
      if (d.y > innerHeight + 20) Object.assign(d, spawn(false));
    }
  }

  return {
    set(next) {
      cfg = next && next.state ? next : null;
      cancelAnimationFrame(raf); raf = null;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      canvas.classList.toggle('hidden', !cfg);
      if (!cfg) return;
      resize();
      const n = cfg.state === 'soon' ? 45 : Math.round(Math.min(320, 90 + (cfg.mmh || 0) * 50));
      drops = Array.from({ length: cfg.kind === 'snow' ? Math.round(n * 0.7) : n }, () => spawn(true));
      if (document.visibilityState === 'visible') raf = requestAnimationFrame(frame);
    },
    pause() { cancelAnimationFrame(raf); raf = null; },
    resume() { if (cfg && !raf) raf = requestAnimationFrame(frame); },
  };
}

export function weatherText(w) {
  if (!w?.state) return '';
  const what = w.kind === 'snow' ? 'Snow' : w.kind === 'storm' ? 'Storm' : 'Rain';
  if (w.state === 'now') {
    const mmh = w.mmh || 0;
    const level = w.kind === 'snow' ? '' : mmh < 0.5 ? 'Light ' : mmh < 4 ? '' : 'Heavy ';
    return `${level}${level ? what.toLowerCase() : what} now · slippery roads`;
  }
  const when = w.inMin <= 15 ? 'any minute' : w.inMin < 60 ? `in ~${Math.round(w.inMin / 5) * 5} min` : `in ~${Math.round(w.inMin / 60)} h`;
  return `${what} ${when}${w.prob ? ` (${w.prob}%)` : ''}`;
}

// Small inline icons (emoji fonts vary between phones)
const CLOUD = '<path d="M7 15a4 4 0 0 1-.6-7.96A5.5 5.5 0 0 1 17 7.5a3.75 3.75 0 0 1 .25 7.5H7z" fill="currentColor"/>';
export function weatherIcon(w) {
  const drops = w.kind === 'snow'
    ? '<circle cx="8" cy="19" r="1.3"/><circle cx="12" cy="21" r="1.3"/><circle cx="16" cy="19" r="1.3"/>'
    : w.kind === 'storm'
      ? '<path d="M12.5 15.5 10 20h3l-1.5 3.5" fill="none" stroke="#ffd54f" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>'
      : `<path d="M8 17.5l-1 3M12 17.5l-1 3M16 17.5l-1 3" stroke="#7cc4ff" stroke-width="1.8" stroke-linecap="round"${w.state === 'soon' ? ' opacity=".55"' : ''}/>`;
  return `<svg viewBox="0 0 24 24" width="22" height="22" fill="#7cc4ff">${CLOUD}${drops}</svg>`;
}
