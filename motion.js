// All motion, and the swipe between the tabs. Loaded after app.js, which calls the functions below.
// Rule used throughout: real elements move (never a snapshot of the page), so everything stays tappable.

const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)';
const EASE_DRAWER = 'cubic-bezier(0.32, 0.72, 0, 1)';
const lessMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------- List changes: measure, re-render, move the real rows from where they were ----------
const leaving = new Map(); // category id → its section, folding away after the last item was ticked
const flash = new Set();   // ids of items just added from the add bar / a recipe

function measureList() {
  const rows = new Map();
  const cards = new Map();
  listEl.querySelectorAll('.category').forEach((sec) => {
    if (sec.classList.contains('leaving')) return;
    const card = sec.querySelector('.cat-card');
    const box = card.getBoundingClientRect();
    cards.set(sec.dataset.cat, { sec, h: box.height, sectionH: sec.getBoundingClientRect().height });
    if (!box.height) return;
    sec.querySelectorAll('.item').forEach((li) => {
      rows.set(li.dataset.id, { li, cat: sec.dataset.cat, y: li.getBoundingClientRect().top - box.top,
        fade: li.classList.contains('going') ? getComputedStyle(li).opacity : 1 }); // still fading from the previous tick
    });
  });
  return { rows, cards };
}

function animateHeight(el, from, to, ms, extra = [{}, {}]) {
  return el.animate(
    [{ height: `${from}px`, overflow: 'hidden', ...extra[0] }, { height: `${to}px`, overflow: 'hidden', ...extra[1] }],
    { duration: ms, easing: EASE_OUT },
  );
}

// `bought`: the last item in an aisle was ticked in the store, so the count turns into a check before the card folds.
function foldAway(sec, catId, sectionH, bought) {
  sec.classList.add('leaving');
  sec.inert = true;
  leaving.set(catId, sec);
  if (bought) sec.querySelectorAll('.item').forEach(markDone);
  const count = sec.querySelector('.cat-count');
  if (bought && count) {
    count.innerHTML = CHECK_SVG;
    count.classList.add('cat-done');
    count.animate([{ opacity: 0, transform: 'scale(0.9)' }, { opacity: 1, transform: 'none' }], { duration: 160, easing: EASE_OUT });
  }
  const fold = sec.animate(
    [{ height: `${sectionH}px`, opacity: 1, overflow: 'hidden' },
      { height: '0px', marginTop: '0px', marginBottom: '0px', opacity: 0, overflow: 'hidden' }],
    { duration: 200, delay: bought ? 320 : 0, easing: EASE_OUT, fill: 'forwards' },
  );
  fold.onfinish = () => { sec.remove(); leaving.delete(catId); };
}

function markDone(li) {
  li.classList.add('done');
  li.querySelector('.check').setAttribute('aria-checked', 'true');
}

function animateChange(renderFn) {
  if (lessMotion()) { renderFn(); leaving.clear(); announce(); return; }
  const before = measureList();
  renderFn();
  const live = new Map([...listEl.querySelectorAll('.category')].map((s) => [s.dataset.cat, s]));

  // Sections still folding from an earlier tick go back in place, so a quick next tick doesn't cut them off.
  const order = sortedCats().map((c) => c.id);
  const insertInOrder = (sec, id) => {
    const next = order.slice(order.indexOf(id) + 1).map((x) => live.get(x)).find(Boolean);
    listEl.insertBefore(sec, next || null);
  };
  leaving.forEach((sec, id) => { if (live.has(id)) leaving.delete(id); else insertInOrder(sec, id); });
  before.cards.forEach(({ sec, sectionH }, id) => {
    if (live.has(id) || leaving.has(id)) return;
    // Emptied some other way (deleting, moving, or in the full list): it just folds.
    const bought = prefs.mode === 'shop' && (id === ONCE || data.items.some((it) => it.categoryId === id));
    insertInOrder(sec, id);
    foldAway(sec, id, sectionH, bought);
  });

  // Read everything first, then start animating.
  const after = measureList();
  const jobs = [];
  after.cards.forEach((now, id) => {
    const was = before.cards.get(id);
    const card = now.sec.querySelector('.cat-card');
    if (!was) {
      jobs.push(() => animateHeight(now.sec, 0, now.sectionH, 200, [{ opacity: 0 }, { opacity: 1 }]));
    } else if (Math.abs(was.h - now.h) > 0.5) {
      jobs.push(() => animateHeight(card, was.h, now.h, 200));
    }
  });
  let entering = 0;
  after.rows.forEach((now, id) => {
    const was = before.rows.get(id);
    if (was && was.cat === now.cat) {
      const dy = was.y - now.y;
      if (Math.abs(dy) > 0.5) {
        jobs.push(() => now.li.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: 200, easing: EASE_OUT }));
      }
    } else if (before.cards.get(now.cat)?.h && entering++ < 12) {
      jobs.push(() => now.li.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: 'ease' }));
    }
  });
  // Rows that left a card that is still there: show them ticked for a moment while the others close the gap.
  let going = 0;
  before.rows.forEach((was, id) => {
    if (after.rows.has(id) || !after.cards.has(was.cat) || going++ >= 12) return;
    const item = data.items.find((it) => it.id === id);
    if (!item || !item.needed) markDone(was.li);
    was.li.classList.add('going');
    was.li.style.top = `${was.y}px`;
    was.li.inert = true;
    jobs.push(() => {
      after.cards.get(was.cat).sec.querySelector('.cat-card').append(was.li);
      was.li.animate([{ opacity: was.fade }, { opacity: 0 }], { duration: 160 * was.fade, easing: 'ease', fill: 'forwards' })
        .onfinish = () => was.li.remove();
    });
  });
  jobs.forEach((run) => run());
  announce();
}

