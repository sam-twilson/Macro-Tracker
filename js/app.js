/*
 * Macro Tracker — app logic.
 * Everything is stored in this browser's localStorage under one key.
 */
(function () {
  'use strict';

  // ---------- Helpers ----------
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  const slug = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const fmtInt = (n) => Math.round(n).toLocaleString();
  const fmtG = (n) => {
    const r = Math.round(n * 10) / 10;
    return r >= 10 || Number.isInteger(r) ? String(Math.round(r)) : r.toFixed(1);
  };
  const fmtAmt = (n) => {
    const r = Math.round(n * 100) / 100;
    return String(r);
  };
  const OZ = 28.3495;

  const MEALS = [
    { id: 'breakfast', name: 'Breakfast' },
    { id: 'lunch', name: 'Lunch' },
    { id: 'dinner', name: 'Dinner' },
    { id: 'snacks', name: 'Snacks' }
  ];
  const mealName = (id) => (MEALS.find((m) => m.id === id) || MEALS[3]).name;

  // ---------- Food database ----------
  const BUILTIN = (window.FOOD_DB || []).map((r) => ({
    id: 'db:' + slug(r[0]),
    name: r[0], cat: r[1], serving: r[2], grams: r[3],
    kcal: r[4], p: r[5], c: r[6], f: r[7], fib: r[8] || 0,
    aliases: r[9] || '', src: 'db'
  }));
  const CATEGORIES = Array.from(new Set(BUILTIN.map((f) => f.cat)));

  // ---------- State ----------
  const STORE_KEY = 'macro-tracker:v1';
  const defaults = () => ({
    version: 1,
    targets: { kcal: 2000, p: 130, c: 215, f: 68 },
    days: {},
    myFoods: [],
    recent: [],
    theme: 'system'
  });
  function load() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (raw) {
        const s = JSON.parse(raw);
        const d = defaults();
        return Object.assign(d, s, { targets: Object.assign(d.targets, s.targets || {}) });
      }
    } catch (e) { /* storage blocked or corrupt — start fresh */ }
    return defaults();
  }
  let state = load();
  let saveWarned = false;
  function save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); }
    catch (e) {
      if (!saveWarned) { toast('This browser is blocking storage, so changes won’t be kept.'); saveWarned = true; }
    }
  }

  // ---------- Dates ----------
  const pad = (n) => String(n).padStart(2, '0');
  const keyOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const fromKey = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); };
  const addDays = (k, n) => { const d = fromKey(k); d.setDate(d.getDate() + n); return keyOf(d); };
  const todayKey = () => keyOf(new Date());
  let current = todayKey();

  function dayTitle(k) {
    const t = todayKey();
    if (k === t) return 'Today';
    if (k === addDays(t, -1)) return 'Yesterday';
    if (k === addDays(t, 1)) return 'Tomorrow';
    return fromKey(k).toLocaleDateString(undefined, { weekday: 'long' });
  }
  const daySub = (k) => fromKey(k).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });

  // ---------- Nutrition math ----------
  function factor(entry) {
    const f = entry.food;
    if (entry.unit === 'g') return f.grams ? entry.amount / f.grams : 0;
    if (entry.unit === 'oz') return f.grams ? (entry.amount * OZ) / f.grams : 0;
    return entry.amount;
  }
  function nutr(food, amount, unit) {
    const k = factor({ food, amount, unit });
    return { kcal: food.kcal * k, p: food.p * k, c: food.c * k, f: food.f * k, fib: (food.fib || 0) * k };
  }
  const entryNutr = (e) => nutr(e.food, e.amount, e.unit);
  function total(list) {
    return list.reduce((a, e) => {
      const n = entryNutr(e);
      a.kcal += n.kcal; a.p += n.p; a.c += n.c; a.f += n.f; a.fib += n.fib;
      return a;
    }, { kcal: 0, p: 0, c: 0, f: 0, fib: 0 });
  }
  const dayEntries = (k) => state.days[k] || [];
  function amountLabel(e) {
    if (e.unit === 'g') return `${fmtAmt(e.amount)} g`;
    if (e.unit === 'oz') return `${fmtAmt(e.amount)} oz`;
    return e.amount === 1 ? e.food.serving : `${fmtAmt(e.amount)} × ${e.food.serving}`;
  }
  // "1 cup (244 g)" — skip the grams when the serving text already shows them
  function servingText(f) {
    if (!f.grams) return f.serving;
    const g = fmtG(f.grams);
    if (new RegExp('\\b' + g.replace('.', '\\.') + '\\s*(g|ml)\\b', 'i').test(f.serving)) return f.serving;
    return `${f.serving} (${g} g)`;
  }
  const macroLine = (n) =>
    `<span class="mac"><i class="dot p"></i>P ${fmtG(n.p)}g</span>` +
    `<span class="mac"><i class="dot c"></i>C ${fmtG(n.c)}g</span>` +
    `<span class="mac"><i class="dot f"></i>F ${fmtG(n.f)}g</span>`;

  function defaultMeal() {
    const h = new Date().getHours() + new Date().getMinutes() / 60;
    if (h < 10.5) return 'breakfast';
    if (h < 15) return 'lunch';
    if (h < 21) return 'dinner';
    return 'snacks';
  }

  // ---------- Toast ----------
  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
  }

  // ---------- Theme ----------
  function applyTheme() {
    const root = document.documentElement;
    if (state.theme === 'light' || state.theme === 'dark') root.setAttribute('data-theme', state.theme);
    else root.removeAttribute('data-theme');
    $$('#themeSeg [data-theme-opt]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.themeOpt === state.theme)));
  }

  // =========================================================
  // Rendering
  // =========================================================
  function renderHeader() {
    $('#dateMain').textContent = dayTitle(current);
    $('#dateSub').textContent = daySub(current);
    $('#todayBtn').hidden = current === todayKey();
    $('#mealsTitle').textContent = current === todayKey() ? 'Today’s log' : `${daySub(current)}`;
    const empty = dayEntries(current).length === 0;
    const prev = dayEntries(addDays(current, -1));
    $('#copyPrevBtn').hidden = !(empty && prev.length);
  }

  const RING_C = 2 * Math.PI * 86;
  function renderSummary() {
    const t = state.targets;
    const sum = total(dayEntries(current));
    const left = t.kcal - sum.kcal;
    const pct = t.kcal > 0 ? Math.min(1, sum.kcal / t.kcal) : 0;
    const ring = $('#ringFill');
    ring.style.strokeDasharray = `${RING_C}`;
    ring.style.strokeDashoffset = `${RING_C * (1 - pct)}`;
    ring.classList.toggle('over', left < 0);
    $('#kcalBig').textContent = fmtInt(Math.abs(left));
    const lbl = $('#kcalBigLabel');
    lbl.textContent = left < 0 ? 'kcal over' : 'kcal left';
    lbl.classList.toggle('over', left < 0);
    $('#kcalEaten').textContent = fmtInt(sum.kcal);
    $('#kcalTarget').textContent = fmtInt(t.kcal);
    $('#fiberEaten').textContent = `${fmtG(sum.fib)} g`;

    const rows = [['p', 'Protein'], ['c', 'Carbs'], ['f', 'Fat']].map(([k, name]) => {
      const have = sum[k];
      const goal = t[k] || 0;
      const w = goal > 0 ? Math.min(100, (have / goal) * 100) : 0;
      const diff = goal - have;
      const leftTxt = goal <= 0 ? 'No target set' : diff >= 0 ? `${fmtG(diff)} g left` : `${fmtG(-diff)} g over`;
      return `<div class="meter" role="group" aria-label="${name}: ${fmtG(have)} of ${fmtG(goal)} grams">
        <div class="meter-top">
          <span class="meter-name"><i class="dot ${k}"></i>${name}</span>
          <span class="meter-val"><b>${fmtG(have)}</b> / ${fmtG(goal)} g</span>
        </div>
        <div class="meter-track"><div class="meter-fill ${k}" style="width:${w}%"></div></div>
        <div class="meter-left ${diff < 0 && goal > 0 ? 'over' : ''}">${leftTxt}</div>
      </div>`;
    });
    $('#macroMeters').innerHTML = rows.join('');
  }

  function renderMeals() {
    const entries = dayEntries(current);
    $('#meals').innerHTML = MEALS.map((m) => {
      const list = entries.filter((e) => e.meal === m.id);
      const sum = total(list);
      const items = list.map((e) => {
        const n = entryNutr(e);
        return `<li><button class="entry" data-entry="${e.id}">
          <span>
            <span class="entry-name">${esc(e.food.name)}</span>
            <span class="entry-sub"><span>${esc(amountLabel(e))}</span>${macroLine(n)}</span>
          </span>
          <span class="entry-kcal">${fmtInt(n.kcal)}<small>kcal</small></span>
        </button></li>`;
      }).join('');
      return `<article class="card meal">
        <header class="meal-head">
          <div>
            <h2 class="meal-name">${m.name}</h2>
            ${list.length ? `<div class="meal-macros">${macroLine(sum)}</div>` : ''}
          </div>
          <div class="meal-right">
            ${list.length ? `<span class="meal-kcal">${fmtInt(sum.kcal)} <small>kcal</small></span>` : ''}
            <button class="add-mini" data-add="${m.id}" aria-label="Add food to ${m.name}"><svg class="ic"><use href="#i-plus"/></svg></button>
          </div>
        </header>
        ${list.length ? `<ul class="entries">${items}</ul>` : `<p class="meal-empty">Nothing logged yet.</p>`}
      </article>`;
    }).join('');
  }

  function renderWeek() {
    const box = $('#weekChart');
    const days = Array.from({ length: 7 }, (_, i) => addDays(current, i - 6));
    const sums = days.map((k) => total(dayEntries(k)));
    const vals = sums.map((s) => s.kcal);
    const T = state.targets.kcal || 0;
    const logged = vals.filter((v) => v > 0);
    $('#weekAvg').textContent = logged.length ? `avg ${fmtInt(logged.reduce((a, b) => a + b, 0) / logged.length)} kcal` : '';

    const W = 336, H = 156, top = 22, bottom = 24, ch = H - top - bottom;
    const max = Math.max(T * 1.15, ...vals, 100);
    const slot = W / 7, bw = 26;
    const y = (v) => top + ch - (v / max) * ch;
    const bars = days.map((k, i) => {
      const v = vals[i];
      const x = i * slot + (slot - bw) / 2;
      const h = Math.max(0, (v / max) * ch);
      const sel = k === current;
      const r = Math.min(4, h);
      const by = top + ch - h;
      const path = h > 0
        ? `M${x},${top + ch} V${by + r} Q${x},${by} ${x + r},${by} H${x + bw - r} Q${x + bw},${by} ${x + bw},${by + r} V${top + ch} Z`
        : '';
      const label = fromKey(k).toLocaleDateString(undefined, { weekday: 'narrow' });
      return `<g class="wk-col" data-day="${k}" data-i="${i}">
        ${path ? `<path class="wk-bar ${sel ? 'sel' : ''}" d="${path}"/>` : ''}
        ${sel && v > 0 ? `<text class="wk-value" x="${x + bw / 2}" y="${by - 6}" text-anchor="middle">${fmtInt(v)}</text>` : ''}
        <text class="wk-label ${sel ? 'sel' : ''}" x="${x + bw / 2}" y="${H - 6}" text-anchor="middle">${label}</text>
        <rect class="wk-hit" x="${i * slot}" y="0" width="${slot}" height="${H}"/>
      </g>`;
    }).join('');
    const ty = y(T);
    const table = `<table class="visually-hidden"><caption>Calories by day</caption><tr><th>Day</th><th>Calories</th></tr>${days.map((k, i) => `<tr><td>${daySub(k)}</td><td>${fmtInt(vals[i])}</td></tr>`).join('')}</table>`;
    box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Bar chart of calories for the last 7 days with target line at ${fmtInt(T)} kcal">
        <line class="wk-base" x1="0" x2="${W}" y1="${top + ch}" y2="${top + ch}"/>
        ${bars}
        ${T > 0 ? `<line class="wk-target" x1="0" x2="${W}" y1="${ty}" y2="${ty}"/>` : ''}
      </svg>${table}<div class="chart-tip" hidden></div>`;

    const tip = $('.chart-tip', box);
    const svg = $('svg', box);
    $$('.wk-col', box).forEach((g) => {
      const i = +g.dataset.i;
      g.addEventListener('pointerenter', () => {
        const s = sums[i];
        tip.innerHTML = `${esc(daySub(days[i]))} · <b>${fmtInt(s.kcal)} kcal</b>${s.kcal ? ` · P ${fmtG(s.p)} g` : ''}`;
        const rect = svg.getBoundingClientRect();
        const scale = rect.width / W;
        tip.style.left = `${(i * slot + slot / 2) * scale}px`;
        tip.style.top = `${Math.min(y(vals[i]), ty) * scale}px`;
        tip.hidden = false;
      });
      g.addEventListener('pointerleave', () => { tip.hidden = true; });
      g.addEventListener('click', () => { current = days[i]; renderAll(); });
    });
  }

  function renderAll() {
    renderHeader();
    renderSummary();
    renderMeals();
    renderWeek();
  }

  // =========================================================
  // Day navigation
  // =========================================================
  $('#prevDay').addEventListener('click', () => { current = addDays(current, -1); renderAll(); });
  $('#nextDay').addEventListener('click', () => { current = addDays(current, 1); renderAll(); });
  $('#todayBtn').addEventListener('click', () => { current = todayKey(); renderAll(); });
  const picker = $('#datePicker');
  $('#dateBtn').addEventListener('click', () => {
    picker.value = current;
    try { picker.showPicker(); } catch (e) { picker.focus(); picker.click(); }
  });
  picker.addEventListener('change', () => { if (picker.value) { current = picker.value; renderAll(); } });
  $('#copyPrevBtn').addEventListener('click', () => {
    const prev = dayEntries(addDays(current, -1));
    state.days[current] = prev.map((e) => Object.assign({}, e, { id: uid() }));
    save(); renderAll();
    toast(`Copied ${prev.length} item${prev.length === 1 ? '' : 's'} from the previous day`);
  });

  // =========================================================
  // Dialog helpers
  // =========================================================
  function openDialog(d) { if (!d.open) d.showModal(); }
  $$('dialog.sheet').forEach((d) => {
    d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
    $$('[data-close]', d).forEach((b) => b.addEventListener('click', () => d.close()));
  });

  // =========================================================
  // Add food dialog
  // =========================================================
  const addDialog = $('#addDialog');
  const addMeal = $('#addMeal');
  addMeal.innerHTML = MEALS.map((m) => `<option value="${m.id}">${m.name}</option>`).join('');
  const add = { tab: 'search', filter: 'all', online: [], onlineFor: '', abort: null, prevTab: 'search' };

  function openAdd(meal) {
    addMeal.value = meal || defaultMeal();
    $('#foodSearch').value = '';
    add.filter = 'all';
    add.online = [];
    add.onlineFor = '';
    $('#onlineResults').innerHTML = '';
    resetCreateForm();
    showTab('search');
    renderChips();
    renderResults();
    openDialog(addDialog);
    if (window.matchMedia('(min-width: 641px)').matches) setTimeout(() => $('#foodSearch').focus(), 50);
  }
  addDialog.addEventListener('close', () => { stopCamera(); hideScanStatus(); });

  function showTab(tab) {
    add.tab = tab;
    const isDetail = tab === 'detail';
    $('#addTabs').hidden = isDetail;
    $('#detailBack').hidden = !isDetail;
    $('#addTitle').textContent = isDetail ? 'Add food' : 'Add food';
    $$('#addTabs [data-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
    $$('#addBody [data-panel]').forEach((p) => { p.hidden = p.dataset.panel !== tab; });
    $('#addBody').scrollTop = 0;
    if (tab !== 'scan') stopCamera();
  }
  $$('#addTabs [data-tab]').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));
  $('#detailBack').addEventListener('click', () => showTab(add.prevTab || 'search'));

  // ----- Search -----
  function renderChips() {
    const chips = [['all', 'All'], ['mine', 'My foods'], ['recent', 'Recent'], ...CATEGORIES.map((c) => [c, c])];
    $('#foodChips').innerHTML = chips.map(([v, l]) => `<button class="chip" data-filter="${esc(v)}" aria-pressed="${v === add.filter}">${esc(l)}</button>`).join('');
  }
  $('#foodChips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-filter]');
    if (!b) return;
    add.filter = b.dataset.filter;
    renderChips();
    renderResults();
  });

  function allLocalFoods() {
    return [...state.myFoods, ...BUILTIN];
  }
  function findFood(id) {
    return state.myFoods.find((f) => f.id === id)
      || BUILTIN.find((f) => f.id === id)
      || add.online.find((f) => f.id === id)
      || state.recent.find((f) => f.id === id);
  }

  function score(food, q, tokens) {
    const name = food.name.toLowerCase();
    const hay = `${name} ${(food.aliases || '').toLowerCase()} ${(food.cat || '').toLowerCase()}`;
    for (const t of tokens) if (!hay.includes(t)) return -1;
    let s = 10;
    if (name.startsWith(q)) s = 0;
    else if (name.split(/[\s,(/-]+/).some((w) => w.startsWith(tokens[0]))) s = 2;
    else if (name.includes(q)) s = 4;
    if (food.src === 'my') s -= 1;
    return s + name.length / 200;
  }

  function foodRow(f) {
    const tag = f.src === 'my' ? '<span class="tag mine">My food</span>' : f.src === 'off' ? '<span class="tag">Online</span>' : '';
    return `<button class="food-row" data-food="${esc(f.id)}">
      <span>
        <span class="food-name">${esc(f.name)}${tag}</span>
        <span class="food-sub"><span>${esc(servingText(f))}</span>${macroLine(f)}</span>
      </span>
      <span class="food-kcal">${fmtInt(f.kcal)}<small>kcal</small></span>
    </button>`;
  }

  function renderResults() {
    const q = $('#foodSearch').value.trim().toLowerCase();
    const tokens = q.split(/\s+/).filter(Boolean);
    let pool;
    if (add.filter === 'mine') pool = state.myFoods;
    else if (add.filter === 'recent') pool = state.recent;
    else if (add.filter === 'all') pool = allLocalFoods();
    else pool = BUILTIN.filter((f) => f.cat === add.filter);

    let html = '';
    if (!q) {
      if (add.filter === 'all') {
        if (state.recent.length) html += `<div class="list-label">Recent</div>` + state.recent.slice(0, 6).map(foodRow).join('');
        if (state.myFoods.length) html += `<div class="list-label">My foods</div>` + state.myFoods.slice(0, 6).map(foodRow).join('');
        html += `<div class="list-label">All foods · ${BUILTIN.length}</div>` + BUILTIN.slice().sort((a, b) => a.name.localeCompare(b.name)).map(foodRow).join('');
      } else if (!pool.length) {
        html = add.filter === 'mine'
          ? `<div class="empty-state"><strong>No saved foods yet</strong>Foods you scan, create or find online are saved here.</div>`
          : `<div class="empty-state"><strong>Nothing recent</strong>Foods you add will show up here.</div>`;
      } else {
        html = pool.slice().sort((a, b) => (add.filter === 'recent' ? 0 : a.name.localeCompare(b.name))).map(foodRow).join('');
      }
    } else {
      const ranked = pool
        .map((f) => [f, score(f, q, tokens)])
        .filter(([, s]) => s >= 0)
        .sort((a, b) => a[1] - b[1])
        .slice(0, 80)
        .map(([f]) => f);
      html = ranked.length
        ? ranked.map(foodRow).join('')
        : `<div class="empty-state"><strong>No matches for “${esc(q)}”</strong>Try the online database below, scan the package, or create it yourself.</div>`;
    }
    $('#foodResults').innerHTML = html;
    $('#onlineBtnText').textContent = q ? `Search online for “${$('#foodSearch').value.trim()}”` : 'Search the online database';
    $('#onlineBtn').disabled = !q;
    if (add.onlineFor && add.onlineFor !== q) { $('#onlineResults').innerHTML = ''; add.onlineFor = ''; }
  }
  let searchTimer;
  $('#foodSearch').addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(renderResults, 80);
  });
  $('#foodSearch').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const first = $('#foodResults .food-row');
      if (first) first.click();
      else if (!$('#onlineBtn').disabled) $('#onlineBtn').click();
    }
  });
  $('#addBody').addEventListener('click', (e) => {
    const row = e.target.closest('[data-food]');
    if (!row) return;
    const food = findFood(row.dataset.food);
    if (food) showDetail(food, add.tab);
  });

  $('#onlineBtn').addEventListener('click', async () => {
    const qRaw = $('#foodSearch').value.trim();
    if (!qRaw) return;
    const box = $('#onlineResults');
    if (add.abort) add.abort.abort();
    add.abort = new AbortController();
    box.innerHTML = `<div class="loading"><span class="spinner"></span>Searching Open Food Facts…</div>`;
    try {
      const foods = await window.Scanner.searchOnline(qRaw, add.abort.signal);
      add.online = foods;
      add.onlineFor = qRaw.toLowerCase();
      box.innerHTML = foods.length
        ? `<div class="list-label">Online results · ${foods.length}</div>` + foods.map(foodRow).join('')
        : `<div class="empty-state"><strong>Nothing online for “${esc(qRaw)}”</strong>Try fewer words, or scan the label instead.</div>`;
    } catch (err) {
      if (err.name === 'AbortError') return;
      box.innerHTML = `<div class="empty-state"><strong>Online search didn’t work</strong>${esc(err.message)}</div>`;
    }
  });

  // ----- Portion editor (shared by add + edit) -----
  function unitOptions(food) {
    const opts = [['serving', `serving (${food.serving})`]];
    if (food.grams > 0) opts.push(['g', 'grams'], ['oz', 'ounces']);
    return opts;
  }
  function convertAmount(food, amount, from, to) {
    if (from === to || !food.grams) return amount;
    const grams = from === 'g' ? amount : from === 'oz' ? amount * OZ : amount * food.grams;
    const out = to === 'g' ? grams : to === 'oz' ? grams / OZ : grams / food.grams;
    return to === 'g' ? Math.round(out) : Math.round(out * 100) / 100;
  }
  const stepFor = (unit) => (unit === 'g' ? 10 : unit === 'oz' ? 0.5 : 0.25);

  function portionEditor(container, food, init, onChange) {
    let amount = init.amount;
    let unit = init.unit;
    container.innerHTML = `
      <div class="portion">
        <div class="field">Amount
          <div class="stepper">
            <button type="button" data-step="-1" aria-label="Less"><svg class="ic"><use href="#i-minus"/></svg></button>
            <input type="number" inputmode="decimal" min="0" step="any" aria-label="Amount">
            <button type="button" data-step="1" aria-label="More"><svg class="ic"><use href="#i-plus"/></svg></button>
          </div>
        </div>
        <label class="field">Unit
          <select>${unitOptions(food).map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('')}</select>
        </label>
      </div>
      <div class="nutri-grid" aria-live="polite"></div>
      <div class="split"></div>`;
    const input = $('input', container);
    const sel = $('select', container);
    const grid = $('.nutri-grid', container);
    const split = $('.split', container);
    input.value = fmtAmt(amount);
    sel.value = unit;

    function update() {
      const n = nutr(food, amount, unit);
      grid.innerHTML = `
        <div class="nutri"><b>${fmtInt(n.kcal)}</b><span>kcal</span></div>
        <div class="nutri"><b>${fmtG(n.p)}<small>g</small></b><span><i class="dot p"></i>protein</span></div>
        <div class="nutri"><b>${fmtG(n.c)}<small>g</small></b><span><i class="dot c"></i>carbs</span></div>
        <div class="nutri"><b>${fmtG(n.f)}<small>g</small></b><span><i class="dot f"></i>fat</span></div>`;
      split.innerHTML = splitBar(n.p, n.c, n.f);
      onChange({ amount, unit, n });
    }
    input.addEventListener('input', () => {
      const v = parseFloat(input.value);
      amount = Number.isFinite(v) && v >= 0 ? v : 0;
      update();
    });
    sel.addEventListener('change', () => {
      amount = convertAmount(food, amount, unit, sel.value);
      unit = sel.value;
      input.value = fmtAmt(amount);
      update();
    });
    $$('[data-step]', container).forEach((b) => b.addEventListener('click', () => {
      const st = stepFor(unit);
      amount = Math.max(0, Math.round((amount + st * +b.dataset.step) / st) * st);
      amount = Math.round(amount * 100) / 100;
      input.value = fmtAmt(amount);
      update();
    }));
    update();
  }

  function splitBar(p, c, f) {
    const kp = p * 4, kc = c * 4, kf = f * 9;
    const tot = kp + kc + kf;
    if (tot <= 0) return '';
    const pc = (v) => Math.round((v / tot) * 100);
    return `<div class="split-bar" role="img" aria-label="Calories from protein ${pc(kp)}%, carbs ${pc(kc)}%, fat ${pc(kf)}%">
        ${kp ? `<i class="p" style="flex:${kp}"></i>` : ''}${kc ? `<i class="c" style="flex:${kc}"></i>` : ''}${kf ? `<i class="f" style="flex:${kf}"></i>` : ''}
      </div>
      <div class="split-legend">
        <span class="mac"><i class="dot p"></i>Protein ${pc(kp)}%</span>
        <span class="mac"><i class="dot c"></i>Carbs ${pc(kc)}%</span>
        <span class="mac"><i class="dot f"></i>Fat ${pc(kf)}%</span>
      </div>`;
  }

  function sourceText(food) {
    if (food.src === 'my') return 'My food';
    if (food.src === 'off') return 'Open Food Facts';
    return food.cat;
  }

  function showDetail(food, fromTab) {
    add.prevTab = fromTab && fromTab !== 'detail' ? fromTab : 'search';
    showTab('detail');
    const box = $('#detailBox');
    const savable = food.src !== 'my' && food.src !== 'db';
    box.innerHTML = `
      <div class="detail-head">
        <h3 class="detail-name">${esc(food.name)}</h3>
        <p class="detail-meta">${esc(sourceText(food))} · ${esc(servingText(food))} = ${fmtInt(food.kcal)} kcal</p>
      </div>
      <div id="portionBox"></div>
      ${savable ? `<label class="save-toggle"><input type="checkbox" id="saveMine" checked> Save to My foods for next time</label>` : ''}
      <div class="detail-actions">
        <button class="btn primary block" id="confirmAdd"><svg class="ic"><use href="#i-plus"/></svg><span></span></button>
      </div>`;
    let pick = { amount: 1, unit: 'serving' };
    portionEditor($('#portionBox'), food, pick, (v) => { pick = v; });
    const btnLabel = () => { $('#confirmAdd span').textContent = `Add to ${mealName(addMeal.value)}`; };
    btnLabel();
    addMeal.onchange = btnLabel;
    $('#confirmAdd').addEventListener('click', () => {
      if (!(pick.amount > 0)) { toast('Enter an amount above zero'); return; }
      let stored = food;
      if (savable && $('#saveMine') && $('#saveMine').checked) stored = saveMyFood(food);
      addEntry(stored, pick.amount, pick.unit, addMeal.value);
      addDialog.close();
    });
  }

  function cleanFood(food) {
    const { id, name, cat, serving, grams, kcal, p, c, f, fib, src, barcode } = food;
    return { id, name, cat, serving, grams, kcal, p, c, f, fib: fib || 0, src, barcode };
  }

  function saveMyFood(food) {
    const existing = food.barcode && state.myFoods.find((m) => m.barcode && m.barcode === food.barcode);
    if (existing) return existing;
    const mine = Object.assign(cleanFood(food), { id: 'my:' + uid(), src: 'my', cat: 'My foods' });
    state.myFoods.unshift(mine);
    save();
    return mine;
  }

  function addEntry(food, amount, unit, meal) {
    const entry = { id: uid(), food: cleanFood(food), amount, unit, meal };
    (state.days[current] = state.days[current] || []).push(entry);
    state.recent = [cleanFood(food), ...state.recent.filter((r) => r.id !== food.id)].slice(0, 30);
    save();
    renderAll();
    toast(`Added ${food.name.length > 32 ? food.name.slice(0, 30) + '…' : food.name} to ${mealName(meal)}`);
  }

  // ----- Create -----
  const createForm = $('#createForm');
  function resetCreateForm() {
    createForm.reset();
    $$('.field', createForm).forEach((f) => f.classList.remove('filled'));
    $$('input', createForm).forEach((i) => i.classList.remove('invalid'));
    $('#ocrNote').hidden = true;
    $('#createCheck').textContent = '';
  }
  function createCheck() {
    const v = (n) => parseFloat(createForm.elements[n].value);
    const kcal = v('kcal'), p = v('p'), c = v('c'), f = v('f');
    const out = $('#createCheck');
    if ([kcal, p, c, f].every(Number.isFinite)) {
      const est = p * 4 + c * 4 + f * 9;
      const off = kcal > 0 ? Math.abs(est - kcal) / kcal : 0;
      out.innerHTML = off > 0.2 && Math.abs(est - kcal) > 25
        ? `<span class="check-warn">Macros add up to about ${fmtInt(est)} kcal, but calories say ${fmtInt(kcal)}. Double-check the numbers.</span>`
        : `Macros add up to about ${fmtInt(est)} kcal. Looks consistent.`;
    } else out.textContent = '';
  }
  createForm.addEventListener('input', (e) => {
    e.target.classList.remove('invalid');
    const fld = e.target.closest('.field');
    if (fld) fld.classList.remove('filled');
    createCheck();
  });
  createForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const el = createForm.elements;
    let ok = true;
    ['name', 'kcal', 'p', 'c', 'f'].forEach((n) => {
      const bad = n === 'name' ? !el[n].value.trim() : !(parseFloat(el[n].value) >= 0);
      el[n].classList.toggle('invalid', bad);
      if (bad) ok = false;
    });
    if (!ok) { toast('Fill in the name, calories and all three macros'); return; }
    const num = (n) => Math.max(0, parseFloat(el[n].value) || 0);
    const food = {
      id: 'my:' + uid(),
      name: el.name.value.trim(),
      cat: 'My foods',
      serving: el.serving.value.trim() || '1 serving',
      grams: num('grams'),
      kcal: Math.round(num('kcal')),
      p: num('p'), c: num('c'), f: num('f'), fib: num('fib'),
      src: 'my',
      barcode: createForm.dataset.barcode || ''
    };
    state.myFoods.unshift(food);
    save();
    toast('Saved to My foods');
    delete createForm.dataset.barcode;
    showDetail(food, 'create');
  });

  function fillCreateForm(v, extra) {
    resetCreateForm();
    const el = createForm.elements;
    const set = (n, val) => {
      if (val === null || val === undefined || val === '') return;
      el[n].value = val;
      el[n].closest('.field').classList.add('filled');
    };
    set('name', extra && extra.name);
    set('serving', v.serving);
    set('grams', v.grams);
    set('kcal', v.kcal);
    set('p', v.p);
    set('c', v.c);
    set('f', v.f);
    set('fib', v.fib);
    createCheck();
  }

  // ----- Scan -----
  const S = window.Scanner;
  function showScanStatus(msg, progress, isError) {
    const box = $('#scanStatus');
    box.hidden = false;
    box.classList.toggle('error', !!isError);
    $('#scanMsg').textContent = msg;
    const bar = $('#scanProgress');
    const prog = bar.parentElement;
    prog.hidden = !!isError;
    if (progress == null) { prog.classList.add('indeterminate'); bar.style.width = ''; }
    else { prog.classList.remove('indeterminate'); bar.style.width = `${Math.round(progress * 100)}%`; }
  }
  function hideScanStatus() { $('#scanStatus').hidden = true; }
  function stopCamera() {
    if (S) S.stopCamera();
    $('#cameraBox').hidden = true;
  }

  async function handleBarcode(code) {
    stopCamera();
    $('#barcodeInput').value = code;
    // Already saved?
    const mine = state.myFoods.find((m) => m.barcode === code);
    if (mine) { hideScanStatus(); showDetail(mine, 'scan'); return; }
    showScanStatus(`Found barcode ${code}. Looking it up…`, null);
    try {
      const food = await S.lookupBarcode(code);
      if (food) {
        hideScanStatus();
        add.online = [food, ...add.online.filter((f) => f.id !== food.id)];
        showDetail(food, 'scan');
      } else {
        showScanStatus(`Barcode ${code} isn’t in the database yet. Snap the nutrition label instead, or enter it by hand under Create.`, null, true);
        createForm.dataset.barcode = code;
      }
    } catch (err) {
      showScanStatus(err.message, null, true);
    }
  }

  $('#camBtn').addEventListener('click', async () => {
    hideScanStatus();
    $('#cameraBox').hidden = false;
    try {
      await S.startCamera($('#cameraVideo'), (code) => handleBarcode(code));
    } catch (err) {
      $('#cameraBox').hidden = true;
      const msg = err && err.name === 'NotAllowedError'
        ? 'Camera permission was blocked. Allow it in your browser settings, or use “Photo”.'
        : (err && err.message) || 'Couldn’t start the camera. Use “Photo” instead.';
      showScanStatus(msg, null, true);
    }
  });
  $('#camStop').addEventListener('click', stopCamera);
  $('#barcodePhotoBtn').addEventListener('click', () => $('#barcodeFile').click());
  $('#barcodeFile').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    stopCamera();
    showScanStatus('Looking for a barcode in your photo…', null);
    try {
      const code = await S.decodeBarcodeFromFile(file);
      if (code) handleBarcode(code);
      else showScanStatus('No barcode found. Try a closer, sharper photo with the barcode filling most of the frame, or type the number in.', null, true);
    } catch (err) {
      showScanStatus(err.message, null, true);
    }
  });
  $('#barcodeForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const code = $('#barcodeInput').value.replace(/\D/g, '');
    if (code.length < 6) { showScanStatus('Enter the full number printed under the barcode.', null, true); return; }
    handleBarcode(code);
  });

  $('#labelPhotoBtn').addEventListener('click', () => $('#labelFile').click());
  $('#labelFile').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    stopCamera();
    showScanStatus('Getting ready to read the label…', null);
    try {
      const { text, values } = await S.readLabel(file, (p, msg) => showScanStatus(msg, p));
      const found = ['kcal', 'p', 'c', 'f'].filter((k) => values[k] != null).length;
      hideScanStatus();
      const barcode = createForm.dataset.barcode;
      fillCreateForm(values);
      if (barcode) createForm.dataset.barcode = barcode;
      const prev = $('#ocrPreview');
      if (prev.src && prev.src.startsWith('blob:')) URL.revokeObjectURL(prev.src);
      prev.src = URL.createObjectURL(file);
      prev.classList.remove('zoom');
      $('#ocrText').textContent = text.trim() || '(no text found)';
      $('#ocrNote').hidden = false;
      showTab('create');
      toast(found >= 4 ? 'Label read — check the numbers and add a name' : found ? `Read ${found} of 4 values — fill in the rest` : 'Couldn’t read the numbers — try a sharper photo or type them in');
      setTimeout(() => createForm.elements.name.focus(), 50);
    } catch (err) {
      showScanStatus(err.message || 'Something went wrong reading the label.', null, true);
    }
  });
  $('#ocrPreview').addEventListener('click', (e) => e.currentTarget.classList.toggle('zoom'));

  // ---------- Open add dialog ----------
  $('#addFoodBtn').addEventListener('click', () => openAdd(current === todayKey() ? defaultMeal() : 'breakfast'));
  $('#fab').addEventListener('click', () => openAdd(current === todayKey() ? defaultMeal() : 'breakfast'));
  $('#meals').addEventListener('click', (e) => {
    const a = e.target.closest('[data-add]');
    if (a) { openAdd(a.dataset.add); return; }
    const en = e.target.closest('[data-entry]');
    if (en) openEntry(en.dataset.entry);
  });

  // =========================================================
  // Edit entry
  // =========================================================
  const entryDialog = $('#entryDialog');
  function openEntry(id) {
    const list = dayEntries(current);
    const entry = list.find((e) => e.id === id);
    if (!entry) return;
    const box = $('#entryBox');
    box.innerHTML = `
      <div class="detail-head">
        <h3 class="detail-name">${esc(entry.food.name)}</h3>
        <p class="detail-meta">${esc(servingText(entry.food))} = ${fmtInt(entry.food.kcal)} kcal</p>
      </div>
      <div id="entryPortion"></div>
      <label class="field" style="margin-top:16px">Meal
        <select id="entryMeal">${MEALS.map((m) => `<option value="${m.id}" ${m.id === entry.meal ? 'selected' : ''}>${m.name}</option>`).join('')}</select>
      </label>
      <div class="detail-actions">
        <div class="row">
          <button class="btn secondary" id="entryDelete"><svg class="ic"><use href="#i-trash"/></svg>Remove</button>
          <button class="btn primary" id="entrySave"><svg class="ic"><use href="#i-check"/></svg>Save</button>
        </div>
      </div>`;
    let pick = { amount: entry.amount, unit: entry.unit };
    portionEditor($('#entryPortion'), entry.food, pick, (v) => { pick = v; });
    $('#entrySave').addEventListener('click', () => {
      if (!(pick.amount > 0)) { toast('Enter an amount above zero'); return; }
      entry.amount = pick.amount;
      entry.unit = pick.unit;
      entry.meal = $('#entryMeal').value;
      save(); renderAll(); entryDialog.close();
    });
    $('#entryDelete').addEventListener('click', () => {
      state.days[current] = list.filter((e) => e.id !== id);
      if (!state.days[current].length) delete state.days[current];
      save(); renderAll(); entryDialog.close();
      toast('Removed');
    });
    openDialog(entryDialog);
  }

  // =========================================================
  // Targets
  // =========================================================
  const targetsDialog = $('#targetsDialog');
  const tForm = $('#targetsForm');
  function openTargets() {
    const t = state.targets;
    ['kcal', 'p', 'c', 'f'].forEach((k) => { tForm.elements[k].value = t[k]; });
    updateTargetCheck();
    openDialog(targetsDialog);
  }
  function readTargets() {
    const v = (k) => Math.max(0, Math.round(parseFloat(tForm.elements[k].value) || 0));
    return { kcal: v('kcal'), p: v('p'), c: v('c'), f: v('f') };
  }
  function updateTargetCheck() {
    const t = readTargets();
    const est = t.p * 4 + t.c * 4 + t.f * 9;
    $('#targetSplit').innerHTML = splitBar(t.p, t.c, t.f);
    const box = $('#targetCheck');
    const diff = est - t.kcal;
    if (!est) { box.innerHTML = 'Enter grams for each macro to see how they add up.'; return; }
    if (Math.abs(diff) <= Math.max(25, t.kcal * 0.02)) {
      box.innerHTML = `<span>Your macros add up to <b>${fmtInt(est)} kcal</b>, which matches your calorie target.</span>`;
    } else {
      box.innerHTML = `<span>Your macros add up to <b>${fmtInt(est)} kcal</b>, ${fmtInt(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'} than your calorie target.</span>
        <button type="button" class="btn secondary sm" id="matchKcal">Use ${fmtInt(est)} kcal</button>`;
      $('#matchKcal').addEventListener('click', () => { tForm.elements.kcal.value = est; updateTargetCheck(); });
    }
  }
  tForm.addEventListener('input', updateTargetCheck);
  tForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const t = readTargets();
    if (!t.kcal) { tForm.elements.kcal.classList.add('invalid'); return; }
    state.targets = t;
    save(); renderAll(); targetsDialog.close();
    toast('Targets saved');
  });
  $('#targetsBtn').addEventListener('click', openTargets);

  // =========================================================
  // Settings
  // =========================================================
  const settingsDialog = $('#settingsDialog');
  function renderMyFoods() {
    $('#myFoodsCount').textContent = state.myFoods.length ? `${state.myFoods.length} saved` : '';
    $('#myFoodsList').innerHTML = state.myFoods.length
      ? state.myFoods.map((f) => `<div class="my-row">
          <span><span class="food-name">${esc(f.name)}</span><span class="food-sub"><span>${esc(f.serving)}</span>${macroLine(f)}</span></span>
          <span class="food-kcal">${fmtInt(f.kcal)}<small>kcal</small></span>
          <button class="icon-btn" data-del-food="${esc(f.id)}" aria-label="Delete ${esc(f.name)}"><svg class="ic"><use href="#i-trash"/></svg></button>
        </div>`).join('')
      : `<p class="hint">Foods you scan, create or find online show up here.</p>`;
  }
  $('#myFoodsList').addEventListener('click', (e) => {
    const b = e.target.closest('[data-del-food]');
    if (!b) return;
    const f = state.myFoods.find((x) => x.id === b.dataset.delFood);
    if (!f || !confirm(`Delete “${f.name}” from My foods? Entries you already logged stay.`)) return;
    state.myFoods = state.myFoods.filter((x) => x.id !== f.id);
    state.recent = state.recent.filter((x) => x.id !== f.id);
    save(); renderMyFoods();
  });
  $('#settingsBtn').addEventListener('click', () => { renderMyFoods(); applyTheme(); openDialog(settingsDialog); });
  $('#themeSeg').addEventListener('click', (e) => {
    const b = e.target.closest('[data-theme-opt]');
    if (!b) return;
    state.theme = b.dataset.themeOpt;
    save(); applyTheme();
  });
  $('#exportBtn').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `macro-tracker-backup-${todayKey()}.json`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  });
  $('#importBtn').addEventListener('click', () => $('#importFile').click());
  $('#importFile').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (!data || typeof data !== 'object' || !data.days || !data.targets) throw new Error('bad');
      if (!confirm('Replace everything in this browser with the backup?')) return;
      const d = defaults();
      state = Object.assign(d, data, { targets: Object.assign(d.targets, data.targets) });
      save(); applyTheme(); renderAll(); renderMyFoods();
      toast('Backup restored');
    } catch (err) {
      toast('That file isn’t a Macro Tracker backup');
    }
  });
  $('#resetBtn').addEventListener('click', () => {
    if (!confirm('Erase all logged food, targets and saved foods from this browser? This can’t be undone.')) return;
    state = defaults();
    save(); applyTheme(); renderAll(); renderMyFoods();
    toast('All data erased');
  });

  // ---------- Keyboard shortcuts ----------
  document.addEventListener('keydown', (e) => {
    if (document.querySelector('dialog[open]')) return;
    if (e.target.matches('input, select, textarea')) return;
    if (e.key === 'ArrowLeft') { current = addDays(current, -1); renderAll(); }
    else if (e.key === 'ArrowRight') { current = addDays(current, 1); renderAll(); }
    else if (e.key === 'a' || e.key === '/') { e.preventDefault(); openAdd(current === todayKey() ? defaultMeal() : 'breakfast'); }
  });

  // Roll over to the new day if the app stays open past midnight
  let lastToday = todayKey();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    const t = todayKey();
    if (t !== lastToday) { if (current === lastToday) current = t; lastToday = t; renderAll(); }
  });

  // ---------- Start ----------
  applyTheme();
  renderAll();
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
