// Celebration effects: one canvas particle system + DOM tricks, per reaction.
// party = confetti · fire = flame burst · clap = ripples + hands · rocket = badge launches with a trail.
const COLORS = {
  party: ['#fa114f', '#a6ff00', '#00e0ff', '#ffd60a', '#bf5af2', '#ffffff'],
  fire: ['#ffd60a', '#ff9f0a', '#ff6b00', '#ff3b30', '#fff3b0'],
  clap: ['#ffd60a', '#ffffff', '#ffcc80'],
  rocket: ['#ffffff', '#ffd60a', '#ff9f0a', '#00e0ff'],
  power: ['#FFEA7A', '#FFC21A', '#ffffff', '#7FE8FF'],
  trophy: ['#FFD27A', '#F2A93B', '#7FE8FF', '#ffffff', '#C6F432'],
  love: ['#FF9BBA', '#FF4F7E', '#ffffff', '#E37BFF'],
};
// the redesigned picker's reactions reuse the effects: power = rocket launch, trophy = confetti, love = hearts
const EFFECT = { power: 'rocket', trophy: 'party', love: 'love' };
export const REACTION_EMOJI = { party: '🎉', fire: '🔥', clap: '👏', rocket: '🚀', power: '⚡', trophy: '🏆', love: '❤️' };

let canvas, ctx, parts = [], raf = null;
function ensureCanvas() {
  if (canvas && document.body.contains(canvas)) return;
  canvas = document.createElement('canvas');
  canvas.className = 'fx-canvas';
  document.body.appendChild(canvas);
  ctx = canvas.getContext('2d');
}
function size() {
  const dpr = Math.min(2, devicePixelRatio || 1);
  canvas.width = innerWidth * dpr; canvas.height = innerHeight * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
function loop() {
  ctx.clearRect(0, 0, innerWidth, innerHeight);
  parts = parts.filter((p) => p.life > 0);
  for (const p of parts) {
    p.vy += p.g; p.vx *= p.drag; p.vy *= p.drag; p.x += p.vx; p.y += p.vy; p.r += p.vr; p.life -= 1;
    ctx.globalAlpha = Math.max(0, Math.min(1, p.life / p.fade));
    ctx.fillStyle = p.c;
    if (p.shape === 'dot') { ctx.beginPath(); ctx.arc(p.x, p.y, p.s * (p.grow ? 1 + (1 - p.life / p.max) * 1.5 : 1), 0, 7); ctx.fill(); }
    else if (p.shape === 'heart') {
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r); const h = p.s;
      ctx.beginPath(); ctx.moveTo(0, h * 0.35); ctx.bezierCurveTo(-h, -h * 0.3, -h * 0.4, -h, 0, -h * 0.4); ctx.bezierCurveTo(h * 0.4, -h, h, -h * 0.3, 0, h * 0.35); ctx.fill(); ctx.restore();
    } else if (p.shape === 'emoji') { ctx.font = `${p.s}px system-ui`; ctx.fillText(p.e, p.x, p.y); }
    else { ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.fillRect(-p.s / 2, -p.s / 3, p.s, p.s * 0.66); ctx.restore(); }
  }
  ctx.globalAlpha = 1;
  raf = parts.length ? requestAnimationFrame(loop) : (ctx.clearRect(0, 0, innerWidth, innerHeight), null);
}
const add = (p) => parts.push({ vr: 0, r: 0, drag: 0.985, g: 0.3, fade: 30, shape: 'rect', ...p, max: p.life });

