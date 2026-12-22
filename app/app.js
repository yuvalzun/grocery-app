// Main screen: categories, check / uncheck, "to buy" view, theme, undo / redo.

const DATA_KEY = 'grocery.data.v1';
const PREFS_KEY = 'grocery.prefs.v1';
const HISTORY_LIMIT = 100;

// ---------- State ----------
const ONCE = 'once'; // id of the "רק הפעם" category; defined first, loadData() uses it
let data = loadData();
let prefs = loadPrefs();
const past = [];
const future = [];

function loadData() {
  const raw = localStorage.getItem(DATA_KEY);
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      // Light check only: strict validation is for imported files, so an older saved list is never rejected.
      if (parsed && Array.isArray(parsed.categories) && Array.isArray(parsed.items) && Array.isArray(parsed.groups)) return withOnce(parsed);
    } catch (e) { console.error('Failed to read saved data', e); }
    // Unreadable: never overwrite it. Keep a copy aside so it can still be recovered by hand.
    try { localStorage.setItem(`${DATA_KEY}.broken.${Date.now()}`, raw); } catch { /* storage full */ }
  }
  const seed = withOnce(buildSeed());
  localStorage.setItem(DATA_KEY, JSON.stringify(seed));
  return seed;
}

// "רק הפעם": items bought once and not kept in the catalog. Ticking one deletes it.
// A real category (first in every list), so backups, editing and moving it out work as usual.
const isOnce = (item) => item && item.categoryId === ONCE;
function withOnce(d) {
  if (!d.categories.some((c) => c.id === ONCE)) d.categories.push({ id: ONCE, name: 'רק הפעם', order: -1 });
  return d;
}

function loadPrefs() {
  const defaults = { theme: 'system', mode: 'all', collapsed: [], collapsedShop: [], showQuick: true, showHints: true, lastBackup: null, firstSeen: Date.now() };
  let p;
  try { p = { ...defaults, ...JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') }; }
  catch { p = defaults; }
  localStorage.setItem(PREFS_KEY, JSON.stringify(p)); // keeps firstSeen from the very first open
  return p;
}

function saveData() {
  try {
    localStorage.setItem(DATA_KEY, JSON.stringify(data));
  } catch (e) {
    console.error('Failed to save', e);
    // Defer: the toast may not be set up yet on the very first save.
    setTimeout(() => showToast('השמירה נכשלה. כדאי לייצא גיבוי עכשיו', { canUndo: false }), 0);
  }
}
const savePrefs = () => localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));

// Ask the browser not to clear our data when the device is low on space.
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

// ---------- Changes (every data change goes through here, so it can be undone) ----------
function change(mutator) {
  hideToast(); // a toast's "ביטול" belongs to the action it announced; a newer change retires it
  past.push(JSON.stringify(data));
  if (past.length > HISTORY_LIMIT) past.shift();
  future.length = 0;
  mutator(data);
  saveData();
  update();
}

function undo() {
  if (!past.length) return;
  hideToast();
  future.push(JSON.stringify(data));
  data = JSON.parse(past.pop());
  saveData();
  update();
}

function redo() {
  if (!future.length) return;
  hideToast();
  past.push(JSON.stringify(data));
  data = JSON.parse(future.pop());
  saveData();
  update();
}

function toggleItem(id) {
  const once = data.items.find((it) => it.id === id);
  if (isOnce(once)) {
    change((d) => { d.items = d.items.filter((it) => it.id !== id); });
    showToast(`${once.name} נקנה והוסר`);
    return;
  }
  change((d) => {
    const item = d.items.find((it) => it.id === id);
    if (!item) return;
    item.needed = !item.needed;
    delete item.byTag; // a manual tick wins over "added by a recipe"
    if (!item.needed) item.tags = []; // bought: the recipe reason is no longer relevant
  });
}

// Everything in a category is marked as bought. One step, so one undo brings it all back.
function clearCategory(catId) {
  const count = data.items.filter((it) => it.categoryId === catId && it.needed).length;
  if (!count) return;
  change((d) => {
    if (catId === ONCE) { d.items = d.items.filter((it) => it.categoryId !== ONCE); return; }
    d.items.forEach((it) => {
      if (it.categoryId !== catId || !it.needed) return;
      it.needed = false;
      it.tags = [];
      delete it.byTag;
    });
  });
  showToast(`נוקו ${count} פריטים מ${catName(catId)}`);
}

// The opposite of clearing: everything in the category goes on the list. Used when nothing in it is needed yet.
function selectCategory(catId) {
  const count = data.items.filter((it) => it.categoryId === catId && !it.needed).length;
  if (!count) return;
  expandCategory(catId); // before the change: the list renders inside it
  change((d) => {
    d.items.forEach((it) => {
      if (it.categoryId !== catId || it.needed) return;
      it.needed = true;
      delete it.byTag;
    });
  });
  showToast(`סומנו ${count} פריטים מ${catName(catId)}`);
}

// "I need milk, just not for the pancakes": the tag goes, the item stays on the list.
function removeTag(itemId, groupId) {
  const item = data.items.find((it) => it.id === itemId);
  const group = data.groups.find((g) => g.id === groupId);
  if (!item || !group || !item.tags.includes(groupId)) return;
  change((d) => {
    const it = d.items.find((x) => x.id === itemId);
    it.tags = it.tags.filter((t) => t !== groupId);
    delete it.byTag; // kept on purpose, so it's a manual item now
  });
  showToast(`התגית "${group.name}" הוסרה מ${item.name}`);
}

// ---------- Rendering ----------
const listEl = document.getElementById('list');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const CHECK_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const BASKET_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h16l-1.5 10a2 2 0 0 1-2 1.7h-9a2 2 0 0 1-2-1.7zM8 9l3-5M16 9l-3-5"/></svg>';
const RECIPE_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM5 17a3 3 0 0 1 3-3h11M9 8h6"/></svg>';
const CHEVRON_SVG ='<svg class="cat-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';

function itemHtml(item) {
  const groups = item.tags
    .map((gid) => data.groups.find((g) => g.id === gid))
    .filter(Boolean);
  const tags = groups
    .map((g) => {
      // The recipe's own quantity rides on the tag ("פשטידה · 500"); the item's note stays as it is.
      const ing = g.ingredients.find((i) => i.itemId === item.id);
      const label = ing && ing.note ? `${g.name} · ${ing.note}` : g.name;
      return `<span class="tag${g.kind === 'basics' ? ' quiet' : ''}" data-tag="${g.id}" data-tag-item="${item.id}">${esc(label)}</span>`;
    })
    .join('');
  const label = item.needed ? `סמן שנקנה: ${item.name}` : `הוסף לקנייה: ${item.name}`;
  return `
    <li class="item${item.needed ? '' : ' done'}" data-id="${item.id}">
      <button class="check" data-toggle="${item.id}" role="checkbox" aria-checked="${!item.needed}" aria-label="${esc(label)}">
        <span class="box">${CHECK_SVG}</span>
      </button>
      <button class="item-body" data-edit="${item.id}" aria-label="${esc(`עריכה: ${item.name}`)}">
        <span class="item-name">${esc(item.name)}</span>
        ${item.note ? `<span class="item-note">${esc(item.note)}</span>` : ''}
        ${tags}
      </button>
    </li>`;
}