// Added from the add bar or a recipe: the count bumps, and the new rows are tinted for a moment.
function announce() {
  if (!flash.size) return;
  const ids = [...flash];
  flash.clear();
  if (!lessMotion()) {
    document.getElementById('shop-count').animate(
      [{ transform: 'none' }, { transform: 'scale(1.22)', offset: 0.35 }, { transform: 'none' }], { duration: 260, easing: 'ease-out' });
  }
  ids.forEach((id) => {
    const li = listEl.querySelector(`.item[data-id="${id}"]`);
    if (li) li.animate([{ backgroundColor: 'var(--chip-bg)' }, { backgroundColor: 'var(--chip-bg)', offset: 0.4 }, { backgroundColor: 'transparent' }],
      { duration: 900, easing: 'ease' });
  });
}

// ---------- Collapse / expand a category, in place ----------
function setCollapsed(sec, collapsed) {
  const card = sec.querySelector('.cat-card');
  const from = card.getBoundingClientRect().height;
  card.getAnimations().forEach((a) => a.cancel());
  sec.classList.toggle('collapsed', collapsed);
  sec.querySelector('.cat-toggle').setAttribute('aria-expanded', String(!collapsed));
  const to = card.getBoundingClientRect().height;
  if (lessMotion() || Math.abs(from - to) < 1) return;
  const vis = [{ visibility: 'visible' }, { visibility: collapsed ? 'hidden' : 'visible' }];
  animateHeight(card, from, to, collapsed ? 150 : 200, vis);
}

// ---------- Sheets: leave the way they came ----------
// The dialog really closes at once (so the list and the back button work immediately). What slides out is the
// same element shown again as a popover, which sits in the top layer but doesn't block taps.
document.querySelectorAll('dialog').forEach((d) => {
  const isPage = d.classList.contains('page');
  d.popover = 'manual';
  let exit = null;
  let done = () => {};
  d.stopExit = () => { if (exit) { const a = exit; done(); a.cancel(); } }; // synchronous: showModal() needs the popover gone
  d.close = () => {
    if (!d.open) return;
    const from = getComputedStyle(d).transform; // mid-drag or mid-entrance: continue from right there
    HTMLDialogElement.prototype.close.call(d);
    d.style.transition = '';
    d.style.transform = '';
    d.classList.add('exiting');
    d.inert = true;
    d.showPopover();
    const start = from === 'none' ? 'translateY(0)' : from;
    const still = lessMotion();
    const frames = still ? [{ opacity: 1 }, { opacity: 0 }]
      : isPage ? [{ opacity: 1, transform: start }, { opacity: 0, transform: 'translateX(-24px)' }]
        : [{ transform: start }, { transform: 'translateY(100%)' }];
    exit = d.animate(frames, { duration: isPage || still ? 140 : 200, easing: isPage ? EASE_OUT : EASE_DRAWER, fill: 'forwards' });
    done = () => {
      exit = null;
      d.classList.remove('exiting');
      d.inert = false;
      if (d.matches(':popover-open')) d.hidePopover();
    };
    const mine = exit;
    exit.onfinish = () => { done(); mine.cancel(); };
  };
  // Esc / the system's own close request: same way out.
  d.addEventListener('cancel', (e) => { if (e.target === d) { e.preventDefault(); d.close(); } });
});

