# Macro Tracker

A fast, good-looking macro tracker that runs in any browser: no account and no install.

## Features

- **Built-in food list** of 300+ common foods with calories, protein, carbs, fat and fiber.
  Search by name, or browse by category, recent foods and your saved foods.
- **Online search** of millions of packaged foods through [Open Food Facts](https://world.openfoodfacts.org).
- **Barcode scanning** with your camera or from a photo. The barcode is looked up in Open Food Facts.
- **Nutrition-label reading**: take a photo of the Nutrition Facts panel and the app reads the serving size,
  calories and macros (text recognition runs in your browser with Tesseract.js). You check the numbers before saving.
- **Macro targets** for calories, protein, carbs and fat, with a check that your macros add up to your calories.
- **Daily dashboard**: a calories-left ring, a progress bar for each macro, and a 7-day calorie chart with each day's target.
- Log by meal (breakfast, lunch, dinner, snacks), log in servings, grams or ounces, edit or move entries,
  and copy the previous day.
- **My foods**: anything you scan, create or find online is saved for next time. Tap one in Settings to edit it,
  and optionally update the times it's already in your log.
- **Meals and recipes**: combine foods into one item. Set the number of portions for meal prep, and add the
  cooked weight if you want to log portions by grams. You can also save any logged meal with the bookmark button.
- **Favorites and Quick add**: star a food to pin it to the Quick add card, then log it in one tap at the portion you
  used last time (with Undo). Until you star something, the card shows your recent foods.
- **Copy one meal** from the previous day when that meal is still empty, or copy the whole day.
- **Weight log** with daily weigh-ins, a 7-day average trend line, and the change against last week (lb or kg).
- **Training and rest day targets**: turn on separate targets, pick your usual training days, and switch any
  single day from the summary card.
- Light and dark mode, works on phone, tablet and desktop, and can be added to your home screen.
- Backup export and import (JSON).

## Run it

Open `index.html` in a browser. That's it. Everything except scanning and online search works offline.

For camera scanning on a phone or iPad, the page has to be served over HTTPS, for example with
GitHub Pages (Settings → Pages → Deploy from branch → `main` / root).

To run it locally with a web server:

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000.

## Your data

Everything is stored in your browser's `localStorage`. Nothing is sent anywhere except:
- barcode numbers and search words, sent to Open Food Facts when you use those features, and
- label photos, which are read **on your device** and never uploaded.

Clearing your browser data erases your log, so use **Settings → Export backup** now and then.

## Accuracy

Built-in values are averages from USDA FoodData Central and typical U.S. labels. Brands vary, so scan the label
when exact numbers matter. Restaurant items are estimates.

## Project layout

```
index.html            Page structure, dialogs and the icon sprite
css/styles.css        All styles; design tokens at the top (see DESIGN.md)
js/foods.js           Built-in food database
js/scanner.js         Barcode decoding, Open Food Facts lookups, label OCR
js/app.js             App state, rendering and interactions
sw.js                 Offline cache for the app files
manifest.webmanifest  Home-screen app settings
icons/                App icons
DESIGN.md             Colors, type, spacing and component rules
```

Third-party libraries load from jsDelivr only when you scan: [ZXing](https://github.com/zxing-js/library) for barcodes
and [Tesseract.js](https://github.com/naptha/tesseract.js) for label text. Food search data comes from
[Open Food Facts](https://world.openfoodfacts.org) (Open Database License).