// The page for one tab, as HTML. Also used for the neighbor tab while swiping.
function listHtml(shop) {
  const cats = [...data.categories].sort((a, b) => a.order - b.order);
  let html = '';

  for (const cat of cats) {
    const items = data.items.filter((it) => it.categoryId === cat.id);
    const needed = items.filter((it) => it.needed);
    const owned = shop ? [] : items.filter((it) => !it.needed);
    if (!needed.length && !owned.length) continue;

    // Each tab folds on its own, so tidying the full list never hides anything in the store.
    const collapsed = foldedIn(shop).includes(cat.id);
    html += `
      <section class="category${collapsed ? ' collapsed' : ''}" data-cat="${cat.id}">
        <div class="cat-header">
          <button class="cat-toggle" data-collapse="${cat.id}" aria-expanded="${!collapsed}">
            <span class="cat-name" data-clear="${cat.id}">${esc(cat.name)}</span>
            ${needed.length ? `<span class="cat-count" aria-label="${needed.length} לקנייה">${needed.length}</span>` : ''}
            ${CHEVRON_SVG}
          </button>
        </div>
        <div class="cat-card">
          ${needed.length ? `<ul class="items">${needed.map(itemHtml).join('')}</ul>` : ''}
          ${owned.length ? `<ul class="items owned">${owned.map(itemHtml).join('')}</ul>` : ''}
        </div>
      </section>`;
  }

  if (!data.items.length) {
    // First run on a new device: the catalog is empty until a backup is loaded (no personal list in the code).
    html = `<div class="welcome">
        <h2>ברוכים הבאים</h2>
        <p>יש לך קובץ גיבוי של הרשימה? טוענים אותו פעם אחת, ומשם הכול נשמר בטלפון.</p>
        <button class="btn primary" data-import="1">טעינת רשימה מקובץ</button>
        <p class="welcome-alt">או מתחילים ריק: מקלידים פריט בשורה למטה.</p>
      </div>`;
  } else if (!html) {
    html = shop
      ? '<p class="empty">אין כרגע מה לקנות.<br>סמן פריטים בתצוגת "כל הפריטים".</p>'
      : '<p class="empty">הרשימה ריקה.</p>';
  }

  // Quick add: pinned basics and recipes, only while planning. The rest are found from the add bar.
  const pinned = sortedGroups().filter((g) => isPinned(g) && g.ingredients.length);
  if (!shop && prefs.showQuick && pinned.length) {
    const groups = pinned;
    html = `
      <div class="quick" role="group" aria-label="הוספה מהירה">
        ${groups.map((g) => `
          <button class="quick-chip${g.kind === 'basics' ? ' basics' : ''}" data-group="${g.id}">
            ${g.kind === 'basics' ? BASKET_SVG : RECIPE_SVG}<span>${esc(g.name)}</span>
          </button>`).join('')}
      </div>` + html;
  }

  // Gentle reminder: a week without a backup.
  if (!shop && data.items.length && daysSinceBackup() >= 7) {
    html = `<div class="reminder">
        <span>${prefs.lastBackup ? `הגיבוי האחרון היה לפני ${daysSinceBackup()} ימים` : 'עוד לא גיבית את הרשימה'}</span>
        <button class="link-btn" data-backup="1">גיבוי עכשיו</button>
      </div>` + html;
  }
  return html;
}

function render() {
  const shop = prefs.mode === 'shop';
  listEl.innerHTML = listHtml(shop);

  // Top bar state
  const total = data.items.filter((it) => it.needed).length;
  document.getElementById('shop-count').textContent = total || '';
  document.body.dataset.mode = shop ? 'shop' : 'all';
  listEl.classList.toggle('shop', shop);
  document.getElementById('mode-all').setAttribute('aria-selected', String(!shop));
  document.getElementById('mode-shop').setAttribute('aria-selected', String(shop));
  document.getElementById('undo').disabled = !past.length;
  document.getElementById('redo').disabled = !future.length;
}

// Which categories are folded, per tab.
const foldedIn = (shop) => (shop ? prefs.collapsedShop : prefs.collapsed);
function setFolded(shop, ids) {
  prefs[shop ? 'collapsedShop' : 'collapsed'] = ids;
  savePrefs();
}
const hasNeeded = (catId) => data.items.some((it) => it.categoryId === catId && it.needed);

function update() {
  // A category that leaves "לקנייה" forgets its fold, so it comes back open next time.
  const kept = prefs.collapsedShop.filter(hasNeeded);
  if (kept.length !== prefs.collapsedShop.length) setFolded(true, kept);
  animateChange(render); // motion.js
}

// ---------- Theme ----------
// The top-bar button always flips what you see (dark ⇄ light). "Follow the device" lives in Settings.
const isDark = () => prefs.theme === 'dark' ||
  (prefs.theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);

function applyTheme() {
  const root = document.documentElement;
  // Colors flip together: without this, only the few elements with a color transition would fade.
  const hold = !root.classList.contains('no-motion');
  if (hold) root.classList.add('no-motion');
  if (prefs.theme === 'system') delete root.dataset.theme;
  else root.dataset.theme = prefs.theme;
  const dark = isDark();
  document.querySelector('meta[name="theme-color"]').content = dark ? '#111628' : '#F9F9F9';
  const btn = document.getElementById('theme');
  btn.title = dark ? 'מעבר למצב בהיר' : 'מעבר למצב כהה';
  btn.setAttribute('aria-label', btn.title);
  if (hold) { void root.offsetHeight; requestAnimationFrame(() => root.classList.remove('no-motion')); }
}

function applyHints() {
  document.body.classList.toggle('no-hints', !prefs.showHints);
}

window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);

// ---------- Layout: keep category headers sticking right under the top bar ----------
const topbar = document.querySelector('.topbar');
new ResizeObserver(() => {
  // Fractional height: on phones offsetHeight rounds down and leaves a sliver above the headers.
  document.documentElement.style.setProperty('--topbar-h', `${topbar.getBoundingClientRect().height}px`);
}).observe(topbar);

