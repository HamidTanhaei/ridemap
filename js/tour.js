// Tour engine: spotlight one real control, dim + block everything else, Pedal explains in a bubble,
// and the step waits until the user taps the real control (or Next).
// Step: { target?, pose?, text, wait: 'click'|'next'|'none', swallow?, next?, buttons?, pad?, round?, before?, after?, card? }
const MASCOT = (pose) => `mascot/${pose || 'point'}.webp`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let root = null, active = false, skipFlag = false, raf = null;
export const tourActive = () => active;

function build() {
  root = document.createElement('div');
  root.className = 'tour';
  root.innerHTML = `
    <svg class="tour-dim" width="100%" height="100%"><defs><mask id="tour-mask"><rect width="100%" height="100%" fill="#fff"/><rect class="tour-hole" rx="16" fill="#000"/></mask></defs>
      <rect width="100%" height="100%" fill="rgba(4,8,22,.74)" mask="url(#tour-mask)"/></svg>
    <div class="tour-block" data-b="t"></div><div class="tour-block" data-b="l"></div><div class="tour-block" data-b="r"></div><div class="tour-block" data-b="b"></div>
    <div class="tour-ring"></div>
    <div class="tour-hand"><svg viewBox="0 0 24 24" width="40" height="40"><path d="M9 11V4.5a1.5 1.5 0 0 1 3 0V10l.1-1.4a1.5 1.5 0 0 1 3 .1V11l.1-.8a1.5 1.5 0 0 1 3 .2V12l.2-.4a1.4 1.4 0 0 1 2.6 1v3.7A6.7 6.7 0 0 1 14.2 23h-1.4a6 6 0 0 1-4.6-2.2l-4-4.8a1.6 1.6 0 0 1 2.3-2.2L9 16z" fill="#fff" stroke="#1F3300" stroke-width="1.2" stroke-linejoin="round"/></svg></div>
    <div class="tour-card hidden"></div>
    <div class="tour-bubble"><img class="tour-pedal" alt="Pedal"><div class="tour-say"><div class="tour-name">PEDAL<button class="tour-skip">Skip intro ›</button></div><div class="tour-text"></div><div class="tour-btns"></div></div></div>
`;
  document.body.appendChild(root);
  root.querySelector('.tour-skip').onclick = () => { skipFlag = true; root.dispatchEvent(new Event('tourskip')); };
}

const resolveEl = (t) => (typeof t === 'function' ? t() : typeof t === 'string' ? document.querySelector(t) : t) || null;
const visible = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'; };

