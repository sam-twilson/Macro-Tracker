/*
 * Scanner: barcode decoding, Open Food Facts lookups, and nutrition-label OCR.
 * Heavy libraries (ZXing, Tesseract) load on demand the first time they're needed.
 */
(function () {
  'use strict';

  const ZXING_URL = 'https://cdn.jsdelivr.net/npm/@zxing/library@0.21.3/umd/index.min.js';
  const TESSERACT_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
  const OFF = 'https://world.openfoodfacts.org';
  const OFF_FIELDS = 'code,product_name,brands,serving_size,serving_quantity,nutriments';

  const loading = {};
  function loadScript(src) {
    if (!loading[src]) {
      loading[src] = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = src;
        s.async = true;
        s.onload = resolve;
        s.onerror = () => { delete loading[src]; reject(new Error('Could not load a scanning library. Check your internet connection.')); };
        document.head.appendChild(s);
      });
    }
    return loading[src];
  }

  function loadImage(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => resolve({ img, url });
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That file could not be opened as an image.')); };
      img.src = url;
    });
  }

  function drawScaled(img, maxSide, rotate) {
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.round(img.naturalWidth * scale);
    const h = Math.round(img.naturalHeight * scale);
    const c = document.createElement('canvas');
    if (rotate) { c.width = h; c.height = w; } else { c.width = w; c.height = h; }
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (rotate) { ctx.translate(h, 0); ctx.rotate(Math.PI / 2); }
    ctx.drawImage(img, 0, 0, w, h);
    return c;
  }

  // ---------- Barcodes ----------
  function zxingHints() {
    const Z = window.ZXing;
    const hints = new Map();
    hints.set(Z.DecodeHintType.POSSIBLE_FORMATS, [
      Z.BarcodeFormat.EAN_13, Z.BarcodeFormat.EAN_8, Z.BarcodeFormat.UPC_A,
      Z.BarcodeFormat.UPC_E, Z.BarcodeFormat.CODE_128, Z.BarcodeFormat.ITF
    ]);
    hints.set(Z.DecodeHintType.TRY_HARDER, true);
    return hints;
  }

  async function decodeBarcodeFromFile(file) {
    const { img, url } = await loadImage(file);
    try {
      // 1) Native detector (Chrome on Android/macOS, Safari 17+ in some cases)
      if ('BarcodeDetector' in window) {
        try {
          const det = new window.BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'itf'] });
          const found = await det.detect(img);
          if (found && found.length) return found[0].rawValue;
        } catch (e) { /* fall through to ZXing */ }
      }
      // 2) ZXing at a few sizes and both orientations
      await loadScript(ZXING_URL);
      const Z = window.ZXing;
      const reader = new Z.MultiFormatReader();
      reader.setHints(zxingHints());
      for (const size of [1400, 900, 2200]) {
        for (const rotate of [false, true]) {
          const canvas = drawScaled(img, size, rotate);
          try {
            const lum = new Z.HTMLCanvasElementLuminanceSource(canvas);
            const bmp = new Z.BinaryBitmap(new Z.HybridBinarizer(lum));
            const result = reader.decode(bmp);
            if (result) return result.getText();
          } catch (e) { /* not found at this size, keep trying */ }
        }
      }
      return null;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  let camReader = null;
  async function startCamera(video, onCode) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('This browser can’t open the camera here. Use “Photo” instead.');
    }
    await loadScript(ZXING_URL);
    const Z = window.ZXing;
    stopCamera();
    camReader = new Z.BrowserMultiFormatReader(zxingHints(), 250);
    let done = false;
    await camReader.decodeFromConstraints(
      { video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } },
      video,
      (result) => {
        if (result && !done) { done = true; onCode(result.getText()); }
      }
    );
  }
  function stopCamera() {
    if (camReader) { try { camReader.reset(); } catch (e) { /* ignore */ } camReader = null; }
  }

  // ---------- Open Food Facts ----------
  const num = (v) => {
    if (v === undefined || v === null || v === '') return null;
    const n = typeof v === 'number' ? v : parseFloat(String(v).replace(',', '.'));
    return Number.isFinite(n) ? n : null;
  };
  const r1 = (n) => Math.round(n * 10) / 10;

  function offToFood(p) {
    if (!p) return null;
    const n = p.nutriments || {};
    const kcal100 = num(n['energy-kcal_100g']) ?? (num(n.energy_100g) != null ? num(n.energy_100g) / 4.184 : null);
    const kcalServ = num(n['energy-kcal_serving']) ?? (num(n.energy_serving) != null ? num(n.energy_serving) / 4.184 : null);
    const sq = num(p.serving_quantity);
    let grams, serving, kcal, pr, cb, ft, fb;

    if (kcal100 != null && sq && sq > 0) {
      const k = sq / 100;
      grams = sq;
      serving = (p.serving_size || `${sq} g`).trim();
      kcal = kcal100 * k;
      pr = (num(n.proteins_100g) || 0) * k;
      cb = (num(n.carbohydrates_100g) || 0) * k;
      ft = (num(n.fat_100g) || 0) * k;
      fb = (num(n.fiber_100g) || 0) * k;
    } else if (kcalServ != null) {
      grams = sq || 0;
      serving = (p.serving_size || '1 serving').trim();
      kcal = kcalServ;
      pr = num(n.proteins_serving) || 0;
      cb = num(n.carbohydrates_serving) || 0;
      ft = num(n.fat_serving) || 0;
      fb = num(n.fiber_serving) || 0;
    } else if (kcal100 != null) {
      grams = 100;
      serving = '100 g';
      kcal = kcal100;
      pr = num(n.proteins_100g) || 0;
      cb = num(n.carbohydrates_100g) || 0;
      ft = num(n.fat_100g) || 0;
      fb = num(n.fiber_100g) || 0;
    } else {
      return null;
    }
    const nameRaw = (p.product_name || '').trim();
    if (!nameRaw) return null;
    const brand = (p.brands || '').split(',')[0].trim();
    const name = brand && !nameRaw.toLowerCase().includes(brand.toLowerCase()) ? `${nameRaw} (${brand})` : nameRaw;
    return {
      id: 'off:' + (p.code || nameRaw),
      name,
      cat: 'Online',
      serving: serving.length > 40 ? serving.slice(0, 40) + '…' : serving,
      grams: grams ? r1(grams) : 0,
      kcal: Math.round(kcal),
      p: r1(pr), c: r1(cb), f: r1(ft), fib: r1(fb),
      barcode: p.code || '',
      src: 'off'
    };
  }

  async function lookupBarcode(code) {
    const clean = String(code).replace(/\D/g, '');
    if (clean.length < 6) throw new Error('That barcode looks too short.');
    let res;
    try {
      res = await fetch(`${OFF}/api/v2/product/${clean}.json?fields=${OFF_FIELDS}`);
    } catch (e) {
      throw new Error('Couldn’t reach the food database. Check your connection.');
    }
    if (res.status === 404) return null;
    if (!res.ok) throw new Error('The food database is busy. Try again in a minute.');
    const j = await res.json();
    if (j.status !== 1 || !j.product) return null;
    return offToFood(Object.assign({ code: clean }, j.product));
  }

  async function searchOnline(q, signal) {
    const url = `${OFF}/cgi/search.pl?search_terms=${encodeURIComponent(q)}&search_simple=1&action=process&json=1&page_size=30&fields=${OFF_FIELDS}`;
    let res;
    try {
      res = await fetch(url, { signal });
    } catch (e) {
      if (e.name === 'AbortError') throw e;
      throw new Error('Couldn’t reach the online database. Check your connection.');
    }
    if (!res.ok) throw new Error('The online database is busy. Try again in a minute.');
    const j = await res.json();
    const seen = new Set();
    return (j.products || [])
      .map(offToFood)
      .filter((f) => f && !seen.has(f.id) && seen.add(f.id));
  }

  // ---------- Nutrition label OCR ----------
  function prepLabelCanvas(img) {
    const c = drawScaled(img, 2000, false);
    // Upscale small photos so the text is big enough to read
    let canvas = c;
    if (Math.max(c.width, c.height) < 1200) {
      const k = 1200 / Math.max(c.width, c.height);
      canvas = document.createElement('canvas');
      canvas.width = Math.round(c.width * k);
      canvas.height = Math.round(c.height * k);
      canvas.getContext('2d').drawImage(c, 0, 0, canvas.width, canvas.height);
    }
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const px = data.data;
    // Grayscale + contrast stretch
    let min = 255, max = 0;
    const gray = new Uint8ClampedArray(px.length / 4);
    for (let i = 0, j = 0; i < px.length; i += 4, j++) {
      const g = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
      gray[j] = g;
      if (g < min) min = g;
      if (g > max) max = g;
    }
    const range = Math.max(1, max - min);
    for (let i = 0, j = 0; i < px.length; i += 4, j++) {
      const v = ((gray[j] - min) / range) * 255;
      px[i] = px[i + 1] = px[i + 2] = v;
    }
    ctx.putImageData(data, 0, 0);
    return canvas;
  }

  async function readLabel(file, onProgress) {
    const { img, url } = await loadImage(file);
    try {
      onProgress && onProgress(0, 'Loading the text reader…');
      await loadScript(TESSERACT_URL);
      const canvas = prepLabelCanvas(img);
      const { data } = await window.Tesseract.recognize(canvas, 'eng', {
        logger: (m) => {
          if (!onProgress) return;
          if (m.status === 'recognizing text') onProgress(m.progress, 'Reading the label…');
          else if (/load/i.test(m.status)) onProgress(null, 'Loading the text reader…');
        }
      });
      return { text: data.text || '', values: parseLabel(data.text || '') };
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  const NUM = '(\\d+(?:[.,]\\d+)?)';
  function parseLabel(raw) {
    let t = raw.replace(/\r/g, '').replace(/[|]/g, ' ');
    // Common OCR slips: letter O for zero next to "g" or digits, "l" for 1 before digits
    t = t
      .replace(/(\s)[Oo](\s?m?g\b)/g, '$10$2')
      .replace(/(\d)[Oo]\b/g, '$10')
      .replace(/(\d)[Oo](\d)/g, '$10$2')
      .replace(/\b[Oo](\d)/g, '0$1')
      .replace(/(\d)\s+(?=g\b)/g, '$1')
      // "g" misread as "9" on nutrient lines: "Total Fat 89 10%" -> "Total Fat 8g 10%"
      .replace(/\b(fat|carbohydrates?|carbs?|protein|fib(?:er|re)|sugars?)([^\d\n]{0,8})(\d+(?:\.\d+)?)9(?=[ \t]|%|$)/gim, '$1$2$3g');

    const grab = (patterns) => {
      for (const re of patterns) {
        const m = t.match(re);
        if (m) {
          const v = parseFloat(m[1].replace(',', '.'));
          if (Number.isFinite(v)) return v;
        }
      }
      return null;
    };
    const lessThanOne = (word) => new RegExp(word + '[^\\n]{0,12}(?:less than|<)\\s*1\\s*g', 'i').test(t);

    const out = {
      kcal: grab([new RegExp('calories[^\\d]{0,24}' + '(\\d{1,4})', 'i'), new RegExp('energy[^\\n]{0,20}?' + '(\\d{1,4})\\s*kcal', 'i')]),
      f: grab([new RegExp('total\\s*fat\\s*' + NUM + '\\s*g', 'i'), new RegExp('\\bfat\\s*' + NUM + '\\s*g', 'i')]),
      c: grab([new RegExp('total\\s*carb[a-z.]*\\s*' + NUM + '\\s*g', 'i'), new RegExp('carbohydrates?\\s*' + NUM + '\\s*g', 'i'), new RegExp('carbs?\\.?\\s*' + NUM + '\\s*g', 'i')]),
      p: grab([new RegExp('protein\\s*' + NUM + '\\s*g', 'i'), new RegExp('protein[^\\d\\n]{0,6}' + NUM, 'i')]),
      fib: grab([new RegExp('(?:dietary\\s*)?fib(?:er|re)\\s*' + NUM + '\\s*g', 'i')]),
      serving: '',
      grams: null
    };
    if (out.p == null && lessThanOne('protein')) out.p = 0.5;
    if (out.fib == null && lessThanOne('fib(?:er|re)')) out.fib = 0.5;

    // Serving size line, e.g. "Serving size 2/3 cup (55g)"
    const lines = t.split('\n').map((s) => s.trim()).filter(Boolean);
    const idx = lines.findIndex((l) => /serving\s*size/i.test(l));
    if (idx >= 0) {
      let line = lines[idx].replace(/.*serving\s*size\s*:?/i, '').trim();
      if (!line && lines[idx + 1]) line = lines[idx + 1];
      const gm = line.match(/\(?\s*(\d+(?:[.,]\d+)?)\s*(g|ml)\s*\)?/i)
        || line.match(/\(\s*(\d+(?:[.,]\d+)?)9\s*\)/)      // "(559)" = "(55g)" misread
        || line.match(/\(\s*(\d+(?:[.,]\d+)?)\s*\)/);       // "(55)"
      if (gm) out.grams = parseFloat(gm[1].replace(',', '.'));
      const desc = line.replace(/\(.*?\)/g, '').replace(/\s{2,}/g, ' ').trim();
      if (desc && desc.length <= 32 && !/^\d+(\.\d+)?\s*(g|ml)$/i.test(desc)) out.serving = desc;
      else if (out.grams) out.serving = `${out.grams} g`;
    }
    // Sanity: absurd values are probably misreads
    if (out.kcal != null && out.kcal > 2500) out.kcal = null;
    ['p', 'c', 'f', 'fib'].forEach((k) => { if (out[k] != null && out[k] > 300) out[k] = null; });
    // Fill calories from macros if missing
    if (out.kcal == null && out.p != null && out.c != null && out.f != null) {
      out.kcal = Math.round(out.p * 4 + out.c * 4 + out.f * 9);
    }
    return out;
  }

  window.Scanner = { decodeBarcodeFromFile, startCamera, stopCamera, lookupBarcode, searchOnline, readLabel, parseLabel };
})();