// ---------- Events ----------
// Long press on a category header, with nothing extra on screen:
// on the name → clear the category (undo in the toast); anywhere else → the opposite for all categories.
const LONG_PRESS_MS = 500;
let press = null;
let suppressClick = false;

function longPress(target) {
  suppressClick = true;
  navigator.vibrate?.(15); // Chrome only; Firefox for Android dropped vibration
  window.getSelection()?.removeAllRanges();
  const tag = target.closest('[data-tag]');
  if (tag) { removeTag(tag.dataset.tagItem, tag.dataset.tag); return; }
  const name = target.closest('[data-clear]');
  if (name) {
    const catId = name.dataset.clear;
    if (data.items.some((it) => it.categoryId === catId && it.needed)) clearCategory(catId);
    else if (prefs.mode !== 'shop') selectCategory(catId);
    return;
  }
  const shop = prefs.mode === 'shop';
  const id = target.closest('[data-collapse]').dataset.collapse;
  const all = data.categories.map((c) => c.id);
  setFolded(shop, foldedIn(shop).includes(id) ? [] : shop ? all.filter(hasNeeded) : all);
  listEl.querySelectorAll('.category:not(.leaving)').forEach((sec) => setCollapsed(sec, foldedIn(shop).includes(sec.dataset.cat)));
}

function cancelPress() {
  stopCharge();
  if (press) { clearTimeout(press.timer); press = null; }
}

listEl.addEventListener('pointerdown', (e) => {
  suppressClick = false;
  cancelPress();
  const pressable = e.target.closest('.cat-toggle, [data-tag]');
  if (!pressable || e.button > 0) return;
  const target = e.target;
  startCharge(target);
  press = { x: e.clientX, y: e.clientY, timer: setTimeout(() => { press = null; stopCharge(); longPress(target); }, LONG_PRESS_MS) };
});
listEl.addEventListener('pointermove', (e) => {
  if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10) cancelPress();
});
['pointerup', 'pointercancel', 'pointerleave'].forEach((t) => listEl.addEventListener(t, cancelPress));
// The click that ends a long press comes right after pointerup; if the element was re-rendered it never
// arrives, so don't let the flag swallow a later, unrelated click.
window.addEventListener('pointerup', () => { if (suppressClick) setTimeout(() => { suppressClick = false; }, 0); }, true);
window.addEventListener('keydown', () => { suppressClick = false; }, true);
listEl.addEventListener('contextmenu', (e) => { if (e.target.closest('.cat-toggle, [data-tag]')) e.preventDefault(); });
// Firefox selects text on a long press even with user-select: none on the button, so stop it at the source.
listEl.addEventListener('selectstart', (e) => e.preventDefault());

listEl.addEventListener('click', (e) => {
  if (suppressClick) { suppressClick = false; return; }
  const toggle = e.target.closest('[data-toggle]');
  if (toggle) { toggleItem(toggle.dataset.toggle); return; }

  const edit = e.target.closest('[data-edit]');
  if (edit) { openEdit(edit.dataset.edit); return; }

  const group = e.target.closest('[data-group]');
  if (group) { openGroup(group.dataset.group); return; }

  if (e.target.closest('[data-backup]')) { exportBackup(); return; }
  if (e.target.closest('[data-import]')) { document.getElementById('import-file').click(); return; }

  const header = e.target.closest('[data-collapse]');
  if (header) {
    const shop = prefs.mode === 'shop';
    const id = header.dataset.collapse;
    const folded = foldedIn(shop);
    setFolded(shop, folded.includes(id) ? folded.filter((c) => c !== id) : [...folded, id]);
    setCollapsed(header.closest('.category'), foldedIn(shop).includes(id));
  }
});

document.querySelectorAll('[data-mode]').forEach((btn) => {
  btn.addEventListener('click', () => {
    goToMode(btn.dataset.mode);
  });
});

document.getElementById('undo').addEventListener('click', undo);
document.getElementById('redo').addEventListener('click', redo);
document.getElementById('theme').addEventListener('click', () => {
  prefs.theme = isDark() ? 'light' : 'dark';
  savePrefs();
  applyTheme();
});

document.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey)) return;
  // Inside a text field, Ctrl+Z belongs to the text, not to the list.
  if (e.target.closest('input, textarea') || document.querySelector('dialog[open]')) return;
  // e.code, not e.key: works the same with a Hebrew keyboard layout.
  if (e.code === 'KeyZ' && !e.shiftKey) { e.preventDefault(); undo(); }
  else if (e.code === 'KeyY' || (e.code === 'KeyZ' && e.shiftKey)) { e.preventDefault(); redo(); }
});

