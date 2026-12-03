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
  const r1 = (n) => Math.round(n * 10) / 10;
  const fmtInt = (n) => Math.round(n).toLocaleString();
  const fmtG = (n) => {
    const r = r1(n);
    return r >= 10 || Number.isInteger(r) ? String(Math.round(r)) : r.toFixed(1);
  };
  const fmtAmt = (n) => String(Math.round(n * 100) / 100);
  const fmt1 = (n) => (Math.round(n * 10) / 10).toFixed(1);
  const OZ = 28.3495;
  const KG_PER_LB = 0.45359237;
  const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  const MEALS = [
    { id: 'breakfast', name: 'Breakfast' },
    { id: 'lunch', name: 'Lunch' },
    { id: 'dinner', name: 'Dinner' },
    { id: 'snacks', name: 'Snacks' }
  ];
  const mealName = (id) => (MEALS.find((m) => m.id === id) || MEALS[3]).name;
  const mealOptions = (sel) => MEALS.map((m) => `<option value="${m.id}" ${m.id === sel ? 'selected' : ''}>${m.name}</option>`).join('');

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
  const DEFAULT_TARGETS = { kcal: 2000, p: 130, c: 215, f: 68 };
  const defaults = () => ({
    version: 2,
    targets: Object.assign({}, DEFAULT_TARGETS),      // training day (or every day when not split)
    restTargets: Object.assign({}, DEFAULT_TARGETS),
    splitTargets: false,
    trainDays: [1, 2, 3, 4, 5],                          // 0 = Sunday
    dayTypes: {},                                        // per-date overrides: 'train' | 'rest'
    days: {},
    myFoods: [],
    recent: [],
    favorites: [],                                       // food ids
    lastPortion: {},                                     // food id -> { amount, unit }
    weights: {},                                         // date -> pounds
    weightUnit: 'lb',
    theme: 'system'
  });
  function normalize(s) {
    const d = defaults();
    const o = Object.assign(d, s || {});
    o.targets = Object.assign({}, DEFAULT_TARGETS, s && s.targets);
    o.restTargets = Object.assign({}, o.targets, s && s.restTargets);
    ['days', 'dayTypes', 'lastPortion', 'weights'].forEach((k) => {
      if (!o[k] || typeof o[k] !== 'object' || Array.isArray(o[k])) o[k] = {};
    });
    ['myFoods', 'recent', 'favorites', 'trainDays'].forEach((k) => { if (!Array.isArray(o[k])) o[k] = defaults()[k]; });
    if (o.weightUnit !== 'kg') o.weightUnit = 'lb';
    return o;
  }
  function load() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (raw) return normalize(JSON.parse(raw));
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
  const shortDate = (k) => fromKey(k).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

  // ---------- Targets by day type ----------
  const scheduledType = (k) => (state.trainDays.includes(fromKey(k).getDay()) ? 'train' : 'rest');
  const dayType = (k) => state.dayTypes[k] || scheduledType(k);
  const targetsFor = (k) => (state.splitTargets && dayType(k) === 'rest' ? state.restTargets : state.targets);

  // ---------- Nutrition math ----------
  function factor(food, amount, unit) {
    if (unit === 'g') return food.grams ? amount / food.grams : 0;
    if (unit === 'oz') return food.grams ? (amount * OZ) / food.grams : 0;
    return amount;
  }
  function nutr(food, amount, unit) {
    const k = factor(food, amount, unit);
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
  const autoMeal = () => (current === todayKey() ? defaultMeal() : 'breakfast');

  // ---------- Foods: lookup, storage ----------
  // full = keep a recipe's ingredient list (only My foods keep it; log entries store totals)
  function cleanFood(food, full) {
    const out = {
      id: food.id, name: food.name, cat: food.cat, serving: food.serving, grams: food.grams || 0,
      kcal: food.kcal, p: food.p, c: food.c, f: food.f, fib: food.fib || 0, src: food.src, barcode: food.barcode || ''
    };
    if (food.kind === 'recipe') {
      out.kind = 'recipe';
      out.portions = food.portions || 1;
      out.batchGrams = food.batchGrams || 0;
      if (full) out.items = (food.items || []).map((it) => ({ food: cleanFood(it.food, false), amount: it.amount, unit: it.unit }));
    }
    return out;
  }
  const isFav = (id) => state.favorites.includes(id);
  function findFood(id) {
    return state.myFoods.find((f) => f.id === id)
      || BUILTIN.find((f) => f.id === id)
      || add.online.find((f) => f.id === id)
      || state.recent.find((f) => f.id === id);
  }
  function portionFor(food) {
    const lp = state.lastPortion[food.id];
    if (lp && lp.amount > 0 && (lp.unit === 'serving' || food.grams > 0)) return { amount: lp.amount, unit: lp.unit };
    return { amount: 1, unit: 'serving' };
  }
  function saveMyFood(food) {
    const existing = food.barcode && state.myFoods.find((m) => m.barcode && m.barcode === food.barcode);
    if (existing) return existing;
    const mine = Object.assign(cleanFood(food, true), { id: 'my:' + uid(), src: 'my', cat: 'My foods' });
    state.myFoods.unshift(mine);
    save();
    return mine;
  }
  function replaceMyFood(food, updatePast) {
    const i = state.myFoods.findIndex((f) => f.id === food.id);
    if (i >= 0) state.myFoods[i] = food; else state.myFoods.unshift(food);
    state.recent = state.recent.map((r) => (r.id === food.id ? cleanFood(food) : r));
    let changed = 0;
    if (updatePast) {
      Object.values(state.days).forEach((list) => list.forEach((e) => {
        if (e.food.id === food.id) {
          e.food = cleanFood(food);
          if (e.unit !== 'serving' && !food.grams) e.unit = 'serving';
          changed++;
        }
      }));
    }
    save();
    return changed;
  }
  function deleteMyFood(id) {
    state.myFoods = state.myFoods.filter((x) => x.id !== id);
    state.recent = state.recent.filter((x) => x.id !== id);
    state.favorites = state.favorites.filter((x) => x !== id);
    save();
  }
  function toggleFav(id) {
    state.favorites = isFav(id) ? state.favorites.filter((x) => x !== id) : [id, ...state.favorites];
    save();
    return isFav(id);
  }

  function addEntry(food, amount, unit, meal, opts = {}) {
    const day = current;
    const entry = { id: uid(), food: cleanFood(food), amount, unit, meal };
    (state.days[day] = state.days[day] || []).push(entry);
    state.recent = [cleanFood(food), ...state.recent.filter((r) => r.id !== food.id)].slice(0, 30);
    state.lastPortion[food.id] = { amount, unit };
    save();
    renderAll();
    const name = food.name.length > 28 ? food.name.slice(0, 26) + '…' : food.name;
    toast(`Added ${name} to ${mealName(meal)}`, opts.undo ? {
      label: 'Undo',
      fn: () => {
        state.days[day] = dayEntries(day).filter((e) => e.id !== entry.id);
        if (!state.days[day].length) delete state.days[day];
        save(); renderAll();
      }
    } : null);
    return entry;
  }

  // ---------- Toast ----------
  let toastTimer;
  function toast(msg, action) {
    const t = $('#toast');
    t.textContent = '';
    const span = document.createElement('span');
    span.textContent = msg;
    t.appendChild(span);
    t.classList.toggle('has-action', !!action);
    if (action) {
      const b = document.createElement('button');
      b.className = 'toast-btn';
      b.textContent = action.label;
      b.addEventListener('click', () => { action.fn(); t.classList.remove('show'); });
      t.appendChild(b);
    }
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), action ? 5000 : 2600);
  }

  // ---------- Theme / units ----------
  function applyTheme() {
    const root = document.documentElement;
    if (state.theme === 'light' || state.theme === 'dark') root.setAttribute('data-theme', state.theme);
    else root.removeAttribute('data-theme');
    $$('#themeSeg [data-theme-opt]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.themeOpt === state.theme)));
    $$('#unitSeg [data-unit]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.unit === state.weightUnit)));
  }
  const toUnit = (lb) => (state.weightUnit === 'kg' ? lb * KG_PER_LB : lb);
  const fromUnit = (v) => (state.weightUnit === 'kg' ? v / KG_PER_LB : v);

  // =========================================================
  // Rendering
  // =========================================================
  function renderHeader() {
    $('#dateMain').textContent = dayTitle(current);
    $('#dateSub').textContent = daySub(current);
    $('#todayBtn').hidden = current === todayKey();
    $('#mealsTitle').textContent = current === todayKey() ? 'Today’s log' : daySub(current);
    const empty = dayEntries(current).length === 0;
    $('#copyPrevBtn').hidden = !(empty && dayEntries(addDays(current, -1)).length);
  }

  const RING_C = 2 * Math.PI * 86;
  function renderSummary() {
    const seg = $('#dayTypeSeg');
    seg.hidden = !state.splitTargets;
    if (state.splitTargets) {
      const dt = dayType(current);
      $$('[data-daytype]', seg).forEach((b) => b.setAttribute('aria-checked', String(b.dataset.daytype === dt)));
    }
    const t = targetsFor(current);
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

    $('#macroMeters').innerHTML = [['p', 'Protein'], ['c', 'Carbs'], ['f', 'Fat']].map(([k, name]) => {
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
    }).join('');
  }

  // ----- Quick add (favorites, or recent foods until you star some) -----
  let quickMealChoice = null;
  function renderQuick() {
    const favs = state.favorites.map(findFood).filter(Boolean);
    const recentMode = !favs.length;
    const list = recentMode
      ? state.recent.map((r) => findFood(r.id) || r).slice(0, 4)
      : favs;
    $('#quickTitle').textContent = recentMode ? 'Log again' : 'Quick add';
    const sel = $('#quickMeal');
    if (!sel.options.length) sel.innerHTML = mealOptions();
    sel.value = quickMealChoice || autoMeal();
    sel.closest('.meal-pick').hidden = !list.length;
    if (!list.length) {
      $('#quickList').innerHTML = `<p class="quick-empty">Tap the star on any food to pin it here, then log it in one tap.</p>`;
      return;
    }
    $('#quickList').innerHTML = list.map((f) => {
      const p = portionFor(f);
      const n = nutr(f, p.amount, p.unit);
      return `<button class="quick-row" data-quick="${esc(f.id)}" aria-label="Add ${esc(f.name)}, ${esc(amountLabel({ food: f, amount: p.amount, unit: p.unit }))}">
        <span style="min-width:0">
          <span class="food-name">${esc(f.name)}</span>
          <span class="food-sub"><span>${esc(amountLabel({ food: f, amount: p.amount, unit: p.unit }))}</span><span>${fmtInt(n.kcal)} kcal · P ${fmtG(n.p)}g</span></span>
        </span>
        <span class="quick-plus" aria-hidden="true"><svg class="ic"><use href="#i-plus"/></svg></span>
      </button>`;
    }).join('') + (recentMode ? `<p class="quick-hint">Tap the star on a food to pin your favorites here.</p>` : '');
  }
  $('#quickMeal').addEventListener('change', (e) => { quickMealChoice = e.target.value; });
  $('#quickList').addEventListener('click', (e) => {
    const b = e.target.closest('[data-quick]');
    if (!b) return;
    const food = findFood(b.dataset.quick);
    if (!food) return;
    const p = portionFor(food);
    addEntry(food, p.amount, p.unit, $('#quickMeal').value, { undo: true });
  });

  function renderMeals() {
    const entries = dayEntries(current);
    const prevKey = addDays(current, -1);
    const prevLabel = current === todayKey() ? 'yesterday' : 'the day before';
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
      const prevCount = dayEntries(prevKey).filter((e) => e.meal === m.id).length;
      const empty = `<p class="meal-empty">Nothing logged yet.${prevCount ? `<button class="link-btn" data-copy-meal="${m.id}">Copy ${prevLabel}’s ${m.name.toLowerCase()} (${prevCount})</button>` : ''}</p>`;
      return `<article class="card meal">
        <header class="meal-head">
          <div>
            <h2 class="meal-name">${m.name}</h2>
            ${list.length ? `<div class="meal-macros">${macroLine(sum)}</div>` : ''}
          </div>
          <div class="meal-right">
            ${list.length ? `<span class="meal-kcal">${fmtInt(sum.kcal)} <small>kcal</small></span>` : ''}
            ${list.length ? `<button class="icon-btn meal-save" data-save-meal="${m.id}" aria-label="Save ${m.name.toLowerCase()} as a meal" title="Save as a meal"><svg class="ic"><use href="#i-bookmark"/></svg></button>` : ''}
            <button class="add-mini" data-add="${m.id}" aria-label="Add food to ${m.name}"><svg class="ic"><use href="#i-plus"/></svg></button>
          </div>
        </header>
        ${list.length ? `<ul class="entries">${items}</ul>` : empty}
      </article>`;
    }).join('');
  }

  function renderWeek() {
    const box = $('#weekChart');
    const days = Array.from({ length: 7 }, (_, i) => addDays(current, i - 6));
    const sums = days.map((k) => total(dayEntries(k)));
    const vals = sums.map((s) => s.kcal);
    const tgts = days.map((k) => targetsFor(k).kcal || 0);
    const sameTarget = tgts.every((t) => t === tgts[0]);
    const logged = vals.filter((v) => v > 0);
    $('#weekAvg').textContent = logged.length ? `avg ${fmtInt(logged.reduce((a, b) => a + b, 0) / logged.length)} kcal` : '';

    const W = 336, H = 156, top = 22, bottom = 24, ch = H - top - bottom;
    const max = Math.max(Math.max(...tgts) * 1.15, ...vals, 100);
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
      const tick = !sameTarget && tgts[i] > 0 ? `<line class="wk-target" x1="${i * slot + 4}" x2="${(i + 1) * slot - 4}" y1="${y(tgts[i])}" y2="${y(tgts[i])}"/>` : '';
      return `<g class="wk-col" data-i="${i}">
        ${path ? `<path class="wk-bar ${sel ? 'sel' : ''}" d="${path}"/>` : ''}
        ${tick}
        ${sel && v > 0 ? `<text class="wk-value" x="${x + bw / 2}" y="${Math.min(by, tgts[i] ? y(tgts[i]) : by) - 6}" text-anchor="middle">${fmtInt(v)}</text>` : ''}
        <text class="wk-label ${sel ? 'sel' : ''}" x="${x + bw / 2}" y="${H - 6}" text-anchor="middle">${label}</text>
        <rect class="wk-hit" x="${i * slot}" y="0" width="${slot}" height="${H}"/>
      </g>`;
    }).join('');
    const T = tgts[0];
    const table = `<table class="visually-hidden"><caption>Calories by day</caption><tr><th>Day</th><th>Calories</th><th>Target</th></tr>${days.map((k, i) => `<tr><td>${daySub(k)}</td><td>${fmtInt(vals[i])}</td><td>${fmtInt(tgts[i])}</td></tr>`).join('')}</table>`;
    box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Bar chart of calories for the last 7 days with target markers">
        <line class="wk-base" x1="0" x2="${W}" y1="${top + ch}" y2="${top + ch}"/>
        ${bars}
        ${sameTarget && T > 0 ? `<line class="wk-target" x1="0" x2="${W}" y1="${y(T)}" y2="${y(T)}"/>` : ''}
      </svg>${table}<div class="chart-tip" hidden></div>`;

    const tip = $('.chart-tip', box);
    const svg = $('svg', box);
    $$('.wk-col', box).forEach((g) => {
      const i = +g.dataset.i;
      g.addEventListener('pointerenter', () => {
        const s = sums[i];
        tip.innerHTML = `${esc(daySub(days[i]))} · <b>${fmtInt(s.kcal)}</b> / ${fmtInt(tgts[i])} kcal${s.kcal ? ` · P ${fmtG(s.p)} g` : ''}`;
        const scale = svg.getBoundingClientRect().width / W;
        tip.style.left = `${(i * slot + slot / 2) * scale}px`;
        tip.style.top = `${Math.min(y(vals[i]), y(tgts[i] || 0)) * scale}px`;
        tip.hidden = false;
      });
      g.addEventListener('pointerleave', () => { tip.hidden = true; });
      g.addEventListener('click', () => { current = days[i]; renderAll(); });
    });
  }

  // ----- Weight -----
  let weightRange = 30;
  function weightSeries(endKey, days) {
    const start = addDays(endKey, -(days - 1));
    const keys = Object.keys(state.weights).filter((k) => k >= start && k <= endKey).sort();
    // Trend = average of every weigh-in in the 7 days ending on that day
    return keys.map((k) => {
      const from = addDays(k, -6);
      const win = Object.keys(state.weights).filter((d) => d >= from && d <= k).map((d) => state.weights[d]);
      return { k, w: state.weights[k], t: win.reduce((a, b) => a + b, 0) / win.length };
    });
  }
  function trendAt(k) {
    const from = addDays(k, -6);
    const win = Object.keys(state.weights).filter((d) => d >= from && d <= k).map((d) => state.weights[d]);
    return win.length ? win.reduce((a, b) => a + b, 0) / win.length : null;
  }
  function renderWeight() {
    const unit = state.weightUnit;
    $$('#weightRange [data-range]').forEach((b) => b.setAttribute('aria-checked', String(+b.dataset.range === weightRange)));
    $('#weightUnitLabel').textContent = unit;
    $('#weightLabel').textContent = current === todayKey() ? 'Today’s weight' : `Weight on ${shortDate(current)}`;
    const have = state.weights[current];
    const input = $('#weightInput');
    if (document.activeElement !== input) input.value = have != null ? fmt1(toUnit(have)) : '';
    input.placeholder = unit === 'kg' ? 'e.g. 65.8' : 'e.g. 145.2';
    $('#weightSave').textContent = have != null ? 'Update' : 'Save';
    $('#weightRemove').hidden = have == null;

    // Stats: latest weigh-in on or before the selected day, its 7-day average, and change vs a week earlier
    const allKeys = Object.keys(state.weights).filter((k) => k <= current).sort();
    const stats = $('#weightStats');
    if (!allKeys.length) {
      stats.innerHTML = '';
      stats.hidden = true;
    } else {
      stats.hidden = false;
      const lastK = allKeys[allKeys.length - 1];
      const tNow = trendAt(lastK);
      const tPrev = trendAt(addDays(lastK, -7));
      const delta = tPrev != null && tNow != null ? toUnit(tNow) - toUnit(tPrev) : null;
      const deltaTxt = delta == null ? '–' : `${delta > 0 ? '+' : delta < 0 ? '−' : ''}${fmt1(Math.abs(delta))}`;
      stats.innerHTML = `
        <div><dt>Latest${lastK === current ? '' : ` · ${shortDate(lastK)}`}</dt><dd>${fmt1(toUnit(state.weights[lastK]))}<small>${unit}</small></dd></div>
        <div><dt>7-day avg</dt><dd>${fmt1(toUnit(tNow))}<small>${unit}</small></dd></div>
        <div><dt>vs. last week</dt><dd>${deltaTxt}${delta == null ? '' : `<small>${unit}</small>`}</dd></div>`;
    }

    const pts = weightSeries(current, weightRange);
    const box = $('#weightChart');
    if (pts.length < 2) {
      box.innerHTML = `<p class="weight-empty">${pts.length ? 'One more weigh-in and your trend line shows up here.' : 'Weigh in a few mornings a week to see your trend.'}</p>`;
      return;
    }
    const W = 336, H = 140, left = 34, right = 8, top = 8, bottom = 20;
    const start = addDays(current, -(weightRange - 1));
    const dayIdx = (k) => Math.round((fromKey(k) - fromKey(start)) / 86400000);
    const xs = (k) => left + (dayIdx(k) / (weightRange - 1)) * (W - left - right);
    const vals = pts.flatMap((p) => [toUnit(p.w), toUnit(p.t)]);
    let lo = Math.min(...vals), hi = Math.max(...vals);
    const padV = Math.max(0.5, (hi - lo) * 0.15);
    lo -= padV; hi += padV;
    const ys = (v) => top + (1 - (v - lo) / (hi - lo)) * (H - top - bottom);
    const ticks = [lo + (hi - lo) * 0.2, (lo + hi) / 2, lo + (hi - lo) * 0.8];
    const grid = ticks.map((v) => `<line class="wt-grid" x1="${left}" x2="${W - right}" y1="${ys(v)}" y2="${ys(v)}"/><text class="wt-axis" x="${left - 6}" y="${ys(v) + 3}" text-anchor="end">${fmt1(v)}</text>`).join('');
    const dots = pts.map((p) => `<circle class="wt-dot" cx="${xs(p.k)}" cy="${ys(toUnit(p.w))}" r="3"/>`).join('');
    const line = pts.map((p, i) => `${i ? 'L' : 'M'}${xs(p.k).toFixed(1)},${ys(toUnit(p.t)).toFixed(1)}`).join(' ');
    const last = pts[pts.length - 1];
    box.innerHTML = `
      <div class="wt-legend"><span><i class="wt-key-dot"></i>Daily weigh-in</span><span><i class="wt-key-line"></i>7-day average</span></div>
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Weight over the last ${weightRange} days with a 7-day average trend line">
        ${grid}
        <text class="wt-axis" x="${left}" y="${H - 4}">${esc(shortDate(start))}</text>
        <text class="wt-axis" x="${W - right}" y="${H - 4}" text-anchor="end">${esc(shortDate(current))}</text>
        ${dots}
        <path class="wt-trend" d="${line}"/>
        <circle class="wt-end" cx="${xs(last.k)}" cy="${ys(toUnit(last.t))}" r="4.5"/>
        <line class="wt-cross" x1="0" x2="0" y1="${top}" y2="${H - bottom}" visibility="hidden"/>
        <rect class="wt-hit" x="${left}" y="0" width="${W - left - right}" height="${H}"/>
      </svg>
      <table class="visually-hidden"><caption>Weigh-ins</caption><tr><th>Date</th><th>Weight</th><th>7-day average</th></tr>${pts.map((p) => `<tr><td>${shortDate(p.k)}</td><td>${fmt1(toUnit(p.w))} ${unit}</td><td>${fmt1(toUnit(p.t))} ${unit}</td></tr>`).join('')}</table>
      <div class="chart-tip" hidden></div>`;
    const svg = $('svg', box), tip = $('.chart-tip', box), cross = $('.wt-cross', box);
    $('.wt-hit', box).addEventListener('pointermove', (e) => {
      const rect = svg.getBoundingClientRect();
      const scale = rect.width / W;
      const x = (e.clientX - rect.left) / scale;
      let best = pts[0];
      pts.forEach((p) => { if (Math.abs(xs(p.k) - x) < Math.abs(xs(best.k) - x)) best = p; });
      const px = xs(best.k);
      cross.setAttribute('x1', px); cross.setAttribute('x2', px); cross.setAttribute('visibility', 'visible');
      tip.innerHTML = `${esc(shortDate(best.k))} · <b>${fmt1(toUnit(best.w))} ${unit}</b> · avg ${fmt1(toUnit(best.t))}`;
      tip.style.left = `${px * scale}px`;
      tip.style.top = `${Math.min(ys(toUnit(best.w)), ys(toUnit(best.t))) * scale}px`;
      tip.hidden = false;
    });
    $('.wt-hit', box).addEventListener('pointerleave', () => { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); });
  }
  $('#weightRange').addEventListener('click', (e) => {
    const b = e.target.closest('[data-range]');
    if (b) { weightRange = +b.dataset.range; renderWeight(); }
  });
  $('#weightForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = parseFloat($('#weightInput').value);
    const lo = state.weightUnit === 'kg' ? 20 : 45, hi = state.weightUnit === 'kg' ? 400 : 880;
    if (!(v >= lo && v <= hi)) { toast(`Enter a weight between ${lo} and ${hi} ${state.weightUnit}`); return; }
    state.weights[current] = Math.round(fromUnit(v) * 100) / 100;
    save();
    $('#weightInput').blur();
    renderWeight();
    toast(`Weight saved for ${current === todayKey() ? 'today' : shortDate(current)}`);
  });
  $('#weightRemove').addEventListener('click', () => {
    delete state.weights[current];
    save(); renderWeight();
    toast('Weigh-in removed');
  });

  function renderAll() {
    renderHeader();
    renderSummary();
    renderQuick();
    renderMeals();
    renderWeight();
    renderWeek();
  }

  // =========================================================
  // Day navigation + day type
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
  $('#dayTypeSeg').addEventListener('click', (e) => {
    const b = e.target.closest('[data-daytype]');
    if (!b) return;
    if (b.dataset.daytype === scheduledType(current)) delete state.dayTypes[current];
    else state.dayTypes[current] = b.dataset.daytype;
    save(); renderAll();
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
  addMeal.innerHTML = mealOptions();
  const add = { tab: 'search', filter: 'all', online: [], onlineFor: '', abort: null, prevTab: 'search' };

  function openAdd(meal) {
    addMeal.value = meal || autoMeal();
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
    $$('#addTabs [data-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
    $$('#addBody [data-panel]').forEach((p) => { p.hidden = p.dataset.panel !== tab; });
    $('#addBody').scrollTop = 0;
    if (tab !== 'scan') stopCamera();
  }
  $$('#addTabs [data-tab]').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));
  $('#detailBack').addEventListener('click', () => { showTab(add.prevTab || 'search'); if (add.prevTab === 'search') renderResults(); });

  // ----- Search -----
  function renderChips() {
    const chips = [['all', 'All'], ['fav', 'Favorites'], ['meals', 'My meals'], ['mine', 'My foods'], ['recent', 'Recent'], ...CATEGORIES.map((c) => [c, c])];
    $('#foodChips').innerHTML = chips.map(([v, l]) => `<button class="chip" data-filter="${esc(v)}" aria-pressed="${v === add.filter}">${esc(l)}</button>`).join('');
  }
  $('#foodChips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-filter]');
    if (!b) return;
    add.filter = b.dataset.filter;
    renderChips();
    renderResults();
  });

  function score(food, q, tokens) {
    const name = food.name.toLowerCase();
    const hay = `${name} ${(food.aliases || '').toLowerCase()} ${(food.cat || '').toLowerCase()}`;
    for (const t of tokens) if (!hay.includes(t)) return -1;
    let s = 10;
    if (name.startsWith(q)) s = 0;
    else if (name.split(/[\s,(/-]+/).some((w) => w.startsWith(tokens[0]))) s = 2;
    else if (name.includes(q)) s = 4;
    if (food.src === 'my') s -= 1;
    if (isFav(food.id)) s -= 1;
    return s + name.length / 200;
  }
  function searchFoods(pool, q) {
    const tokens = q.split(/\s+/).filter(Boolean);
    return pool
      .map((f) => [f, score(f, q, tokens)])
      .filter(([, s]) => s >= 0)
      .sort((a, b) => a[1] - b[1])
      .map(([f]) => f);
  }

  function foodRow(f, attr = 'data-food') {
    const tag = f.kind === 'recipe' ? '<span class="tag meal">Meal</span>'
      : f.src === 'my' ? '<span class="tag mine">My food</span>'
      : f.src === 'off' ? '<span class="tag">Online</span>' : '';
    const star = isFav(f.id) ? '<span class="tag fav" aria-label="Favorite"><svg class="ic"><use href="#i-star"/></svg></span>' : '';
    return `<button class="food-row" ${attr}="${esc(f.id)}">
      <span>
        <span class="food-name">${esc(f.name)}${star}${tag}</span>
        <span class="food-sub"><span>${esc(servingText(f))}</span>${macroLine(f)}</span>
      </span>
      <span class="food-kcal">${fmtInt(f.kcal)}<small>kcal</small></span>
    </button>`;
  }

  function renderResults() {
    const q = $('#foodSearch').value.trim().toLowerCase();
    const favFoods = state.favorites.map(findFood).filter(Boolean);
    const recipes = state.myFoods.filter((f) => f.kind === 'recipe');
    const pools = {
      all: [...state.myFoods, ...BUILTIN],
      fav: favFoods,
      meals: recipes,
      mine: state.myFoods,
      recent: state.recent
    };
    const pool = pools[add.filter] || BUILTIN.filter((f) => f.cat === add.filter);
    const emptyMsg = {
      fav: ['No favorites yet', 'Open any food and tap the star to pin it.'],
      meals: ['No saved meals yet', 'Use Create → Build, or the bookmark on a logged meal.'],
      mine: ['No saved foods yet', 'Foods you scan, create or find online are saved here.'],
      recent: ['Nothing recent', 'Foods you add will show up here.']
    };

    let html = '';
    if (!q) {
      if (add.filter === 'all') {
        if (favFoods.length) html += `<div class="list-label">Favorites</div>` + favFoods.slice(0, 8).map((f) => foodRow(f)).join('');
        const recent = state.recent.filter((r) => !isFav(r.id)).slice(0, 6);
        if (recent.length) html += `<div class="list-label">Recent</div>` + recent.map((f) => foodRow(f)).join('');
        if (recipes.length) html += `<div class="list-label">My meals</div>` + recipes.slice(0, 6).map((f) => foodRow(f)).join('');
        html += `<div class="list-label">All foods · ${BUILTIN.length}</div>` + BUILTIN.slice().sort((a, b) => a.name.localeCompare(b.name)).map((f) => foodRow(f)).join('');
      } else if (!pool.length) {
        const [t, d] = emptyMsg[add.filter] || ['Nothing here', ''];
        html = `<div class="empty-state"><strong>${t}</strong>${d}</div>`;
      } else {
        html = pool.slice().sort((a, b) => (add.filter === 'recent' || add.filter === 'fav' ? 0 : a.name.localeCompare(b.name))).map((f) => foodRow(f)).join('');
      }
    } else {
      const ranked = searchFoods(pool, q).slice(0, 80);
      html = ranked.length
        ? ranked.map((f) => foodRow(f)).join('')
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
      clearTimeout(searchTimer);
      renderResults();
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
        ? `<div class="list-label">Online results · ${foods.length}</div>` + foods.map((f) => foodRow(f)).join('')
        : `<div class="empty-state"><strong>Nothing online for “${esc(qRaw)}”</strong>Try fewer words, or scan the label instead.</div>`;
    } catch (err) {
      if (err.name === 'AbortError') return;
      box.innerHTML = `<div class="empty-state"><strong>Online search didn’t work</strong>${esc(err.message)}</div>`;
    }
  });

  // ----- Portion editor (shared by add + edit) -----
  function unitOptions(food, short) {
    const opts = [['serving', short ? 'servings' : `serving (${food.serving})`]];
    if (food.grams > 0) opts.push(['g', 'grams'], ['oz', 'ounces']);
    return opts;
  }
  const unitSelectHTML = (food, sel, short) => unitOptions(food, short).map(([v, l]) => `<option value="${v}" ${v === sel ? 'selected' : ''}>${esc(l)}</option>`).join('');
  function convertAmount(food, amount, from, to) {
    if (from === to || !food.grams) return amount;
    const grams = from === 'g' ? amount : from === 'oz' ? amount * OZ : amount * food.grams;
    const out = to === 'g' ? grams : to === 'oz' ? grams / OZ : grams / food.grams;
    return to === 'g' ? Math.round(out) : Math.round(out * 100) / 100;
  }
  const stepFor = (unit) => (unit === 'g' ? 10 : unit === 'oz' ? 0.5 : 0.25);

  function nutriTiles(n) {
    return `
      <div class="nutri"><b>${fmtInt(n.kcal)}</b><span>kcal</span></div>
      <div class="nutri"><b>${fmtG(n.p)}<small>g</small></b><span><i class="dot p"></i>protein</span></div>
      <div class="nutri"><b>${fmtG(n.c)}<small>g</small></b><span><i class="dot c"></i>carbs</span></div>
      <div class="nutri"><b>${fmtG(n.f)}<small>g</small></b><span><i class="dot f"></i>fat</span></div>`;
  }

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
          <select>${unitSelectHTML(food, unit)}</select>
        </label>
      </div>
      <div class="nutri-grid" aria-live="polite"></div>
      <div class="split"></div>`;
    const input = $('input', container);
    const sel = $('select', container);
    const grid = $('.nutri-grid', container);
    const split = $('.split', container);
    input.value = fmtAmt(amount);

    function update() {
      const n = nutr(food, amount, unit);
      grid.innerHTML = nutriTiles(n);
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
    if (food.kind === 'recipe') return 'My meal';
    if (food.src === 'my') return 'My food';
    if (food.src === 'off') return 'Open Food Facts';
    return food.cat;
  }
  function ingredientSummary(food) {
    const full = state.myFoods.find((f) => f.id === food.id);
    if (!full || !full.items || !full.items.length) return '';
    const names = full.items.map((it) => it.food.name.split(',')[0]);
    const txt = names.slice(0, 5).join(', ') + (names.length > 5 ? `, +${names.length - 5} more` : '');
    return `<p class="detail-ings">${esc(txt)}</p>`;
  }

  function showDetail(food, fromTab) {
    add.prevTab = fromTab && fromTab !== 'detail' ? fromTab : 'search';
    showTab('detail');
    const box = $('#detailBox');
    let savable = food.src !== 'my' && food.src !== 'db';
    box.innerHTML = `
      <div class="detail-head">
        <div class="detail-title-row">
          <h3 class="detail-name">${esc(food.name)}</h3>
          <button class="icon-btn star-btn" id="favBtn" aria-pressed="${isFav(food.id)}" aria-label="Favorite" title="Pin to Quick add"><svg class="ic"><use href="#i-star"/></svg></button>
        </div>
        <p class="detail-meta">${esc(sourceText(food))} · ${esc(servingText(food))} = ${fmtInt(food.kcal)} kcal</p>
        ${ingredientSummary(food)}
      </div>
      <div id="portionBox"></div>
      ${savable ? `<label class="save-toggle" id="saveMineRow"><input type="checkbox" id="saveMine" checked> Save to My foods for next time</label>` : ''}
      <div class="detail-actions">
        <button class="btn primary block" id="confirmAdd"><svg class="ic"><use href="#i-plus"/></svg><span></span></button>
      </div>`;
    let pick = portionFor(food);
    portionEditor($('#portionBox'), food, pick, (v) => { pick = v; });
    const btnLabel = () => { $('#confirmAdd span').textContent = `Add to ${mealName(addMeal.value)}`; };
    btnLabel();
    addMeal.onchange = btnLabel;
    $('#favBtn').addEventListener('click', (e) => {
      // Online/scanned foods get saved to My foods first so the favorite sticks around
      if (savable) {
        food = saveMyFood(food);
        savable = false;
        const row = $('#saveMineRow');
        if (row) row.remove();
      }
      const on = toggleFav(food.id);
      e.currentTarget.setAttribute('aria-pressed', String(on));
      renderQuick();
      toast(on ? 'Pinned to Quick add' : 'Removed from favorites');
    });
    $('#confirmAdd').addEventListener('click', () => {
      if (!(pick.amount > 0)) { toast('Enter an amount above zero'); return; }
      let stored = food;
      if (savable && $('#saveMine') && $('#saveMine').checked) stored = saveMyFood(food);
      addEntry(stored, pick.amount, pick.unit, addMeal.value, { undo: true });
      addDialog.close();
    });
  }

  // ----- Create (single food) -----
  const createForm = $('#createForm');
  function resetCreateForm() {
    createForm.reset();
    delete createForm.dataset.barcode;
    $$('.field', createForm).forEach((f) => f.classList.remove('filled'));
    $$('input', createForm).forEach((i) => i.classList.remove('invalid'));
    $('#ocrNote').hidden = true;
    $('#createCheck').textContent = '';
  }
  function macroCheckText(form) {
    const v = (n) => parseFloat(form.elements[n].value);
    const kcal = v('kcal'), p = v('p'), c = v('c'), f = v('f');
    if (![kcal, p, c, f].every(Number.isFinite)) return '';
    const est = p * 4 + c * 4 + f * 9;
    const off = kcal > 0 ? Math.abs(est - kcal) / kcal : 0;
    return off > 0.2 && Math.abs(est - kcal) > 25
      ? `<span class="check-warn">Macros add up to about ${fmtInt(est)} kcal, but calories say ${fmtInt(kcal)}. Double-check the numbers.</span>`
      : `Macros add up to about ${fmtInt(est)} kcal. Looks consistent.`;
  }
  createForm.addEventListener('input', (e) => {
    e.target.classList.remove('invalid');
    const fld = e.target.closest('.field');
    if (fld) fld.classList.remove('filled');
    $('#createCheck').innerHTML = macroCheckText(createForm);
  });
  function readFoodForm(form) {
    const el = form.elements;
    let ok = true;
    ['name', 'kcal', 'p', 'c', 'f'].forEach((n) => {
      const bad = n === 'name' ? !el[n].value.trim() : !(parseFloat(el[n].value) >= 0);
      el[n].classList.toggle('invalid', bad);
      if (bad) ok = false;
    });
    if (!ok) { toast('Fill in the name, calories and all three macros'); return null; }
    const num = (n) => Math.max(0, parseFloat(el[n].value) || 0);
    return {
      name: el.name.value.trim(),
      serving: el.serving.value.trim() || '1 serving',
      grams: num('grams'),
      kcal: Math.round(num('kcal')),
      p: num('p'), c: num('c'), f: num('f'), fib: num('fib')
    };
  }
  createForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = readFoodForm(createForm);
    if (!v) return;
    const food = Object.assign({ id: 'my:' + uid(), cat: 'My foods', src: 'my', barcode: createForm.dataset.barcode || '' }, v);
    state.myFoods.unshift(food);
    save();
    toast('Saved to My foods');
    delete createForm.dataset.barcode;
    showDetail(food, 'create');
  });
  function fillCreateForm(v) {
    resetCreateForm();
    const el = createForm.elements;
    const set = (n, val) => {
      if (val === null || val === undefined || val === '') return;
      el[n].value = val;
      el[n].closest('.field').classList.add('filled');
    };
    ['serving', 'grams', 'kcal', 'p', 'c', 'f', 'fib'].forEach((k) => set(k, v[k]));
    $('#createCheck').innerHTML = macroCheckText(createForm);
  }
  $('#newRecipeBtn').addEventListener('click', () => {
    openRecipeBuilder(null, [], {
      onSaved: (food) => showDetail(food, 'create')
    });
  });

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

  // ---------- Open add dialog / meal actions ----------
  $('#addFoodBtn').addEventListener('click', () => openAdd(autoMeal()));
  $('#fab').addEventListener('click', () => openAdd(autoMeal()));
  $('#meals').addEventListener('click', (e) => {
    const a = e.target.closest('[data-add]');
    if (a) { openAdd(a.dataset.add); return; }
    const cp = e.target.closest('[data-copy-meal]');
    if (cp) {
      const meal = cp.dataset.copyMeal;
      const prev = dayEntries(addDays(current, -1)).filter((x) => x.meal === meal);
      const copies = prev.map((x) => Object.assign({}, x, { id: uid() }));
      state.days[current] = [...dayEntries(current), ...copies];
      save(); renderAll();
      toast(`Copied ${copies.length} item${copies.length === 1 ? '' : 's'} to ${mealName(meal)}`, {
        label: 'Undo',
        fn: () => {
          const ids = new Set(copies.map((x) => x.id));
          state.days[current] = dayEntries(current).filter((x) => !ids.has(x.id));
          if (!state.days[current].length) delete state.days[current];
          save(); renderAll();
        }
      });
      return;
    }
    const sm = e.target.closest('[data-save-meal]');
    if (sm) {
      const meal = sm.dataset.saveMeal;
      const items = dayEntries(current).filter((x) => x.meal === meal)
        .map((x) => ({ food: cleanFood(findFood(x.food.id) || x.food), amount: x.amount, unit: x.unit }));
      openRecipeBuilder(null, items, {
        title: `Save ${mealName(meal).toLowerCase()} as a meal`,
        onSaved: (food) => toast(`Saved “${food.name}” to My meals`)
      });
      return;
    }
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
        <div class="detail-title-row">
          <h3 class="detail-name">${esc(entry.food.name)}</h3>
          <button class="icon-btn star-btn" id="entryFav" aria-pressed="${isFav(entry.food.id)}" aria-label="Favorite" title="Pin to Quick add"><svg class="ic"><use href="#i-star"/></svg></button>
        </div>
        <p class="detail-meta">${esc(servingText(entry.food))} = ${fmtInt(entry.food.kcal)} kcal</p>
      </div>
      <div id="entryPortion"></div>
      <label class="field" style="margin-top:16px">Meal
        <select id="entryMeal">${mealOptions(entry.meal)}</select>
      </label>
      <div class="detail-actions">
        <div class="row">
          <button class="btn secondary" id="entryDelete"><svg class="ic"><use href="#i-trash"/></svg>Remove</button>
          <button class="btn primary" id="entrySave"><svg class="ic"><use href="#i-check"/></svg>Save</button>
        </div>
      </div>`;
    let pick = { amount: entry.amount, unit: entry.unit };
    portionEditor($('#entryPortion'), entry.food, pick, (v) => { pick = v; });
    $('#entryFav').addEventListener('click', (e) => {
      const food = findFood(entry.food.id) || entry.food;
      if (!state.myFoods.some((f) => f.id === food.id) && !BUILTIN.some((f) => f.id === food.id)) {
        // An online food that wasn't saved: save it so the favorite can find it later
        const mine = saveMyFood(food);
        entry.food = cleanFood(mine);
      }
      const on = toggleFav(entry.food.id);
      e.currentTarget.setAttribute('aria-pressed', String(on));
      save(); renderQuick();
      toast(on ? 'Pinned to Quick add' : 'Removed from favorites');
    });
    $('#entrySave').addEventListener('click', () => {
      if (!(pick.amount > 0)) { toast('Enter an amount above zero'); return; }
      entry.amount = pick.amount;
      entry.unit = pick.unit;
      entry.meal = $('#entryMeal').value;
      state.lastPortion[entry.food.id] = { amount: pick.amount, unit: pick.unit };
      save(); renderAll(); entryDialog.close();
    });
    $('#entryDelete').addEventListener('click', () => {
      const idx = list.indexOf(entry);
      state.days[current] = list.filter((e) => e.id !== id);
      if (!state.days[current].length) delete state.days[current];
      const day = current;
      save(); renderAll(); entryDialog.close();
      toast('Removed', {
        label: 'Undo',
        fn: () => {
          const l = state.days[day] = dayEntries(day).slice();
          l.splice(Math.min(idx, l.length), 0, entry);
          save(); renderAll();
        }
      });
    });
    openDialog(entryDialog);
  }

  // =========================================================
  // Edit food + meal/recipe builder (shared dialog)
  // =========================================================
  const foodDialog = $('#foodDialog');
  const foodBody = $('#foodDialogBody');
  let foodDialogAfter = null;
  foodDialog.addEventListener('close', () => { foodDialogAfter = null; });

  function foodFieldsHTML(f) {
    const v = (x) => (x === undefined || x === null || x === 0 && f.__new ? '' : esc(x));
    return `
      <label class="field span-2">Name <input name="name" required autocomplete="off" value="${v(f.name)}"></label>
      <label class="field">Serving <input name="serving" autocomplete="off" placeholder="1 serving" value="${v(f.serving)}"></label>
      <label class="field">Serving size (g) <input name="grams" type="number" inputmode="decimal" min="0" step="any" placeholder="optional" value="${f.grams ? f.grams : ''}"></label>
      <label class="field">Calories <input name="kcal" type="number" inputmode="decimal" min="0" step="any" value="${v(f.kcal)}"></label>
      <label class="field macro-field p">Protein (g) <input name="p" type="number" inputmode="decimal" min="0" step="any" value="${v(f.p)}"></label>
      <label class="field macro-field c">Carbs (g) <input name="c" type="number" inputmode="decimal" min="0" step="any" value="${v(f.c)}"></label>
      <label class="field macro-field f">Fat (g) <input name="f" type="number" inputmode="decimal" min="0" step="any" value="${v(f.f)}"></label>
      <label class="field">Fiber (g) <input name="fib" type="number" inputmode="decimal" min="0" step="any" placeholder="optional" value="${f.fib ? f.fib : ''}"></label>`;
  }
  function loggedCount(id) {
    let n = 0;
    Object.values(state.days).forEach((l) => l.forEach((e) => { if (e.food.id === id) n++; }));
    return n;
  }
  function updatePastHTML(id) {
    const n = loggedCount(id);
    return n ? `<label class="save-toggle span-2"><input type="checkbox" name="updatePast"> Also update the ${n} time${n === 1 ? '' : 's'} it’s already in your log</label>` : '';
  }
  function confirmDelete(food) {
    if (!confirm(`Delete “${food.name}”? Anything you already logged stays in your log.`)) return false;
    deleteMyFood(food.id);
    renderAll();
    renderMyFoods();
    toast('Deleted');
    return true;
  }

  function openFoodEditor(food) {
    if (food.kind === 'recipe') { openRecipeBuilder(food, null, {}); return; }
    $('#foodDialogTitle').textContent = 'Edit food';
    foodBody.innerHTML = `<form class="form-grid" id="editFoodForm" novalidate>
        ${foodFieldsHTML(food)}
        <p class="hint span-2" id="editCheck" aria-live="polite"></p>
        ${updatePastHTML(food.id)}
        <div class="form-actions span-2">
          <button class="btn secondary" type="button" id="editDelete"><svg class="ic"><use href="#i-trash"/></svg>Delete</button>
          <button class="btn primary" type="submit"><svg class="ic"><use href="#i-check"/></svg>Save changes</button>
        </div>
      </form>`;
    const form = $('#editFoodForm');
    $('#editCheck').innerHTML = macroCheckText(form);
    form.addEventListener('input', (e) => { e.target.classList.remove('invalid'); $('#editCheck').innerHTML = macroCheckText(form); });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const v = readFoodForm(form);
      if (!v) return;
      const updated = Object.assign({}, food, v);
      const changed = replaceMyFood(updated, form.elements.updatePast && form.elements.updatePast.checked);
      renderAll(); renderMyFoods();
      foodDialog.close();
      toast(changed ? `Saved, and updated ${changed} log entr${changed === 1 ? 'y' : 'ies'}` : 'Saved');
    });
    $('#editDelete').addEventListener('click', () => { if (confirmDelete(food)) foodDialog.close(); });
    openDialog(foodDialog);
  }

  // recipe: existing recipe to edit (or null); prefill: [{food, amount, unit}] for a new one
  function openRecipeBuilder(recipe, prefill, opts) {
    const editing = !!recipe;
    let items = editing
      ? (recipe.items || []).map((it) => ({ food: it.food, amount: it.amount, unit: it.unit }))
      : (prefill || []).slice();
    $('#foodDialogTitle').textContent = opts.title || (editing ? 'Edit meal' : 'Build a meal or recipe');
    foodDialogAfter = opts.onSaved || null;
    foodBody.innerHTML = `<form class="form-grid" id="recipeForm" novalidate>
        <label class="field span-2">Name
          <input name="name" required autocomplete="off" placeholder="e.g. Beef & sweet potato meal prep" value="${editing ? esc(recipe.name) : ''}">
        </label>
        <label class="field">Portions
          <input name="portions" type="number" inputmode="numeric" min="1" step="1" value="${editing ? recipe.portions : 1}">
        </label>
        <label class="field">Cooked weight (g)
          <input name="batch" type="number" inputmode="decimal" min="0" step="any" placeholder="optional" value="${editing && recipe.batchGrams ? recipe.batchGrams : ''}">
        </label>
        <p class="hint span-2" style="margin-top:-4px">Weigh the whole cooked batch if you want to log portions by grams.</p>
        <div class="span-2">
          <div class="section-head"><span class="field-label">Ingredients</span><span class="card-meta" id="ingCount"></span></div>
          <div class="ing-list" id="ingList"></div>
          <div class="search-box">
            <svg class="ic"><use href="#i-search"/></svg>
            <input type="search" id="ingSearch" placeholder="Add an ingredient" autocomplete="off" aria-label="Search ingredients">
          </div>
          <div class="food-list ing-results" id="ingResults"></div>
        </div>
        <div class="span-2 recipe-totals" id="recipeTotals"></div>
        ${editing ? updatePastHTML(recipe.id) : ''}
        <div class="form-actions span-2">
          ${editing ? `<button class="btn secondary" type="button" id="recipeDelete"><svg class="ic"><use href="#i-trash"/></svg>Delete</button>` : ''}
          <button class="btn primary" type="submit"><svg class="ic"><use href="#i-check"/></svg>${editing ? 'Save changes' : 'Save meal'}</button>
        </div>
      </form>`;
    const form = $('#recipeForm');
    const portions = () => Math.max(1, Math.round(parseFloat(form.elements.portions.value) || 1));

    function itemGrams(it) {
      if (it.unit === 'g') return it.amount;
      if (it.unit === 'oz') return it.amount * OZ;
      return it.food.grams ? it.amount * it.food.grams : null;
    }
    function renderTotals() {
      const tot = items.reduce((a, it) => {
        const n = nutr(it.food, it.amount, it.unit);
        a.kcal += n.kcal; a.p += n.p; a.c += n.c; a.f += n.f; a.fib += n.fib;
        return a;
      }, { kcal: 0, p: 0, c: 0, f: 0, fib: 0 });
      const k = portions();
      const per = { kcal: tot.kcal / k, p: tot.p / k, c: tot.c / k, f: tot.f / k, fib: tot.fib / k };
      const g = items.map(itemGrams);
      const rawGrams = items.length && g.every((x) => x != null) ? g.reduce((a, b) => a + b, 0) : 0;
      $('#ingCount').textContent = items.length ? `${items.length} item${items.length === 1 ? '' : 's'}` : '';
      $('#recipeTotals').innerHTML = `
        <div class="list-label" style="margin-top:0">${k > 1 ? `Per portion (1 of ${k})` : 'Whole meal'}</div>
        <div class="nutri-grid">${nutriTiles(per)}</div>
        ${k > 1 ? `<p class="hint">Whole batch: ${fmtInt(tot.kcal)} kcal · P ${fmtG(tot.p)} g · C ${fmtG(tot.c)} g · F ${fmtG(tot.f)} g${rawGrams ? ` · ${fmtInt(rawGrams)} g of ingredients` : ''}</p>` : ''}`;
      return { tot, per, rawGrams, k };
    }
    function rowSub(it) {
      const n = nutr(it.food, it.amount, it.unit);
      return `${fmtInt(n.kcal)} kcal · P ${fmtG(n.p)}g · C ${fmtG(n.c)}g · F ${fmtG(n.f)}g`;
    }
    function renderIngredients() {
      $('#ingList').innerHTML = items.length ? items.map((it, i) => `
        <div class="ing-row" data-i="${i}">
          <div class="ing-main"><span class="food-name">${esc(it.food.name)}</span><span class="food-sub ing-sub">${rowSub(it)}</span></div>
          <input class="ing-amt" type="number" inputmode="decimal" min="0" step="any" value="${fmtAmt(it.amount)}" aria-label="Amount of ${esc(it.food.name)}">
          <select class="ing-unit" aria-label="Unit for ${esc(it.food.name)}" title="1 serving = ${esc(servingText(it.food))}">${unitSelectHTML(it.food, it.unit, true)}</select>
          <button type="button" class="icon-btn ing-del" aria-label="Remove ${esc(it.food.name)}"><svg class="ic"><use href="#i-trash"/></svg></button>
        </div>`).join('')
        : `<div class="ing-empty">Search below to add ingredients.</div>`;
      renderTotals();
    }
    $('#ingList').addEventListener('input', (e) => {
      const row = e.target.closest('.ing-row');
      if (!row || !e.target.classList.contains('ing-amt')) return;
      const it = items[+row.dataset.i];
      const v = parseFloat(e.target.value);
      it.amount = Number.isFinite(v) && v >= 0 ? v : 0;
      $('.ing-sub', row).textContent = rowSub(it);
      renderTotals();
    });
    $('#ingList').addEventListener('change', (e) => {
      const row = e.target.closest('.ing-row');
      if (!row || !e.target.classList.contains('ing-unit')) return;
      const it = items[+row.dataset.i];
      it.amount = convertAmount(it.food, it.amount, it.unit, e.target.value);
      it.unit = e.target.value;
      $('.ing-amt', row).value = fmtAmt(it.amount);
      $('.ing-sub', row).textContent = rowSub(it);
      renderTotals();
    });
    $('#ingList').addEventListener('click', (e) => {
      const del = e.target.closest('.ing-del');
      if (!del) return;
      items.splice(+del.closest('.ing-row').dataset.i, 1);
      renderIngredients();
    });
    const ingSearch = $('#ingSearch');
    function renderIngResults() {
      const q = ingSearch.value.trim().toLowerCase();
      if (!q) { $('#ingResults').innerHTML = ''; return; }
      const pool = [...state.myFoods.filter((f) => !recipe || f.id !== recipe.id), ...BUILTIN];
      const found = searchFoods(pool, q).slice(0, 8);
      $('#ingResults').innerHTML = found.length
        ? found.map((f) => foodRow(f, 'data-ing')).join('')
        : `<p class="hint">No matches. Save it under Create first, then add it here.</p>`;
    }
    ingSearch.addEventListener('input', renderIngResults);
    ingSearch.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); const first = $('#ingResults [data-ing]'); if (first) first.click(); }
    });
    $('#ingResults').addEventListener('click', (e) => {
      const b = e.target.closest('[data-ing]');
      if (!b) return;
      const f = state.myFoods.find((x) => x.id === b.dataset.ing) || BUILTIN.find((x) => x.id === b.dataset.ing);
      if (!f) return;
      const p = portionFor(f);
      items.push({ food: cleanFood(f), amount: p.amount, unit: p.unit });
      ingSearch.value = '';
      renderIngResults();
      renderIngredients();
      const amts = $$('.ing-amt', foodBody);
      if (amts.length) amts[amts.length - 1].focus();
    });
    form.elements.portions.addEventListener('input', renderTotals);

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const name = form.elements.name.value.trim();
      form.elements.name.classList.toggle('invalid', !name);
      if (!name) { toast('Give your meal a name'); form.elements.name.focus(); return; }
      if (!items.length) { toast('Add at least one ingredient'); ingSearch.focus(); return; }
      const { per, rawGrams, k } = renderTotals();
      const batch = Math.max(0, parseFloat(form.elements.batch.value) || 0);
      const gramsPer = batch > 0 ? batch / k : rawGrams ? rawGrams / k : 0;
      const food = {
        id: editing ? recipe.id : 'my:' + uid(),
        name,
        cat: 'My meals',
        serving: k > 1 ? `1 portion (of ${k})` : '1 meal',
        grams: r1(gramsPer),
        kcal: Math.round(per.kcal),
        p: r1(per.p), c: r1(per.c), f: r1(per.f), fib: r1(per.fib),
        src: 'my',
        barcode: '',
        kind: 'recipe',
        portions: k,
        batchGrams: batch,
        items: items.map((it) => ({ food: cleanFood(it.food), amount: it.amount, unit: it.unit }))
      };
      let changed = 0;
      if (editing) changed = replaceMyFood(food, form.elements.updatePast && form.elements.updatePast.checked);
      else { state.myFoods.unshift(food); save(); }
      const after = foodDialogAfter;
      foodDialog.close();
      renderAll(); renderMyFoods();
      if (after) after(food);
      else toast(changed ? `Saved, and updated ${changed} log entr${changed === 1 ? 'y' : 'ies'}` : 'Meal saved');
    });
    if (editing) $('#recipeDelete').addEventListener('click', () => { if (confirmDelete(recipe)) foodDialog.close(); });

    renderIngredients();
    openDialog(foodDialog);
    if (window.matchMedia('(min-width: 641px)').matches) setTimeout(() => (editing || items.length ? form.elements.name : ingSearch).focus(), 50);
  }

  // =========================================================
  // Targets
  // =========================================================
  const targetsDialog = $('#targetsDialog');
  const tForm = $('#targetsForm');
  let draft = null;
  function openTargets() {
    draft = {
      split: state.splitTargets,
      editing: state.splitTargets ? dayType(current) : 'train',
      sets: { train: Object.assign({}, state.targets), rest: Object.assign({}, state.restTargets) },
      trainDays: state.trainDays.slice()
    };
    $('#splitToggle').checked = draft.split;
    loadDraftInputs();
    renderTargetExtras();
    openDialog(targetsDialog);
  }
  function loadDraftInputs() {
    const t = draft.sets[draft.editing];
    ['kcal', 'p', 'c', 'f'].forEach((k) => { tForm.elements[k].value = t[k]; tForm.elements[k].classList.remove('invalid'); });
    updateTargetCheck();
  }
  function readInputs() {
    const v = (k) => Math.max(0, Math.round(parseFloat(tForm.elements[k].value) || 0));
    return { kcal: v('kcal'), p: v('p'), c: v('c'), f: v('f') };
  }
  function renderTargetExtras() {
    $('#setSeg').hidden = !draft.split;
    $('#trainDaysBox').hidden = !draft.split;
    $$('#setSeg [data-set]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.set === draft.editing)));
    const order = [1, 2, 3, 4, 5, 6, 0];
    $('#trainDayChips').innerHTML = order.map((d) => `<button type="button" class="chip" data-wd="${d}" aria-pressed="${draft.trainDays.includes(d)}">${WEEKDAYS[d]}</button>`).join('');
  }
  function updateTargetCheck() {
    const t = readInputs();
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
      $('#matchKcal').addEventListener('click', () => { tForm.elements.kcal.value = est; draft.sets[draft.editing] = readInputs(); updateTargetCheck(); });
    }
  }
  tForm.addEventListener('input', (e) => {
    if (e.target.id === 'splitToggle') return;
    draft.sets[draft.editing] = readInputs();
    updateTargetCheck();
  });
  $('#splitToggle').addEventListener('change', (e) => {
    draft.sets[draft.editing] = readInputs();
    draft.split = e.target.checked;
    if (!draft.split) draft.editing = 'train';
    loadDraftInputs();
    renderTargetExtras();
  });
  $('#setSeg').addEventListener('click', (e) => {
    const b = e.target.closest('[data-set]');
    if (!b || b.dataset.set === draft.editing) return;
    draft.sets[draft.editing] = readInputs();
    draft.editing = b.dataset.set;
    loadDraftInputs();
    renderTargetExtras();
  });
  $('#trainDayChips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-wd]');
    if (!b) return;
    const d = +b.dataset.wd;
    draft.trainDays = draft.trainDays.includes(d) ? draft.trainDays.filter((x) => x !== d) : [...draft.trainDays, d];
    renderTargetExtras();
  });
  tForm.addEventListener('submit', (e) => {
    e.preventDefault();
    draft.sets[draft.editing] = readInputs();
    const bad = ['train', ...(draft.split ? ['rest'] : [])].find((k) => !draft.sets[k].kcal);
    if (bad) {
      if (bad !== draft.editing) { draft.editing = bad; loadDraftInputs(); renderTargetExtras(); }
      tForm.elements.kcal.classList.add('invalid');
      toast(`Enter a calorie target for ${bad === 'rest' ? 'rest' : draft.split ? 'training' : 'each'} days`);
      return;
    }
    state.targets = draft.sets.train;
    state.restTargets = draft.sets.rest;
    state.splitTargets = draft.split;
    state.trainDays = draft.trainDays.sort();
    save(); renderAll(); targetsDialog.close();
    toast('Targets saved');
  });
  $('#targetsBtn').addEventListener('click', openTargets);

  // =========================================================
  // Settings
  // =========================================================
  const settingsDialog = $('#settingsDialog');
  function renderMyFoods() {
    const n = state.myFoods.length;
    $('#myFoodsCount').textContent = n ? `${n} saved` : '';
    $('#myFoodsList').innerHTML = n
      ? state.myFoods.map((f) => `<div class="my-row">
          <button class="my-open" data-edit-food="${esc(f.id)}">
            <span class="food-name">${esc(f.name)}${f.kind === 'recipe' ? '<span class="tag meal">Meal</span>' : ''}</span>
            <span class="food-sub"><span>${esc(f.serving)}</span>${macroLine(f)}</span>
          </button>
          <span class="food-kcal">${fmtInt(f.kcal)}<small>kcal</small></span>
          <button class="icon-btn" data-edit-food="${esc(f.id)}" aria-label="Edit ${esc(f.name)}"><svg class="ic"><use href="#i-pencil"/></svg></button>
        </div>`).join('')
      : `<p class="hint">Foods and meals you scan, create or find online show up here.</p>`;
  }
  $('#myFoodsList').addEventListener('click', (e) => {
    const b = e.target.closest('[data-edit-food]');
    if (!b) return;
    const f = state.myFoods.find((x) => x.id === b.dataset.editFood);
    if (f) openFoodEditor(f);
  });
  $('#settingsBtn').addEventListener('click', () => { renderMyFoods(); applyTheme(); openDialog(settingsDialog); });
  $('#themeSeg').addEventListener('click', (e) => {
    const b = e.target.closest('[data-theme-opt]');
    if (!b) return;
    state.theme = b.dataset.themeOpt;
    save(); applyTheme();
  });
  $('#unitSeg').addEventListener('click', (e) => {
    const b = e.target.closest('[data-unit]');
    if (!b) return;
    state.weightUnit = b.dataset.unit;
    save(); applyTheme(); renderWeight();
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
      state = normalize(data);
      save(); applyTheme(); renderAll(); renderMyFoods();
      toast('Backup restored');
    } catch (err) {
      toast('That file isn’t a Macro Tracker backup');
    }
  });
  $('#resetBtn').addEventListener('click', () => {
    if (!confirm('Erase all logged food, weights, targets and saved foods from this browser? This can’t be undone.')) return;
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
    else if (e.key === 'a' || e.key === '/') { e.preventDefault(); openAdd(autoMeal()); }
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