// Play a reaction effect from an element (usually the badge). mega = bigger + longer.
export function playReaction(reaction, el, { mega = false } = {}) {
  ensureCanvas(); size();
  const b = el?.getBoundingClientRect() || { left: innerWidth / 2, top: innerHeight / 2, width: 0, height: 0 };
  const cx = b.left + b.width / 2, cy = b.top + b.height / 2;
  const k = mega ? 2.2 : 1, cols = COLORS[reaction] || COLORS.party;
  reaction = EFFECT[reaction] || reaction;
  const pick = () => cols[(Math.random() * cols.length) | 0];
  if (reaction === 'party') {
    for (let i = 0; i < 120 * k; i++) {
      const a = Math.random() * Math.PI * 2, v = 6 + Math.random() * 12 * (mega ? 1.4 : 1);
      add({ x: cx, y: cy, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 6, s: 6 + Math.random() * 6, c: pick(), vr: (Math.random() - 0.5) * 0.4, life: 90 + Math.random() * 40 });
    }
  } else if (reaction === 'fire') {
    for (let i = 0; i < 160 * k; i++) {
      add({ shape: 'dot', grow: true, x: cx + (Math.random() - 0.5) * b.width * 0.8, y: cy + b.height * 0.3, vx: (Math.random() - 0.5) * 3,
        vy: -4 - Math.random() * 8 * (mega ? 1.5 : 1), g: -0.05, drag: 0.97, s: 3 + Math.random() * 5, c: pick(), life: 40 + Math.random() * 40, fade: 25 });
    }
  } else if (reaction === 'clap') {
    for (let i = 0; i < (mega ? 4 : 2); i++) setTimeout(() => ripple(cx, cy, b.width), i * 180);
    for (let i = 0; i < 14 * k; i++) {
      const a = Math.random() * Math.PI * 2, v = 4 + Math.random() * 6;
      add({ shape: 'emoji', e: '👏', x: cx, y: cy, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 3, g: 0.12, s: 22 + Math.random() * 14, life: 70, fade: 25 });
    }
    for (let i = 0; i < 60 * k; i++) {
      const a = Math.random() * Math.PI * 2, v = 3 + Math.random() * 8;
      add({ shape: 'dot', x: cx, y: cy, vx: Math.cos(a) * v, vy: Math.sin(a) * v, g: 0, s: 2 + Math.random() * 2, c: pick(), life: 40, fade: 20 });
    }
  } else if (reaction === 'love') {
    for (let i = 0; i < (mega ? 3 : 1); i++) setTimeout(() => ripple(cx, cy, b.width), i * 200);
    for (let i = 0; i < 40 * k; i++) {
      const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.4, v = 4 + Math.random() * 9;
      add({ shape: 'heart', x: cx, y: cy, vx: Math.cos(a) * v, vy: Math.sin(a) * v, g: 0.08, drag: 0.975, s: 8 + Math.random() * 10, c: pick(), vr: (Math.random() - 0.5) * 0.08, life: 80 + Math.random() * 30, fade: 25 });
    }
  } else if (reaction === 'rocket') {
    if (el) {
      el.classList.remove('fx-launch'); void el.offsetWidth; el.classList.add('fx-launch');
      setTimeout(() => el.classList.remove('fx-launch'), 1700);
    }
    const t0 = performance.now();
    const trail = () => {
      const t = performance.now() - t0;
      if (t > 900) return;
      const y = cy + b.height * 0.4 - (t / 900) ** 2 * (innerHeight + b.height);
      for (let i = 0; i < 6 * k; i++)
        add({ shape: 'dot', grow: true, x: cx + (Math.random() - 0.5) * 18, y, vx: (Math.random() - 0.5) * 2, vy: 2 + Math.random() * 4, g: 0.02, drag: 0.96, s: 3 + Math.random() * 4, c: pick(), life: 30 + Math.random() * 20, fade: 20 });
      requestAnimationFrame(trail);
    };
    trail();
    setTimeout(() => { for (let i = 0; i < 70 * k; i++) { const a = Math.random() * Math.PI * 2, v = 3 + Math.random() * 9; add({ x: cx, y: 60, vx: Math.cos(a) * v, vy: Math.sin(a) * v, s: 5 + Math.random() * 4, c: pick(), vr: 0.2, life: 80 }); } }, 850);
  }
  if (mega) flash();
  if (!raf) raf = requestAnimationFrame(loop);
  navigator.vibrate?.(mega ? [40, 40, 80, 40, 160] : reaction === 'clap' ? [30, 60, 30] : 50);
}

function ripple(x, y, w) {
  const r = document.createElement('i');
  r.className = 'fx-ripple';
  r.style.left = `${x}px`; r.style.top = `${y}px`; r.style.width = r.style.height = `${w || 160}px`;
  document.body.appendChild(r);
  setTimeout(() => r.remove(), 900);
}
function flash() {
  const f = document.createElement('i');
  f.className = 'fx-flash';
  document.body.appendChild(f);
  setTimeout(() => f.remove(), 600);
}

// count a number up inside an element
export function rollUp(el, from, to, ms = 900) {
  const t0 = performance.now();
  const step = (now) => {
    const k = Math.min(1, (now - t0) / ms), e = 1 - (1 - k) ** 3;
    el.textContent = Math.round(from + (to - from) * e).toLocaleString('en-US');
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