// ---------- Helpers ----------
// Compare names loosely: ignore geresh / quotes and extra spaces ("קוטג'" = "קוטג׳" = "קוטג").
const norm = (s) => String(s).trim().replace(/[׳״'"`]/g, '').replace(/\s+/g, ' ').toLowerCase();
const findByName = (name, exceptId) =>
  data.items.find((it) => it.id !== exceptId && norm(it.name) === norm(name));
const catName = (id) => (data.categories.find((c) => c.id === id) || {}).name || '';
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : `id-${Date.now()}-${Math.random().toString(36).slice(2)}`);
const sortedCats = () => [...data.categories].sort((a, b) => a.order - b.order);

function expandCategory(catId) {
  [false, true].forEach((shop) => {
    if (foldedIn(shop).includes(catId)) setFolded(shop, foldedIn(shop).filter((c) => c !== catId));
  });
}

// ---------- Add bar ----------
const addForm = document.getElementById('add-form');
const addInput = document.getElementById('add-input');
const suggestEl = document.getElementById('suggest');
let pickingFor = null;   // name of a new item waiting for its category

function matches(query) {
  const q = norm(query);
  if (!q) return [];
  return data.items
    .filter((it) => norm(it.name).includes(q))
    .sort((a, b) => (norm(b.name).startsWith(q) - norm(a.name).startsWith(q))
      || (a.needed - b.needed))
    .slice(0, 8);
}

function renderSuggest() {
  const q = addInput.value.trim();
  const open = document.activeElement === addInput && (q || pickingFor);
  if (!open) { suggestEl.hidden = true; return; }

  let html = '';
  if (pickingFor) {
    html = `<p class="suggest-title">לאיזו קטגוריה להוסיף את "${esc(pickingFor)}"?</p>
      <button type="button" class="suggest-row once-row" data-create-in="${ONCE}">
        <span class="suggest-name">${esc(catName(ONCE))}</span>
        <span class="suggest-meta">נמחק אחרי שקונים</span>
      </button>
      <div class="chips">${sortedCats().filter((c) => c.id !== ONCE).map((c) =>
        `<button type="button" class="chip" data-create-in="${c.id}">${esc(c.name)}</button>`).join('')}</div>`;
  } else {
    const list = matches(q);
    // Recipes are found here too, so the shortcut row doesn't have to hold all of them.
    const nq = norm(q);
    html = data.groups
      .filter((g) => norm(g.name).includes(nq))
      .slice(0, 3)
      .map((g) => `
        <button type="button" class="suggest-row recipe" data-open-group="${g.id}">
          <span class="suggest-name">${g.kind === 'basics' ? BASKET_SVG : RECIPE_SVG}${esc(g.name)}</span>
          <span class="suggest-meta">${g.kind === 'basics' ? 'קבוע' : 'מתכון'}</span>
        </button>`).join('');
    html += list.map((it) => `
      <button type="button" class="suggest-row" data-pick="${it.id}" ${it.needed ? 'aria-disabled="true"' : ''}>
        <span class="suggest-name">${esc(it.name)}</span>
        <span class="suggest-meta">${it.needed ? 'כבר ברשימה'
          : esc(catName(it.categoryId))}</span>
      </button>`).join('');
    const exact = findByName(q);
    if (!exact) {
      html += `<button type="button" class="suggest-row add-new" data-new="1">
        <span class="suggest-name">+ הוספת "${esc(q)}"</span>
        <span class="suggest-meta">פריט חדש</span>
      </button>`;
    }
  }
  suggestEl.innerHTML = html;
  suggestEl.hidden = false;
}

function pickExisting(id) {
  const item = data.items.find((it) => it.id === id);
  if (!item || item.needed) return;
  expandCategory(item.categoryId);
  flash.add(id);
  change(() => { item.needed = true; });
  resetInput();
}

function createItem(name, catId) {
  expandCategory(catId);
  const id = newId();
  flash.add(id);
  change((d) => {
    d.items.push({ id, name: name.trim(), categoryId: catId, note: '', needed: true, tags: [] });
  });
  resetInput();
}

function startNew() {
  const q = addInput.value.trim();
  if (!q) return;
  pickingFor = q;
  renderSuggest();
}

function resetInput() {
  addInput.value = '';
  pickingFor = null;
  renderSuggest();
}

addInput.addEventListener('input', () => { pickingFor = null; renderSuggest(); });
addInput.addEventListener('focus', renderSuggest);
addInput.addEventListener('blur', () => setTimeout(renderSuggest, 0));
addInput.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (addInput.value || pickingFor) resetInput();
    else addInput.blur();
  }
});

addForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const q = addInput.value.trim();
  if (!q) { addInput.focus(); return; } // the + button with nothing typed: open the keyboard
  const exact = findByName(q);
  if (exact) pickExisting(exact.id);
  else startNew();
});

// The + button doesn't take focus from the field, so the keyboard stays up between items.
document.getElementById('add-btn').addEventListener('pointerdown', (e) => e.preventDefault());

// Keep the keyboard open while tapping suggestions.
suggestEl.addEventListener('pointerdown', (e) => e.preventDefault());
suggestEl.addEventListener('click', (e) => {
  const pick = e.target.closest('[data-pick]');
  if (pick) { pickExisting(pick.dataset.pick); return; }
  const grp = e.target.closest('[data-open-group]');
  if (grp) { resetInput(); addInput.blur(); openGroup(grp.dataset.openGroup); return; }
  if (e.target.closest('[data-new]')) { startNew(); return; }
  const chip = e.target.closest('[data-create-in]');
  if (chip && pickingFor) createItem(pickingFor, chip.dataset.createIn);
});

// ---------- Edit sheet ----------
const sheet = document.getElementById('edit-sheet');
const editForm = document.getElementById('edit-form');
const editName = document.getElementById('edit-name');
const editNote = document.getElementById('edit-note');
const editCats = document.getElementById('edit-cats');
const editError = document.getElementById('edit-error');
const editTagsField = document.getElementById('edit-tags-field');
const editTagsEl = document.getElementById('edit-tags');
let editingId = null;
let editCat = null;
let editTags = [];

const X_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7l10 10M17 7L7 17"/></svg>';

function renderEditTags() {
  const groups = editTags.map((gid) => data.groups.find((g) => g.id === gid)).filter(Boolean);
  editTagsField.hidden = !groups.length;
  editTagsEl.innerHTML = groups.map((g) => `
    <button type="button" class="chip removable" data-remove-tag="${g.id}" aria-label="${esc(`הסרת התגית ${g.name}`)}">
      <span>${esc(g.name)}</span>${X_SVG}
    </button>`).join('');
}

editTagsEl.addEventListener('click', (e) => {
  const chip = e.target.closest('[data-remove-tag]');
  if (!chip) return;
  editTags = editTags.filter((t) => t !== chip.dataset.removeTag);
  renderEditTags();
});

function renderEditCats() {
  editCats.innerHTML = sortedCats().map((c) => `
    <button type="button" class="chip" role="radio" aria-checked="${c.id === editCat}" data-cat="${c.id}">${esc(c.name)}</button>`).join('');
}

function openEdit(id) {
  const item = data.items.find((it) => it.id === id);
  if (!item) return;
  editingId = id;
  editCat = item.categoryId;
  editName.value = item.name;
  editNote.value = item.note || '';
  editError.hidden = true;
  editTags = [...item.tags];
  renderEditCats();
  renderEditTags();
  openDialog(sheet);
}

editCats.addEventListener('click', (e) => {
  const chip = e.target.closest('[data-cat]');
  if (!chip) return;
  editCat = chip.dataset.cat;
  editCats.querySelectorAll('[data-cat]').forEach((c) => c.setAttribute('aria-checked', String(c === chip)));
});

editForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const name = editName.value.trim();
  if (!name) return;
  const clash = findByName(name, editingId);
  if (clash) {
    editError.textContent = `"${clash.name}" כבר קיים ב${catName(clash.categoryId)}`;
    editError.hidden = false;
    return;
  }
  const item = data.items.find((it) => it.id === editingId);
  const note = editNote.value.trim();
  const tagsChanged = editTags.length !== item.tags.length;
  if (item.name !== name || (item.note || '') !== note || item.categoryId !== editCat || tagsChanged) {
    if (item.categoryId !== editCat) expandCategory(editCat);
    change((d) => {
      const it = d.items.find((x) => x.id === editingId);
      it.name = name;
      it.note = note;
      it.categoryId = editCat;
      if (editCat === ONCE) it.needed = true;
      if (tagsChanged) {
        it.tags = editTags.filter((t) => it.tags.includes(t));
        delete it.byTag; // removing a tag here means "keep it, just not for that recipe"
      }
    });
  }
  sheet.close();
});

