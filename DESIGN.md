# Macro Tracker — Design System

Direction: **calm, athletic, food-fresh**. Off-white "paper" background, one confident green for actions,
and three macro colors that carry the data. Numbers are the hero, so type is bold and tabular.
This direction was set from the product's needs, not copied from a reference site.

All values live as CSS variables in `css/styles.css`. Use the names, never raw values.

## Color

| Token | Light | Dark | Role |
|---|---|---|---|
| `--bg` | `#F5F6F2` | `#0E1210` | Page background |
| `--surface` | `#FFFFFF` | `#161B18` | Cards, dialogs |
| `--surface-2` | `#F1F3EE` | `#1C221E` | Hover rows, tiles, scan cards |
| `--surface-3` | `#E8EBE4` | `#252C27` | Icon-button hover, segmented track |
| `--border` | `#E1E5DC` | `#262E29` | Card and row dividers |
| `--border-strong` | `#C8CEC2` | `#3A443E` | Inputs, secondary buttons |
| `--text` | `#151B17` | `#ECF1EC` | Primary text |
| `--text-2` | `#4A554D` | `#B0BAB2` | Secondary text |
| `--text-3` | `#636E66` | `#8F9A92` | Captions, meta |
| `--primary` | `#15803D` | `#4CC97A` | Buttons, links, calorie ring, selected bar |
| `--on-primary` | `#FFFFFF` | `#06140B` | Text on primary |
| `--primary-soft` | `#E2F2E7` | `#1B3324` | Focus ring, "My food" tag, filled fields |
| `--protein` | `#CC3D6E` | `#E0608C` | Protein marks only |
| `--carbs` | `#B98500` | `#C08A1C` | Carb marks only |
| `--fat` | `#2D7FD3` | `#4F8FE8` | Fat marks only |
| `--warning` | `#A35200` | `#F0A050` | Over target (always with the word "over") |
| `--danger` | `#B4322A` | `#F07A6E` | Destructive actions, scan errors |

The macro trio was run through a color-blind-safety validator (lightness band, chroma, deutan/protan/tritan
separation, contrast) and passes in both themes. Macro colors fill **marks** (dots, bars, rings); text
always uses the text tokens. A macro is never shown by color alone: it always has its name or letter beside it.

## Typography

Family: **Plus Jakarta Sans** (400–800), falling back to the system UI font. Tabular numbers everywhere.

| Token | Size | Use |
|---|---|---|
| `--fs-xs` | 12px | Chart labels, captions under meters |
| `--fs-sm` | 14px | Meta text, buttons, chips |
| `--fs-base` | 16px | Body, food names |
| `--fs-lg` | 18px | Meal names, dialog titles |
| `--fs-xl` | 22px | Food name in detail, nutrient tiles |
| `--fs-2xl` | 28px | Page title |
| `--fs-hero` | 40px | Calories-left number |

Weights: 500 meta, 600 labels and buttons, 700 values, 800 headings and hero numbers.

## Spacing and layout

4px scale: `--s1` 4 · `--s2` 8 · `--s3` 12 · `--s4` 16 · `--s5` 20 · `--s6` 24 · `--s8` 32 · `--s10` 40.
Content max width 1120px. At 920px and up: a 380px column (summary, weight, week) beside Quick add and the meal log.
Below that: one column ordered summary → Quick add → log → weight → week, a floating "Add food" button,
and dialogs become bottom sheets.

## Shape and depth

Radius: `--r-sm` 8 (inputs inside controls), `--r-md` 12 (buttons, inputs), `--r-lg` 18 (cards, sheets), `--r-pill`.
Shadows: `--shadow-1` for resting cards, `--shadow-2` for dialogs, the floating button and toasts. Nothing else.

## Components

- **Buttons**: primary (green fill), secondary (surface + strong border), quiet (text only), danger-quiet.
  44px tall (36px for `.sm`). Focus ring is a 2px primary outline.
- **Cards**: surface, 1px border, `--r-lg`, `--shadow-1`, 20px padding.
- **Meters**: 10px pill track, macro fill, value as **bold eaten / target g**, then "X g left" or "X g over".
- **Calorie ring**: 14px stroke, primary; turns warning color when over, with the label "kcal over".
- **Week chart**: single series, 26px bars with 4px rounded tops anchored to the baseline, dashed target line,
  value label only on the selected day, hover tooltip, hidden data table for screen readers.
- **Weight chart**: two series, so it has a legend: gray 3px dots for daily weigh-ins and a 2px primary line for the
  7-day average, with an end marker on the latest point, three light gridlines, hover crosshair and tooltip,
  and a hidden data table.
- **Quick add rows**: surface-2 tiles with the food, last-used portion, kcal and protein, and a round primary plus.
- **Favorites**: a star button (`aria-pressed`) that fills with primary when on.
- **Sheets**: `<dialog>`; centered 560px on desktop, full-width bottom sheet on phones.
- **Chips**: pill filters; the pressed chip inverts to text-on-background.

## Icons and imagery

Inline SVG sprite with 2px round strokes in the Lucide style (`#i-*` symbols in `index.html`). No emoji.
The logo is a ring split into the three macro colors.