// ---------- Long press: a fill shows that holding works ----------
let chargeTimer = null;
let charging = null;
function startCharge(target) {
  const el = target.closest('[data-tag], [data-clear]');
  if (!el) return;
  chargeTimer = setTimeout(() => { charging = el; el.classList.add('charging'); }, 120); // a normal tap never flashes
}
function stopCharge() {
  clearTimeout(chargeTimer);
  if (charging) { charging.classList.remove('charging'); charging = null; }
}

// ---------- Tabs: swipe, and the same slide on tap ----------
// Three gates against switching by accident:
//  1. Start:  not from the screen edge (system back), the shortcuts row, with a second finger, while typing,
//             or right after a scroll.
//  2. Lock:   the finger must move clearly sideways before anything on screen moves. Otherwise the touch is
//             a scroll or a tap, for good, until the finger lifts.
//  3. Commit: past a good part of the screen, or a real flick. Turning back before letting go cancels.
const SWIPE = {
  slop: 14,       // px sideways before the page starts to move
  ratio: 1.8,     // how much more sideways than up/down it must be
  distance: 0.35, // part of the screen that switches
  flick: 0.45,    // or this speed, px/ms...
  flickMin: 56,   // ...over at least this many px
};
const EDGE = 24;           // px from each side left to the phone's own back gesture
const AFTER_SCROLL = 120;  // ms

const thumb = document.querySelector('.seg-thumb');
const scrollAt = { all: 0, shop: 0 }; // each tab keeps its place, so a swipe there and back loses nothing
const other = (mode) => (mode === 'shop' ? 'all' : 'shop');
const sideOf = (mode) => (mode === 'shop' ? -1 : 1); // RTL: "לקנייה" is on the left, like its tab
const pageW = () => listEl.getBoundingClientRect().width;
let ghost = null;   // the other tab's page, next to the live list while something moves
let settling = [];

function makeGhost(mode, scrollTop) {
  if (ghost) ghost.remove();
  const box = listEl.parentElement.getBoundingClientRect();
  const w = pageW();
  ghost = document.createElement('div');
  ghost.className = 'ghost-page';
  ghost.inert = true;
  ghost.style.width = `${w}px`;
  ghost.style.left = `${box.left + (box.width - w) / 2}px`;
  ghost.innerHTML = `<div style="height:${topbar.getBoundingClientRect().height}px"></div>
    <div class="list${mode === 'shop' ? ' shop' : ''}">${listHtml(mode === 'shop')}</div>`;
  ghost.dataset.mode = mode;
  document.body.append(ghost);
  ghost.scrollTop = scrollTop;
}

const ghostOffset = () => sideOf(ghost.dataset.mode) * pageW(); // the ghost is always the tab that isn't live
const currentX = () => new DOMMatrixReadOnly(getComputedStyle(listEl).transform).m41;

function place(x) {
  listEl.style.transform = x ? `translateX(${x}px)` : '';
  if (ghost) ghost.style.transform = `translateX(${x + ghostOffset()}px)`;
}

function stopSettling() {
  const x = currentX();
  settling.forEach((a) => { a.onfinish = null; a.cancel(); });
  settling = [];
  return x;
}

function clearPager() {
  stopSettling();
  listEl.style.transform = '';
  if (ghost) { ghost.remove(); ghost = null; }
}

// Critically damped spring that starts at the finger's speed: no bounce, and a flick lands faster than a slow drag.
function settle(x, velocity) {
  const off = ghost ? ghostOffset() : 0;
  const w = 20; // stiffness, 1/s
  const v = velocity * 1000;
  const frames = [];
  let t = 0;
  for (; t < 0.6; t += 1 / 60) {
    const p = (x + (v + w * x) * t) * Math.exp(-w * t);
    frames.push(x > 0 ? Math.max(0, p) : Math.min(0, p));
    if (t > 0.05 && Math.abs(p) < 0.5) break;
  }
  frames.push(0);
  const opts = { duration: t * 1000, easing: 'linear' };
  place(0);
  settling = [listEl.animate(frames.map((p) => ({ transform: `translateX(${p}px)` })), opts)];
  if (ghost) settling.push(ghost.animate(frames.map((p) => ({ transform: `translateX(${p + off}px)` })), opts));
  settling[0].onfinish = clearPager;
}

// Swaps right away: the new tab is live (and tappable) while it is still sliding in.
function goToMode(mode, velocity = 0) {
  if (prefs.mode === mode) return;
  const from = prefs.mode;
  const x = stopSettling();
  leaving.clear();
  scrollAt[from] = window.scrollY;
  const w = pageW();
  makeGhost(from, scrollAt[from]);
  prefs.mode = mode;
  savePrefs();
  thumb.style.transform = '';
  thumb.style.transition = '';
  render();
  window.scrollTo({ top: scrollAt[mode], behavior: 'instant' });
  lastScroll = -Infinity;
  if (lessMotion()) { clearPager(); return; }
  settle(x + sideOf(mode) * w, velocity);
}