document.getElementById('edit-delete').addEventListener('click', () => {
  const item = data.items.find((it) => it.id === editingId);
  if (!item) return;
  sheet.close();
  change((d) => {
    d.items = d.items.filter((it) => it.id !== item.id);
    // Recipes keep the ingredient as plain text, so nothing silently disappears from them.
    d.groups.forEach((g) => {
      g.ingredients = g.ingredients.map((ing) =>
        ing.itemId === item.id ? { text: [item.name, ing.note].filter(Boolean).join(' ') } : ing);
    });
  });
  showToast(`נמחק: ${item.name}`);
});

// Tap on the dimmed backdrop closes without saving.
sheet.addEventListener('click', (e) => { if (e.target === sheet) sheet.close(); });

// ---------- Basics / recipe sheet ----------
const groupSheet = document.getElementById('group-sheet');
const groupList = document.getElementById('group-list');
const groupAddBtn = document.getElementById('group-add');
let openGroupId = null;
let picks = new Set();   // what will be on the list because of this group
let tagged = new Set();  // what is on the list because of this group right now

const linkable = (g) => g.ingredients
  .filter((i) => i.itemId && data.items.some((it) => it.id === i.itemId))
  .map((i) => i.itemId);

function openGroup(id) {
  const g = data.groups.find((x) => x.id === id);
  if (!g) return;
  openGroupId = id;
  const inGroup = new Set(linkable(g));
  tagged = new Set(data.items.filter((it) => it.tags.includes(id) && inGroup.has(it.id)).map((it) => it.id));
  // First time: everything starts selected (quicker to untick what's at home).
  // Already added: the sheet shows what's on the list, and unticking takes it off.
  picks = tagged.size ? new Set(tagged) : new Set(linkable(g));
  document.getElementById('group-title').textContent = g.name;
  document.getElementById('group-hint').textContent = tagged.size
    ? `המסומנים נמצאים ברשימה בגלל ${g.name}. הורד סימון כדי להסיר.`
    : 'הורד את מה שכבר יש בבית';
  renderGroupList();
  openDialog(groupSheet);
}

function renderGroupList() {
  const g = data.groups.find((x) => x.id === openGroupId);
  groupList.innerHTML = g.ingredients.map((ing) => {
    if (!ing.itemId) {
      return `<li class="pick text">
        <span class="pick-dot" aria-hidden="true"></span>
        <span class="pick-name">${esc(ing.text)}</span>
        <span class="pick-meta">לתזכורת</span>
      </li>`;
    }
    const item = data.items.find((it) => it.id === ing.itemId);
    if (!item) return '';
    const on = picks.has(item.id);
    const status = tagged.has(item.id) ? '' : item.needed ? 'כבר ברשימה' : '';
    const meta = [ing.note, status].filter(Boolean).join(' · ');
    return `<li>
      <button type="button" class="pick${on ? '' : ' off'}" role="checkbox" aria-checked="${on}" data-pick-item="${item.id}">
        <span class="box">${CHECK_SVG}</span>
        <span class="pick-name">${esc(item.name)}</span>
        ${meta ? `<span class="pick-meta">${esc(meta)}</span>` : ''}
      </button>
    </li>`;
  }).join('');
  updateGroupActions();
}

// Ticks change in place, so the boxes can fade instead of being rebuilt.
function syncPicks() {
  groupList.querySelectorAll('[data-pick-item]').forEach((b) => {
    const on = picks.has(b.dataset.pickItem);
    b.classList.toggle('off', !on);
    b.setAttribute('aria-checked', String(on));
  });
  updateGroupActions();
}

function updateGroupActions() {
  const g = data.groups.find((x) => x.id === openGroupId);
  const adds = [...picks].filter((id) => !tagged.has(id)).length;
  const removes = [...tagged].filter((id) => !picks.has(id)).length;
  if (tagged.size) {
    groupAddBtn.textContent = 'עדכון';
    groupAddBtn.disabled = !adds && !removes;
  } else {
    groupAddBtn.textContent = picks.size ? `הוספה (${picks.size})` : 'הוספה';
    groupAddBtn.disabled = !picks.size;
  }
  const all = linkable(g);
  document.getElementById('group-all').textContent = picks.size === all.length ? 'ניקוי הכול' : 'בחירת הכול';
  document.getElementById('group-all').hidden = !all.length;
}

document.getElementById('group-all').addEventListener('click', () => {
  const all = linkable(data.groups.find((x) => x.id === openGroupId));
  picks = picks.size === all.length ? new Set() : new Set(all);
  syncPicks();
});

groupList.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-pick-item]');
  if (!btn) return;
  const id = btn.dataset.pickItem;
  if (picks.has(id)) picks.delete(id); else picks.add(id);
  syncPicks();
});

document.getElementById('group-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const gid = openGroupId;
  const adds = [...picks].filter((id) => !tagged.has(id));
  const removes = [...tagged].filter((id) => !picks.has(id));
  if (!adds.length && !removes.length) { groupSheet.close(); return; }
  adds.forEach((id) => {
    const it = data.items.find((x) => x.id === id);
    if (it) expandCategory(it.categoryId);
  });
  groupSheet.close();
  adds.forEach((id) => flash.add(id));
  change((d) => {
    d.items.forEach((it) => {
      if (adds.includes(it.id)) {
        // byTag: the item is on the list only because of a recipe / basics,
        // so taking the last tag off also takes the item off.
        if (!it.needed) { it.needed = true; it.byTag = true; }
        if (!it.tags.includes(gid)) it.tags.push(gid);
      } else if (removes.includes(it.id)) {
        it.tags = it.tags.filter((t) => t !== gid);
        if (!it.tags.length && it.byTag) { it.needed = false; delete it.byTag; }
      }
    });
  });
});

document.getElementById('group-cancel').addEventListener('click', () => groupSheet.close());
groupSheet.addEventListener('click', (e) => { if (e.target === groupSheet) groupSheet.close(); });

// ---------- Toast (delete, clear, import) ----------
// A popover sits in the top layer, so it shows above open sheets too.
const toast = document.getElementById('toast');
const toastUndo = document.getElementById('toast-undo');
let toastTimer = null;