function place(el, step) {
  const hole = root.querySelector('.tour-hole'), ring = root.querySelector('.tour-ring'), hand = root.querySelector('.tour-hand');
  const B = Object.fromEntries([...root.querySelectorAll('.tour-block')].map((b) => [b.dataset.b, b]));
  const W = innerWidth, H = innerHeight;
  if (!el) {
    hole.setAttribute('width', 0); hole.setAttribute('height', 0);
    ring.style.display = hand.style.display = 'none';
    Object.assign(B.t.style, { left: '0', top: '0', width: `${W}px`, height: `${H}px` });
    for (const k of 'lrb') B[k].style.display = 'none';
    B.t.style.display = '';
    return null;
  }
  const r = el.getBoundingClientRect(), p = step.pad ?? 8;
  const x = Math.max(0, r.left - p), y = Math.max(0, r.top - p), w = Math.min(W, r.right + p) - x, h = Math.min(H, r.bottom + p) - y;
  const rad = step.round ? Math.min(w, h) / 2 : 18;
  Object.entries({ x, y, width: w, height: h, rx: rad }).forEach(([k, v]) => hole.setAttribute(k, v));
  Object.assign(ring.style, { display: '', left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px`, borderRadius: `${rad}px` });
  hand.style.display = step.wait === 'click' ? '' : 'none';
  Object.assign(hand.style, { left: `${x + w / 2 - 8}px`, top: `${y + h * 0.55}px` });
  // blockers around the hole (the hole itself lets taps through to the real control);
  // on "Next" steps the whole screen is blocked
  for (const k of 'tlrb') B[k].style.display = '';
  if (step.wait !== 'click') {
    Object.assign(B.t.style, { left: '0', top: '0', width: `${W}px`, height: `${H}px` });
    for (const k of 'lrb') B[k].style.display = 'none';
  } else {
    Object.assign(B.t.style, { left: '0', top: '0', width: `${W}px`, height: `${y}px` });
    Object.assign(B.b.style, { left: '0', top: `${y + h}px`, width: `${W}px`, height: `${Math.max(0, H - y - h)}px` });
    Object.assign(B.l.style, { left: '0', top: `${y}px`, width: `${x}px`, height: `${h}px` });
    Object.assign(B.r.style, { left: `${x + w}px`, top: `${y}px`, width: `${Math.max(0, W - x - w)}px`, height: `${h}px` });
  }
  return { x, y, w, h };
}

function placeBubble(box) {
  const bub = root.querySelector('.tour-bubble');

  // bubble goes on the side of the screen away from the spotlight
  const below = !box || box.y + box.h / 2 < innerHeight * 0.5;
  bub.classList.toggle('at-bottom', below);
  bub.classList.toggle('at-top', !below);
}

async function typeInto(el, html, { fast } = {}) {
  el.innerHTML = html;
  const nodes = [];
  const walk = (n) => { for (const c of n.childNodes) c.nodeType === 3 ? nodes.push([c, c.textContent]) : walk(c); };
  walk(el);
  if (fast) return;
  nodes.forEach(([n]) => { n.textContent = ''; });
  let done = false;
  el.closest('.tour-bubble').onclick = () => { done = true; };
  for (const [n, full] of nodes) {
    for (let i = 1; i <= full.length; i++) {
      if (done || skipFlag) { n.textContent = full; break; }
      n.textContent = full.slice(0, i);
      await sleep(full[i - 1] === ' ' ? 8 : 20);
    }
  }
  for (const [n, full] of nodes) n.textContent = full;
}

// Wait for a tap on the real target (capture phase so we see it first; swallow = the app must not act on it)
function waitClick(getEl, swallow) {
  return new Promise((res) => {
    const h = (e) => {
      const el = getEl();
      if (!el || !el.contains(e.target)) return;
      if (swallow) { e.stopPropagation(); e.preventDefault(); }
      document.removeEventListener('click', h, true);
      setTimeout(() => res('click'), swallow ? 0 : 60);
    };
    document.addEventListener('click', h, true);
    root.addEventListener('tourskip', () => { document.removeEventListener('click', h, true); res('skip'); }, { once: true });
  });
}

async function runStep(step, ctx) {
  if (window.__tourDebug) console.log('TOUR step', (step.text || '').slice(0, 30), performance.now() | 0);
  if (step.before) await step.before(ctx);
  if (skipFlag) return 'skip';
  let el = step.target ? resolveEl(step.target) : null;
  if (step.target && !visible(el)) {
    // give the UI a moment (sheets animate in), then scroll into view
    for (let i = 0; i < 15 && !visible(el); i++) { await sleep(100); el = resolveEl(step.target); }
    if (!visible(el)) return step.optional ? 'missing' : 'missing';
  }
  if (el && step.scroll !== false) { el.scrollIntoView?.({ block: 'center', behavior: 'smooth' }); await sleep(380); }

  const card = root.querySelector('.tour-card');
  card.classList.toggle('hidden', !step.card);
  if (step.card) card.innerHTML = step.card;
  root.classList.toggle('has-card', !!step.card);
  root.querySelector('.tour-skip').classList.toggle('hidden', !!step.noSkip);

  const track = () => { const box = place(resolveEl(step.target), step); placeBubble(step.card ? { y: 0, h: 0 } : box); raf = requestAnimationFrame(track); };
  cancelAnimationFrame(raf);
  if (el) track(); else { place(null, step); placeBubble(step.card ? { y: 0, h: 0 } : null); }

  const bub = root.querySelector('.tour-bubble');
  bub.classList.toggle('hidden', !step.text);
  const img = root.querySelector('.tour-pedal');
  img.src = MASCOT(step.pose);
  bub.classList.remove('pop'); void bub.offsetWidth; bub.classList.add('pop');
  const btns = root.querySelector('.tour-btns');
  btns.innerHTML = '';
  const textP = step.text ? typeInto(root.querySelector('.tour-text'), step.text) : Promise.resolve();

  let result;
  if (step.wait === 'click') {
    result = await waitClick(() => resolveEl(step.target), step.swallow);
  } else if (step.wait === 'none') {
    await textP; result = 'auto';
    if (step.until) await step.until(ctx);
    if (step.ms) await sleep(step.ms);
  } else {
    const buttons = step.buttons || [{ label: step.next || 'NEXT', value: 'next', kind: 'lime' }];
    btns.innerHTML = buttons.map((b, i) => `<button class="kd-btn ${b.kind || 'lime'} sm" data-i="${i}">${b.label}</button>`).join('');
    const scope = step.card ? card : btns;
    if (step.card) btns.innerHTML = '';
    result = await new Promise((res) => {
      const onTap = (e) => { const b = e.target.closest('[data-i]'); if (b) { scope.removeEventListener('click', onTap); res(buttons[+b.dataset.i].value); } };
      scope.addEventListener('click', onTap);
      if (step.card) card.querySelectorAll('[data-value]').forEach((b) => b.addEventListener('click', () => res(b.dataset.value), { once: true }));
      root.addEventListener('tourskip', () => res('skip'), { once: true });
    });
  }
  cancelAnimationFrame(raf);
  if (skipFlag || result === 'skip') return 'skip';
  if (step.after) await step.after(ctx, result);
  return result;
}

// Run a list of steps. Returns 'done' or 'skipped'.
export async function runTour(steps, { onEnd } = {}) {
  if (active) return 'busy';
  active = true; skipFlag = false;
  build();
  document.body.classList.add('touring');
  const ctx = {};
  let out = 'done';
  try {
    for (const step of steps) {
      const r = await runStep(step, ctx);
      if (r === 'skip') { out = 'skipped'; break; }
      if (step.branch) { const extra = step.branch(r, ctx); if (extra) steps.splice(steps.indexOf(step) + 1, 0, ...extra); }
    }
  } catch (e) { console.error('tour', e); out = 'skipped'; }
  cancelAnimationFrame(raf);
  root.classList.add('out');
  const r = root; setTimeout(() => r.remove(), 300);
  document.body.classList.remove('touring');
  active = false;
  await onEnd?.(out, ctx);
  return out;
}