let drag = null;
let lastScroll = -Infinity;
window.addEventListener('scroll', () => { lastScroll = performance.now(); }, { passive: true });

listEl.addEventListener('pointerdown', (e) => {
  if (!e.isPrimary) { endDrag(e, true); return; } // a second finger: this is a pinch, not a swipe
  drag = null;
  if (e.button > 0 || !data.items.length) return;
  if (e.clientX < EDGE || e.clientX > window.innerWidth - EDGE) return;
  if (e.target.closest('.quick')) return;
  // Mid-typing only: on Android the field often keeps focus after the keyboard is dismissed.
  if (document.activeElement === addInput && (addInput.value || pickingFor)) return;
  if (performance.now() - lastScroll < AFTER_SCROLL) return;
  drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, locked: false, points: [] };
});

listEl.addEventListener('pointermove', (e) => {
  if (!drag || e.pointerId !== drag.id) return;
  const dx = e.clientX - drag.x0;
  const dy = e.clientY - drag.y0;
  if (!drag.locked) {
    const s = SWIPE;
    if (suppressClick) { drag = null; return; } // a long press already fired
    if (Math.abs(dy) > 10 && Math.abs(dy) * s.ratio > Math.abs(dx)) { drag = null; return; }
    if (Math.abs(dx) < s.slop || Math.abs(dx) < Math.abs(dy) * s.ratio) return;
    drag.locked = true;
    if (document.activeElement === addInput) addInput.blur();
    cancelPress();
    drag.base = stopSettling();
    drag.from = e.clientX; // start from here, so the page doesn't jump by the slop distance
    makeGhost(other(prefs.mode), scrollAt[other(prefs.mode)]);
    thumb.style.transition = 'none';
    try { listEl.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
  }
  drag.points.push({ x: e.clientX, t: performance.now() });
  if (drag.points.length > 12) drag.points.shift();
  const toward = -sideOf(other(prefs.mode)); // the finger direction that reveals the other tab
  let x = drag.base + e.clientX - drag.from;
  if (x * toward < 0) x = Math.sign(x) * 28 * (1 - Math.exp(-Math.abs(x) / 90)); // nothing there: resist
  drag.x = x;
  place(x);
  const progress = Math.min(1, Math.max(0, (x * toward) / pageW()));
  thumb.style.transform = `translateX(${-100 * (prefs.mode === 'shop' ? 1 - progress : progress)}%)`;
});

function endDrag(e, cancelled) {
  if (!drag || (!cancelled && e.pointerId !== drag.id)) return;
  const d = drag;
  drag = null;
  if (!d.locked) return;
  suppressClick = true; // the lift that ends a swipe is not a tap
  setTimeout(() => { suppressClick = false; }, 0);
  const s = SWIPE;
  const now = performance.now();
  const recent = d.points.filter((p) => now - p.t < 80); // a pause before lifting means no flick
  const first = recent[0];
  const last = recent[recent.length - 1];
  const velocity = recent.length > 1 && last.t > first.t ? (last.x - first.x) / (last.t - first.t) : 0;
  const toward = -sideOf(other(prefs.mode));
  const moved = (d.base + d.points[d.points.length - 1].x - d.x0) * toward; // the finger's whole travel
  const speed = velocity * toward;
  const go = !cancelled && speed > -0.1
    && (moved > pageW() * s.distance || (moved > s.flickMin && speed > s.flick));
  if (go) { goToMode(other(prefs.mode), velocity); return; }
  thumb.style.transition = '';
  thumb.style.transform = '';
  if (lessMotion()) clearPager(); else settle(currentX(), cancelled ? 0 : velocity);
}
listEl.addEventListener('pointerup', (e) => endDrag(e, false));
listEl.addEventListener('pointercancel', (e) => endDrag(e, true));
// Width only: the keyboard and the browser's address bar change the height, and that mustn't cut a swipe.
let lastWidth = window.innerWidth;
window.addEventListener('resize', () => {
  if (window.innerWidth === lastWidth) return;
  lastWidth = window.innerWidth;
  drag = null;
  thumb.style.transition = '';
  thumb.style.transform = '';
  clearPager();
});

// First paint is done: from here on, state changes may animate.
requestAnimationFrame(() => requestAnimationFrame(() => document.documentElement.classList.remove('no-motion')));