// Rises in, leaves faster. Reversible: showing it again while it leaves just turns it around.
let toastOut = null;
function hideToast() {
  clearTimeout(toastTimer);
  if (!toast.matches(':popover-open') || toastOut) return;
  const { opacity, transform } = getComputedStyle(toast);
  toast.getAnimations().forEach((a) => a.cancel());
  toastOut = toast.animate([{ opacity, transform }, { opacity: 0, transform: lessMotion() ? 'none' : 'translateY(8px)' }],
    { duration: 140, easing: EASE_OUT, fill: 'forwards' });
  const mine = toastOut;
  toastOut.onfinish = () => { toast.hidePopover(); mine.cancel(); toastOut = null; };
}

function showToast(text, { canUndo = true } = {}) {
  document.getElementById('toast-text').textContent = text;
  toastUndo.hidden = !canUndo;
  const wasOpen = toast.matches(':popover-open');
  const from = wasOpen ? { opacity: getComputedStyle(toast).opacity, transform: getComputedStyle(toast).transform }
    : { opacity: 0, transform: lessMotion() ? 'none' : 'translateY(12px)' };
  if (toastOut) { toastOut.onfinish = null; toastOut = null; }
  toast.getAnimations().forEach((a) => a.cancel());
  if (wasOpen) toast.hidePopover(); // re-enter the top layer, above any sheet opened since
  toast.showPopover();
  toast.animate([from, { opacity: 1, transform: 'none' }], { duration: 200, easing: EASE_OUT });
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, 5000);
}

toastUndo.addEventListener('click', () => {
  if (toastOut) return; // already leaving: a double tap must not undo a second, unrelated change
  hideToast();
  undo();
});

// ---------- Manage page ----------
const managePage = document.getElementById('manage');
const recipeListEl = document.getElementById('recipe-list');
const showQuick = document.getElementById('show-quick');
const followSystem = document.getElementById('follow-system');
const showHints = document.getElementById('show-hints');
const isPinned = (g) => g.pinned !== false;
const sortedGroups = () => [...data.groups].sort((a, b) =>
  (b.kind === 'basics') - (a.kind === 'basics') || a.name.localeCompare(b.name, 'he'));

const STAR_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/></svg>';

function renderManage() {
  showQuick.checked = prefs.showQuick;
  followSystem.checked = prefs.theme === 'system';
  showHints.checked = prefs.showHints;
  recipeListEl.innerHTML = sortedGroups().map((g) => {
    const n = g.ingredients.length;
    return `<li class="recipe-row">
      <button type="button" class="icon-btn star${isPinned(g) ? ' on' : ''}" data-pin="${g.id}"
        aria-pressed="${isPinned(g)}" aria-label="${esc(`הצגה בשורת הקיצורים: ${g.name}`)}">${STAR_SVG}</button>
      <button type="button" class="recipe-open" data-edit-recipe="${g.id}">
        <span class="recipe-name">${esc(g.name)}</span>
        <span class="recipe-meta">${n} מצרכים${g.kind === 'basics' ? ' · קבוע' : ''}</span>
      </button>
    </li>`;
  }).join('') || '<li class="section-hint">אין עדיין מתכונים.</li>';
  renderBackupStatus();
}

document.getElementById('open-manage').addEventListener('click', () => {
  renderManage();
  openDialog(managePage);
});
document.getElementById('manage-close').addEventListener('click', () => managePage.close());

followSystem.addEventListener('change', () => {
  // Off: keep whatever is on screen now, as a fixed choice.
  prefs.theme = followSystem.checked ? 'system' : (isDark() ? 'dark' : 'light');
  savePrefs();
  applyTheme();
});

showHints.addEventListener('change', () => {
  prefs.showHints = showHints.checked;
  savePrefs();
  applyHints();
});

showQuick.addEventListener('change', () => {
  prefs.showQuick = showQuick.checked;
  savePrefs();
  render();
});

recipeListEl.addEventListener('click', (e) => {
  const pin = e.target.closest('[data-pin]');
  if (pin) {
    const id = pin.dataset.pin;
    change((d) => {
      const g = d.groups.find((x) => x.id === id);
      g.pinned = !isPinned(g);
    });
    const on = isPinned(data.groups.find((x) => x.id === id));
    pin.classList.toggle('on', on);
    pin.setAttribute('aria-pressed', String(on));
    return;
  }
  const open = e.target.closest('[data-edit-recipe]');
  if (open) openRecipeEditor(open.dataset.editRecipe);
});

document.getElementById('new-recipe').addEventListener('click', () => openRecipeEditor(null));

// ---------- Recipe editor ----------
const recipeEditor = document.getElementById('recipe-editor');
const recipeName = document.getElementById('recipe-name');
const recipeError = document.getElementById('recipe-error');
const ingList = document.getElementById('ing-list');
const ingInput = document.getElementById('ing-input');
const ingSuggest = document.getElementById('ing-suggest');
let draft = null;          // working copy; nothing changes until "שמירה"
let ingPickingFor = null;  // new catalog item waiting for its category

function openRecipeEditor(id) {
  const g = id && data.groups.find((x) => x.id === id);
  draft = g
    ? JSON.parse(JSON.stringify(g))
    : { id: newId(), kind: 'recipe', name: '', pinned: true, ingredients: [], isNew: true };
  recipeName.value = draft.name;
  recipeError.hidden = true;
  document.getElementById('recipe-editor-title').textContent = g ? 'עריכת מתכון' : 'מתכון חדש';
  document.getElementById('recipe-delete').hidden = !g || g.kind === 'basics';
  ingInput.value = '';
  ingPickingFor = null;
  renderIngredients();
  renderIngSuggest();
  openDialog(recipeEditor);
  if (!g) recipeName.focus();
}

function ingLabel(ing) {
  if (ing.itemId) return (data.items.find((it) => it.id === ing.itemId) || {}).name || '';
  if (ing.newItem) return ing.newItem.name;
  return ing.text;
}

function renderIngredients() {
  ingList.innerHTML = draft.ingredients.map((ing, i) => {
    const kind = ing.text != null ? 'לתזכורת'
      : ing.newItem ? `חדש ב${catName(ing.newItem.categoryId)}`
      : catName((data.items.find((it) => it.id === ing.itemId) || {}).categoryId);
    return `<li class="ing-row">
      <span class="ing-name">${esc(ingLabel(ing))}<span class="ing-kind">${esc(kind)}</span></span>
      ${ing.text != null ? '' : `<input class="ing-note" data-note="${i}" value="${esc(ing.note || '')}" placeholder="כמות" aria-label="${esc(`כמות: ${ingLabel(ing)}`)}">`}
      <button type="button" class="icon-btn" data-remove-ing="${i}" aria-label="${esc(`הסרה: ${ingLabel(ing)}`)}">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
      </button>
    </li>`;
  }).join('') || '<li class="section-hint">עוד אין מצרכים. הקלד למטה כדי להוסיף.</li>';
}

