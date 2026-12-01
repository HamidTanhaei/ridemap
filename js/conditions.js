// Weather + air quality strip (Apple-Fitness-like): icon + value + label for
// Weather (temperature), Humidity and Air Quality (US AQI). Open-Meteo, no key.
// Refreshes automatically at most once an hour; a tap refreshes only if the data is ≥ 1 h old.

export const REFRESH_MS = 3600 * 1000;
const KEY = 'ridemap-conditions';

export async function fetchConditions(lat, lon) {
  const p = (extra) => new URLSearchParams({ latitude: lat.toFixed(3), longitude: lon.toFixed(3), timezone: 'auto', ...extra });
  const [w, a] = await Promise.all([
    fetch('https://api.open-meteo.com/v1/forecast?' + p({ current: 'temperature_2m,relative_humidity_2m,weather_code,is_day,apparent_temperature,wind_speed_10m' })).then((r) => r.json()),
    fetch('https://air-quality-api.open-meteo.com/v1/air-quality?' + p({ current: 'us_aqi,pm2_5' })).then((r) => r.json()).catch(() => null),
  ]);
  const c = w.current || {};
  return {
    at: Date.now(), lat, lon,
    temp: c.temperature_2m, feels: c.apparent_temperature, humidity: c.relative_humidity_2m,
    code: c.weather_code, day: c.is_day === 1, wind: c.wind_speed_10m,
    aqi: a?.current?.us_aqi ?? null, pm25: a?.current?.pm2_5 ?? null,
  };
}

export const loadCached = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } };
export const saveCached = (c) => localStorage.setItem(KEY, JSON.stringify(c));

// ---- descriptions ----
export function conditionName(code) {
  if (code === 0) return 'Clear';
  if (code <= 2) return 'Partly cloudy';
  if (code === 3) return 'Cloudy';
  if (code === 45 || code === 48) return 'Fog';
  if (code >= 51 && code <= 57) return 'Drizzle';
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return 'Rain';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'Snow';
  if (code >= 95) return 'Thunderstorm';
  return '';
}

// US AQI bands (EPA)
export function aqiBand(v) {
  if (v == null) return { label: '—', color: '#8e8e93' };
  if (v <= 50) return { label: 'Good', color: '#34c759' };
  if (v <= 100) return { label: 'Moderate', color: '#ffd60a' };
  if (v <= 150) return { label: 'Unhealthy for sensitive groups', short: 'Sensitive', color: '#ff9f0a' };
  if (v <= 200) return { label: 'Unhealthy', color: '#ff453a' };
  if (v <= 300) return { label: 'Very unhealthy', color: '#bf5af2' };
  return { label: 'Hazardous', color: '#a2453d' };
}

// ---- icons (inline SVG, 24×24, currentColor) ----
const S = (body, extra = '') => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" ${extra}>${body}</svg>`;
const SUN = '<circle cx="12" cy="12" r="4" fill="#ffd60a" stroke="#ffd60a"/><path stroke="#ffd60a" d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/>';
const MOON = '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" fill="#e5e5ea" stroke="#e5e5ea"/>';
const CLOUD = (y = 0, fill = '#e5e5ea') => `<path transform="translate(0 ${y})" d="M7 17a4 4 0 0 1-.5-7.97A5.5 5.5 0 0 1 17 8.5a3.75 3.75 0 0 1 0 7.5z" fill="${fill}" stroke="${fill}" stroke-width="1"/>`;

export function weatherIconSVG(code, day = true) {
  const small = day ? '<g transform="translate(-4 -4) scale(.7)">' + SUN + '</g>' : '<g transform="translate(-3 -4) scale(.7)">' + MOON + '</g>';
  if (code === 0) return S(day ? SUN : MOON);
  if (code <= 2) return S(small + CLOUD(1));
  if (code === 3) return S(CLOUD(-1));
  if (code === 45 || code === 48) return S(CLOUD(-4) + '<path stroke="#c7c7cc" d="M4 17h16M6 20h12"/>');
  if ((code >= 71 && code <= 77) || code === 85 || code === 86)
    return S(CLOUD(-4) + '<g fill="#fff" stroke="none"><circle cx="8" cy="18" r="1.2"/><circle cx="12" cy="20.5" r="1.2"/><circle cx="16" cy="18" r="1.2"/></g>');
  if (code >= 95) return S(CLOUD(-4) + '<path stroke="#ffd60a" stroke-width="2" d="M12.5 14.5 10 19h3l-1.5 3.5"/>');
  if (code >= 51) return S(CLOUD(-4) + '<path stroke="#64d2ff" stroke-width="2" d="M8 16.5l-1 3M12 16.5l-1 3M16 16.5l-1 3"/>');
  return S(CLOUD(-1));
}

// humidity: wavy lines + droplet (like the Fitness app)
export const HUMIDITY_SVG = S('<path stroke="#c7c7cc" d="M3 8c2 0 2-1.5 4-1.5S9 8 11 8M3 12c2 0 2-1.5 4-1.5S9 12 11 12M3 16c2 0 2-1.5 4-1.5S9 16 11 16"/><path fill="#64d2ff" stroke="#64d2ff" d="M17.5 6.5c-1.8 2.6-3 4.3-3 5.9a3 3 0 0 0 6 0c0-1.6-1.2-3.3-3-5.9z"/>');

// air quality: a cloud of particles; dots tinted with the AQI colour
export function airIconSVG(color) {
  const dots = [[12, 4, 1.4], [7, 6.5, 1.2], [17, 6.5, 1.2], [4.5, 11, 1.1], [9.5, 10, 1.4], [14.5, 10, 1.4], [19.5, 11, 1.1], [7, 15, 1.2], [12, 14, 1.4], [17, 15, 1.2], [9.5, 19, 1.1], [14.5, 19, 1.1]];
  return S(`<g fill="${color}" stroke="none">${dots.map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}"/>`).join('')}</g>`);
}

export function ageText(at) {
  const m = Math.round((Date.now() - at) / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
}