ingList.addEventListener('input', (e) => {
  const note = e.target.closest('[data-note]');
  if (note) draft.ingredients[+note.dataset.note].note = note.value.trim();
});
// Enter in a quantity field just finishes the field; it doesn't save the whole recipe.
ingList.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.closest('[data-note]')) { e.preventDefault(); e.target.blur(); }
});
ingList.addEventListener('click', (e) => {
  const rm = e.target.closest('[data-remove-ing]');
  if (!rm) return;
  draft.ingredients.splice(+rm.dataset.removeIng, 1);
  renderIngredients();
});

function renderIngSuggest() {
  const q = ingInput.value.trim();
  if (!q && !ingPickingFor) { ingSuggest.hidden = true; return; }
  let html = '';
  if (ingPickingFor) {
    html = `<p class="suggest-title">לאיזו קטגוריה שייך "${esc(ingPickingFor)}"?</p>
      <div class="chips">${sortedCats().filter((c) => c.id !== ONCE).map((c) =>
        `<button type="button" class="chip" data-ing-cat="${c.id}">${esc(c.name)}</button>`).join('')}</div>`;
  } else {
    const nq = norm(q);
    const used = new Set(draft.ingredients.map((i) => i.itemId).filter(Boolean));
    html = data.items
      .filter((it) => !isOnce(it) && norm(it.name).includes(nq))
      .sort((a, b) => norm(b.name).startsWith(nq) - norm(a.name).startsWith(nq))
      .slice(0, 6)
      .map((it) => `<button type="button" class="suggest-row" data-ing-item="${it.id}" ${used.has(it.id) ? 'aria-disabled="true"' : ''}>
        <span class="suggest-name">${esc(it.name)}</span>
        <span class="suggest-meta">${used.has(it.id) ? 'כבר במתכון' : esc(catName(it.categoryId))}</span>
      </button>`).join('');
    if (!findByName(q)) {
      html += `<button type="button" class="suggest-row add-new" data-ing-new="1">
          <span class="suggest-name">+ "${esc(q)}" כפריט חדש</span><span class="suggest-meta">נכנס גם למאגר</span>
        </button>`;
    }
    html += `<button type="button" class="suggest-row" data-ing-text="1">
        <span class="suggest-name">+ "${esc(q)}" כשורת טקסט</span><span class="suggest-meta">לתזכורת בלבד</span>
      </button>`;
  }
  ingSuggest.innerHTML = html;
  ingSuggest.hidden = false;
}

function addIngredient(ing) {
  draft.ingredients.push(ing);
  ingInput.value = '';
  ingPickingFor = null;
  renderIngredients();
  renderIngSuggest();
  ingInput.focus();
}

ingInput.addEventListener('input', () => { ingPickingFor = null; renderIngSuggest(); });
ingInput.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  const q = ingInput.value.trim();
  if (!q) return;
  const exact = findByName(q);
  if (exact && !draft.ingredients.some((i) => i.itemId === exact.id)) addIngredient({ itemId: exact.id, note: '' });
  else if (!exact) { ingPickingFor = q; renderIngSuggest(); }
});
ingSuggest.addEventListener('pointerdown', (e) => e.preventDefault());
ingSuggest.addEventListener('click', (e) => {
  const item = e.target.closest('[data-ing-item]');
  if (item && item.getAttribute('aria-disabled') !== 'true') { addIngredient({ itemId: item.dataset.ingItem, note: '' }); return; }
  if (e.target.closest('[data-ing-text]')) { addIngredient({ text: ingInput.value.trim() }); return; }
  if (e.target.closest('[data-ing-new]')) { ingPickingFor = ingInput.value.trim(); renderIngSuggest(); return; }
  const cat = e.target.closest('[data-ing-cat]');
  if (cat && ingPickingFor) addIngredient({ newItem: { name: ingPickingFor, categoryId: cat.dataset.ingCat }, note: '' });
});

document.getElementById('recipe-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const name = recipeName.value.trim();
  if (!name) return;
  const clash = data.groups.find((g) => g.id !== draft.id && norm(g.name) === norm(name));
  if (clash) {
    recipeError.textContent = `כבר יש מתכון בשם "${clash.name}"`;
    recipeError.hidden = false;
    return;
  }
  const saved = { ...draft, name };
  delete saved.isNew;
  change((d) => {
    // New catalog items typed in the editor are created now, in the same undo step.
    saved.ingredients = saved.ingredients.map((ing) => {
      if (!ing.newItem) return ing;
      const existing = d.items.find((it) => norm(it.name) === norm(ing.newItem.name));
      if (existing) return { itemId: existing.id, note: ing.note || '' };
      const id = newId();
      d.items.push({ id, name: ing.newItem.name, categoryId: ing.newItem.categoryId, note: '', needed: false, tags: [] });
      return { itemId: id, note: ing.note || '' };
    });
    const i = d.groups.findIndex((g) => g.id === saved.id);
    if (i >= 0) d.groups[i] = saved; else d.groups.push(saved);
    const inRecipe = new Set(saved.ingredients.map((ing) => ing.itemId).filter(Boolean));
    d.items.forEach((it) => {
      if (!it.tags.includes(saved.id) || inRecipe.has(it.id)) return;
      it.tags = it.tags.filter((t) => t !== saved.id);
      if (!it.tags.length && it.byTag) { it.needed = false; delete it.byTag; }
    });
  });
  recipeEditor.close();
  if (managePage.open) renderManage();
});

document.getElementById('recipe-delete').addEventListener('click', () => {
  const id = draft.id;
  const name = draft.name;
  recipeEditor.close();
  change((d) => {
    d.groups = d.groups.filter((g) => g.id !== id);
    // The items stay on the list; only the recipe's tag goes.
    d.items.forEach((it) => {
      if (!it.tags.includes(id)) return;
      it.tags = it.tags.filter((t) => t !== id);
      delete it.byTag;
    });
  });
  if (managePage.open) renderManage();
  showToast(`נמחק המתכון ${name}`);
});

recipeEditor.addEventListener('click', (e) => { if (e.target === recipeEditor) recipeEditor.close(); });
document.getElementById('recipe-back').addEventListener('click', () => recipeEditor.close());

// ---------- Backup: export / import ----------
const DAY = 24 * 60 * 60 * 1000;

function daysSinceBackup() {
  const since = prefs.lastBackup || prefs.firstSeen;
  return Math.floor((Date.now() - since) / DAY);
}

function renderBackupStatus() {
  const el = document.getElementById('backup-status');
  if (!prefs.lastBackup) { el.textContent = 'עוד לא נוצר גיבוי.'; return; }
  const d = new Date(prefs.lastBackup);
  el.textContent = `גיבוי אחרון: ${d.toLocaleDateString('he-IL')} ${d.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })}`;
}

async function exportBackup() {
  const stamp = new Date().toISOString().slice(0, 10);
  const name = `kniyot-backup-${stamp}.json`;
  const json = JSON.stringify({ ...data, exportedAt: new Date().toISOString() }, null, 2);
  const file = new File([json], name, { type: 'application/json' });
  const phone = window.matchMedia('(pointer: coarse)').matches;
  try {
    if (phone && navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: name }); // to Drive, WhatsApp, Files...
    } else {
      const url = URL.createObjectURL(file);
      const a = Object.assign(document.createElement('a'), { href: url, download: name });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  } catch (err) {
    if (err.name === 'AbortError') return; // closed the share sheet: no backup was made
    showToast('הייצוא נכשל', { canUndo: false });
    return;
  }
  prefs.lastBackup = Date.now();
  savePrefs();
  renderBackupStatus();
  render();
  showToast('קובץ הגיבוי נשמר', { canUndo: false });
}

// Ids end up in HTML attributes and CSS names, so only plain ids are accepted.
function isId(v) { return typeof v === 'string' && /^[\w-]{1,64}$/.test(v); }

function validBackup(obj) {
  if (!obj || typeof obj.schemaVersion !== 'number') return false;
  const { categories, items, groups } = obj;
  if (!Array.isArray(categories) || !Array.isArray(items) || !Array.isArray(groups)) return false;
  if (!categories.length) return false;
  if (!categories.every((c) => c && isId(c.id) && typeof c.name === 'string' && typeof c.order === 'number')) return false;
  const catIds = new Set(categories.map((c) => c.id));
  const groupIds = new Set();
  for (const g of groups) {
    if (!g || !isId(g.id) || typeof g.name !== 'string' || !Array.isArray(g.ingredients)) return false;
    if (!g.ingredients.every((i) => i && (isId(i.itemId) || typeof i.text === 'string'))) return false;
    groupIds.add(g.id);
  }
  return items.every((it) => it && isId(it.id) && typeof it.name === 'string'
    && catIds.has(it.categoryId) && typeof it.needed === 'boolean'
    && Array.isArray(it.tags) && it.tags.every((t) => groupIds.has(t)));
}

document.getElementById('export').addEventListener('click', exportBackup);
document.getElementById('import').addEventListener('click', () => document.getElementById('import-file').click());
document.getElementById('import-file').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  let obj;
  try { obj = JSON.parse(await f.text()); } catch { obj = null; }
  if (!validBackup(obj)) { showToast('הקובץ הזה לא נראה כמו גיבוי של האפליקציה', { canUndo: false }); return; }
  change((d) => {
    d.schemaVersion = obj.schemaVersion;
    d.categories = obj.categories;
    d.items = obj.items;
    d.groups = obj.groups;
    withOnce(d);
  });
  if (managePage.open) renderManage();
  showToast(`יובאו ${obj.items.length} פריטים ו-${obj.groups.length} מתכונים`);
});

// ---------- Start ----------

// ---------- Dialogs: phone back button, drag handle, keyboard ----------
// Every sheet / page gets a history entry, so the phone's back button closes it instead of leaving the app.
const dialogStack = [];
let skipPop = 0;

function openDialog(d) {
  d.stopExit(); // reopened while still sliding out
  d.classList.remove('expanded');
  d.style.transform = '';
  d.showModal();
  // The browser focuses the first field, which pops the keyboard over half the sheet.
  // Let the person see the sheet first; a field gets focus only where the code asks for it (a new recipe).
  if (document.activeElement && document.activeElement.matches('input, textarea')) {
    d.tabIndex = -1;
    d.focus({ preventScroll: true });
  }
  dialogStack.push(d);
  history.pushState({ dialog: dialogStack.length }, '');
}

document.querySelectorAll('dialog').forEach((d) => {
  d.addEventListener('close', () => {
    const i = dialogStack.lastIndexOf(d);
    if (i === -1) return; // closed by the back button: its history entry is already gone
    dialogStack.splice(i, 1);
    skipPop++;
    history.back();
  });
});

window.addEventListener('popstate', () => {
  if (skipPop) { skipPop--; return; }
  const top = dialogStack.pop();
  if (top) top.close();
});

// The handle: drag up to open the sheet to full height, drag down to close it (or back to normal size).
document.querySelectorAll('dialog.sheet').forEach((d) => {
  const handle = d.querySelector('.sheet-handle');
  if (!handle) return;
  let start = null;
  handle.addEventListener('pointerdown', (e) => {
    start = { y: e.clientY, t: performance.now() };
    try { handle.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    d.style.transition = 'none';
  });
  handle.addEventListener('pointermove', (e) => {
    if (!start) return;
    const dy = e.clientY - start.y;
    d.style.transform = dy > 0 ? `translateY(${dy}px)` : ''; // follows the finger downwards
  });
  const end = (e) => {
    if (!start) return;
    const dy = e.clientY - start.y;
    const fast = Math.abs(dy) / (performance.now() - start.t) > 0.5; // px per ms: a flick
    start = null;
    d.style.transition = 'transform 180ms cubic-bezier(0.2, 0, 0, 1)';
    if (dy < -30) { d.classList.add('expanded'); d.style.transform = ''; return; }
    if (dy > 30 && d.classList.contains('expanded') && !fast && dy < 160) {
      d.classList.remove('expanded'); d.style.transform = ''; return;
    }
    if (dy > 90 || (dy > 30 && fast)) { d.style.transition = 'none'; d.close(); return; }
    d.style.transform = '';
  };
  handle.addEventListener('pointerup', end);
  handle.addEventListener('pointercancel', end);
});

// Keyboard: keep sheets inside the part of the screen the keyboard leaves visible,
// whether the browser resizes the page (Chrome) or only overlays it (Firefox).
if (window.visualViewport) {
  const vv = window.visualViewport;
  const fit = () => {
    const kb = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
    document.documentElement.style.setProperty('--kb', `${kb}px`);
    document.documentElement.style.setProperty('--vvh', `${vv.height}px`);
    const f = document.activeElement;
    if (kb > 0 && f && f.closest('dialog') && f.matches('input')) f.scrollIntoView({ block: 'nearest' });
  };
  vv.addEventListener('resize', fit);
  vv.addEventListener('scroll', fit);
  fit();
}

applyTheme();
applyHints();
render();

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.register('sw.js').catch((e) => console.warn('Service worker failed', e));
}
