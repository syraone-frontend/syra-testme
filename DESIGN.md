# DESIGN.md — Design System Reference

> The single source of truth for every new application. Extracted from the **Rapport** dashboard (`168-rapport`) and generalised so it applies to any product: dashboards, admin panels, SaaS tools, internal apps.
>
> **Rule of thumb:** if something isn't covered here, copy the nearest thing that is. Don't invent new colours, radii, shadows or easings.

---

## 1. Design Principles

1. **Calm, warm, tactile.** Warm oat paper, not cold grey. A slow, blurred colour mesh drifts behind everything. The UI should feel like paper and frosted glass, not like a spreadsheet.
2. **Colour carries meaning.** There are only four strong colours (butter, pine, tomato, ink). Each one *means* something (a stage, a status, a priority). Colour is never decoration.
3. **Frosted panes, solid blocks.** Containers are translucent panes with a lit top edge. Important items (the "hero" objects of the app) are **solid colour blocks** whose colour is their state.
4. **Everything is round.** Controls are full pills (`999px`). Cards are `26px`, tiles `22px`. No sharp corners anywhere.
5. **Motion explains, never decorates.** Things arrive in reading order, numbers count up, pills travel between options. Only `transform` and `opacity` animate. Everything respects reduced motion.
6. **One ink accent per screen.** The darkest element (the active tab pill, the primary button, the dock) is where the eye goes. Use ink sparingly.
7. **Light and dark are equal citizens.** Every token has a dark value. Nothing is hard-coded to a colour.
8. **Phones get a real layout, not a squeezed one.** The dock moves to the bottom, forms become bottom sheets, every target is ≥ 44px.

---

## 2. Tech Stack (default)

| Concern | Choice |
|---|---|
| Markup | Semantic HTML (`<header>`, `<nav>`, `<main>`, `<section>`, native `<dialog>`) |
| Styles | Plain CSS with custom properties. One `app.css` (shell + shared kit) + one `css/<page>.css` per page, scoped by `[data-view="<page>"]` |
| Logic | TypeScript, ES modules |
| Bundler | Vite |
| Animation | GSAP (+ `Flip` plugin). GSAP owns every transform |
| Font | **Urbanist** (Google Fonts, weights 400–700) |
| Icons | Inline SVG, 24×24 viewBox, stroke-based (see §8) |
| Routing | Hash router (`#/page/param`), pages lazy-loaded on first visit |

Works the same with React/Vue/Svelte: keep the tokens, class names and motion rules; just move the markup into components.

---

## 3. Colour Tokens

Paste this block at the top of every project's main stylesheet. **Always use the tokens, never raw hex values in components.**

```css
:root {
  --font: 'Urbanist', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif;

  /* paper + panes */
  --bg: #ebe8e1;                               /* page background (warm oat) */
  --mesh-a: #f2d3bd;                           /* peach  */
  --mesh-b: #cfdfcd;                           /* sage   */
  --mesh-c: #f1e4bf;                           /* butter */
  --glass:   rgba(255, 255, 255, .46);         /* card fill */
  --glass-2: rgba(255, 255, 255, .64);         /* inputs, icon buttons, chips */
  --glass-3: rgba(255, 255, 255, .82);         /* popovers, tooltips, dialogs */
  --solid: #f6f4ef;                            /* opaque surface (focused card, sticky) */
  --well: rgba(23, 25, 26, .06);               /* recessed areas, hover fill, tracks */
  --line: rgba(23, 25, 26, .09);               /* hairlines, row dividers */
  --line-2: rgba(23, 25, 26, .16);             /* control borders, dashed placeholders */
  --rim: rgba(255, 255, 255, .78);             /* lit edge of glass panes */
  --shadow: 0 1px 0 rgba(255, 255, 255, .7) inset, 0 24px 48px -30px rgba(70, 50, 30, .28);
  --shadow-pop: 0 24px 60px -18px rgba(40, 30, 20, .32), 0 2px 6px rgba(40, 30, 20, .08);

  /* text */
  --text: #17191a;                             /* primary */
  --muted: #676a66;                            /* secondary, labels */
  --faint: #8e918c;                            /* hints, disabled, axis */
  --cream: #fbf8f2;                            /* text on dark blocks */

  /* the four tones — each comes with its "on" colour */
  --butter: #f2c94c;  --on-butter: #17191a;    /* early / attention / highlight */
  --pine:   #2f5c50;  --on-pine:   #fbf8f2;    /* in progress / positive / calm */
  --tomato: #c8431f;  --on-tomato: #fbf8f2;    /* urgent / hot / alert */
  --ink:    #17191a;  --on-ink:    #fbf8f2;    /* final / strongest / primary */
  --plain: rgba(255, 255, 255, .58); --on-plain: #17191a;

  /* semantic */
  --good: #2f7a52;
  --bad:  #c8431f;

  /* chrome */
  --dock: #17191a; --on-dock: #fbf8f2;
  --pill: #17191a; --on-pill: #fbf8f2;

  /* shape + layout */
  --r-card: 26px; --r-tile: 22px; --r-ctl: 999px;
  --gap: 16px;
  --dock-x: 20px; --dock-w: 60px;
  --gutter: clamp(16px, 1.6vw, 28px);
  --app-max: 1840px;
  --ease: cubic-bezier(.2, .8, .2, 1);
  color-scheme: light;
}

:root[data-theme="dark"] {
  --bg: #111412;
  --mesh-a: rgba(200, 67, 31, .28); --mesh-b: rgba(47, 92, 80, .5); --mesh-c: rgba(242, 201, 76, .1);
  --glass: rgba(255, 255, 255, .05);
  --glass-2: rgba(255, 255, 255, .085);
  --glass-3: #222624;
  --solid: #1c201e;
  --well: rgba(255, 255, 255, .06);
  --line: rgba(255, 255, 255, .08);
  --line-2: rgba(255, 255, 255, .16);
  --rim: rgba(255, 255, 255, .07);
  --shadow: 0 1px 0 rgba(255, 255, 255, .05) inset, 0 24px 48px -30px rgba(0, 0, 0, .7);
  --shadow-pop: 0 24px 60px -18px rgba(0, 0, 0, .7), 0 0 0 1px rgba(255, 255, 255, .08);
  --text: #f1eee8; --muted: #a3a6a0; --faint: #7d807b;
  --ink: #f1eee8; --on-ink: #17191a;           /* ink inverts to paper: still the boldest */
  --tomato: #d8532d;
  --plain: rgba(255, 255, 255, .07); --on-plain: #f1eee8;
  --good: #6cc59a; --bad: #f08a68;
  --dock: rgba(255, 255, 255, .08); --on-dock: #f1eee8;
  --pill: #f1eee8; --on-pill: #17191a;
  color-scheme: dark;
}
```

### 3.1 How to use the tones

| Tone | Meaning | Typical use |
|---|---|---|
| **Butter** `#f2c94c` | New, early, needs a look, highlight | First stage, "due" status, selection colour, `<mark>`, active-item dot, undo button |
| **Pine** `#2f5c50` | Progressing, healthy, calm | Middle stage, "in review", switches ON, the one coloured feature card per page, call bar |
| **Tomato** `#c8431f` | Hot, urgent, overdue, destructive | Late stage, "overdue", notification dot, danger button, highlighted bar in a chart |
| **Ink** `#17191a` | Final, strongest, primary action | Last stage, primary button, active tab pill, dock, toasts |
| **Good / Bad** | Success / error text and dots | "Paid", "Done", +% deltas / errors, −% deltas |

**Rules**
- A solid tone block always uses its matching `--on-*` colour for text. Never put `--text` on a tone.
- A tile sets `--t` / `--on` once, and every child reads from those (`color-mix(in srgb, var(--on) 30%, transparent)` for borders on the block).
- At most **one** large pine (or ink) feature block per screen.
- In charts, butter strokes use a darker `#d7a91b` so lines stay visible on paper.

### 3.2 Avatar tints (initials fallback)
`#f3d9a3` · `#cfe0d2` · `#f2c6b4` · `#d9d4ec` — pick by a hash of the person's id so a person keeps the same tint.

---

## 4. Typography

**Font:** Urbanist, weights 400–700. Load:
```html
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link href="https://fonts.googleapis.com/css2?family=Urbanist:wght@400..700&display=swap" rel="stylesheet" />
```

**Body:** `font: 500 14px/1.45 var(--font); -webkit-font-smoothing: antialiased;` (medium 500 is the default weight, not 400).

| Role | Size | Weight | Letter-spacing | Line-height |
|---|---|---|---|---|
| Page title (`.head__title`) | `clamp(28px, 2.6vw, 38px)` | 600 | `-.025em` | 1.04 |
| Hero number (KPI total) | `clamp(30px, 3vw, 42px)` / 38px in rings | 600 | `-.03em` | 1 |
| Drawer title | 22px | 700 | `-.02em` | — |
| Brand wordmark | 21px | 700 | `-.02em` | — |
| Stat value / tile amount | 21px | 600–700 | `-.01em` / `-.02em` | 1.1 |
| Modal title | 20px | 700 | `-.015em` | — |
| Tile title | 19px | 600 | `-.015em` | 1.14 |
| Card title | 15px | 600 | `-.005em` | — |
| Body / buttons / tabs / menu items | 13.5px | 600 (controls) / 500 (text) | — | 1.45 |
| Secondary text, labels, chips | 12.5px | 500–600 | — | — |
| Meta, table headers, status pills | 12px | 600 | — | — |
| Badges, axis labels, kbd | 11–11.5px | 600–700 | `.01em` | — |
| Group labels (UPPERCASE) | 11.5px | 700 | `.06em` | — |

**Rules**
- Headings are **tight** (negative tracking), body text is normal.
- All numbers that change or align use `font-variant-numeric: tabular-nums` (class `.num` / `.tnum`).
- Secondary text = `--muted`. Hints/axes = `--faint`. Never use opacity for grey text on paper (opacity is fine on solid tone blocks: `.78` / `.72` / `.65`).
- Truncate with `white-space: nowrap; overflow: hidden; text-overflow: ellipsis;` or `-webkit-line-clamp: 2` for titles.
- On phones, form inputs are **16px** so iOS doesn't zoom.

---

## 5. Spacing, Radius, Elevation

### Spacing scale
Base gap **16px** (`--gap`). Common values: `2 · 4 · 6 · 8 · 10 · 12 · 14 · 16 · 18 · 22 · 24 · 26 · 36`.

| Where | Value |
|---|---|
| Card padding | 18px |
| Drawer padding | 24px (18px on phones) |
| Modal form padding | 22px |
| Grid gap between cards | 16px |
| Gap between tiles inside a card | 10–12px |
| Card head → body | 14px |
| Page head → content | 24px |
| Top bar → page head | 26px |
| Table cell | 12px (th 10px 12px) |
| Icon ↔ label in controls | 8px |

### Radius
| Token | Value | Used on |
|---|---|---|
| `--r-ctl` | 999px | buttons, inputs, chips, tabs, segmented control, toast, dock, badges |
| `--r-card` | 26px | cards, columns, modal (also 24px finder, 28px drawer) |
| `--r-tile` | 22px | solid colour tiles, dashed placeholders |
| — | 18px | popovers, inner fact panels |
| — | 14–16px | form fields (14px), list rows, well panels |
| — | 12px | menu items, bars, tooltips, brand mark |
| — | 7–8px | checkbox (7px), kbd (8px) |
| — | 50% | icon buttons, avatars, dots |

### Elevation (only three levels)
1. **Flat** — `--well` background, no shadow (tracks, recessed panels).
2. **Pane** — `background: var(--glass); border: 1px solid var(--rim); box-shadow: var(--shadow);` (cards, columns).
3. **Pop** — `background: var(--glass-3); box-shadow: var(--shadow-pop);` (popovers, dialogs, tooltips, toast, focused card).

Solid tiles get their own soft drop: `0 1px 0 rgba(255,255,255,.18) inset, 0 14px 24px -20px rgba(30,20,10,.5)`.

**No `backdrop-filter` on cards** (the mesh is already soft; blur would cost a layer per card). Blur is allowed only on: popovers in light mode (`16px`), the dock in dark mode (`18px`), and the dialog backdrop (`6px`).

---

## 6. Background: the Mesh

Every app has the drifting mesh behind the content:

```html
<div class="mesh" aria-hidden="true"><i class="mesh__a"></i><i class="mesh__b"></i><i class="mesh__c"></i></div>
```
```css
.mesh { position: fixed; inset: 0; z-index: -1; overflow: hidden; pointer-events: none; }
.mesh i { position: absolute; border-radius: 50%; filter: blur(60px); opacity: .95; will-change: transform; }
.mesh__a { width: 62vmax; height: 62vmax; left: -18vmax; top: -24vmax;   background: radial-gradient(closest-side, var(--mesh-a), transparent); }
.mesh__b { width: 70vmax; height: 70vmax; right: -24vmax; bottom: -30vmax; background: radial-gradient(closest-side, var(--mesh-b), transparent); }
.mesh__c { width: 46vmax; height: 46vmax; right: 8vmax; top: -16vmax;    background: radial-gradient(closest-side, var(--mesh-c), transparent); }
```
Each blob drifts slowly with one long, looping GSAP tween (transform only). Static under reduced motion.

---

## 7. Layout & App Shell

```
┌──────────────────────────────────────────────────────────────┐
│ [■ brand]        ( Tab  [■Active■]  Tab  Tab )   (○)(○)(👤)  │  ← top bar: grid auto | 1fr | auto
│ ┌──┐                                                         │
│ │⌕ │  Page Title     (◎) 1,284  (◎) $48.2k  (◎) 92%  [Btn]  │  ← page head: title + stats + actions
│ │+ │                                                         │
│ │★ │  ┌──────────────── card ────────┐ ┌──── card ────┐      │
│ │▦ │  │                              │ │              │      │  ← 12-col bento grid
│ │──│  └──────────────────────────────┘ └──────────────┘      │
│ │⚙ │                                                         │
│ │☾ │                                                         │
│ └──┘ ← floating dark dock (left, vertically centred)         │
└──────────────────────────────────────────────────────────────┘
```

### Shell
- `.app` max width `1840px`, centred. Left padding = `dock-x + dock-w + gutter` so content clears the dock and the space either side of the content is equal.
- **Top bar**: brand (38px ink square with logo + lowercase wordmark), centred **tab bar** with a travelling ink pill, tools on the right (glass icon buttons + 44px avatar).
- **Dock**: fixed, dark ink pill on the left, 44px round buttons at `.74` opacity (1 on hover/active), tooltip to the right, separator line, settings + theme toggle at the bottom. Active item gets a 5px butter dot.
- **Main**: one `<section class="view" data-view="…">` per page; only one visible.
- **Overlay layers** (siblings of `.app`): `.scrim`, `.pop-layer`, `<dialog class="finder">`, `<dialog class="modal">`, `<dialog class="drawer">`, `.toast`.

### Page head (every page starts the same)
- Optional back button (48px glass icon button) → title (can be two lines) → up to **three** KPI stats → actions pushed to the far right (`margin-left: auto`).
- Stats sit next to the title at a measured gap (`clamp(28px, 4vw, 72px)`); they never float to the far edge.
- Stat = 46px glass circle icon + value (21px/600, counts up) + optional badge + 12.5px muted label (max 150px).

### Grids
- Dashboards use a **12-column bento** with `grid-template-areas` (asymmetric: a wide chart + a tall tile panel, then a row of three).
- Lists of entities: `repeat(auto-fill, minmax(250px, 1fr))`.
- Detail pages: `minmax(0,1fr) minmax(0,1fr) minmax(320px,360px)` (content + content + profile rail).
- Two-panel pages: `minmax(0, 2fr) minmax(280px, 1fr)`.
- Always `minmax(0, 1fr)`, never bare `1fr`, so long content can't blow out a column.

### Z-index scale
| Layer | z |
|---|---|
| Mesh | -1 |
| Dock | 30 |
| Scrim | 55 |
| Focused card | 60 |
| Call bar / persistent status bar | 70 |
| Popover layer | 80 |
| Floating "+$" numbers | 90 |
| Toast | 95 |
| Skip link | 100 |

---

## 8. Iconography

- 24×24 viewBox, **stroke only**: `fill: none; stroke: currentColor; stroke-width: 1.7; stroke-linecap: round; stroke-linejoin: round;`
- Default size **18px** (`.ico`), 16px in small buttons, 17px in buttons, 22px in brand mark (stroke 2.2), 28px in empty states (opacity .7).
- Always `aria-hidden="true"` on the SVG; the button carries the `aria-label`.
- Drawn in one consistent hand: rounded rects with `rx="2.5–3"`, simple geometry. Channel/brand glyphs are simplified marks, not official logos.
- Brand colours for channel glyphs only: WhatsApp `#1f9d55`, Slack `#8a3f8d`, LinkedIn `#0a66c2`, Discord `#5865f2` (lighter variants in dark mode).

---

## 9. Components

### 9.1 Buttons
| Class | Look | Use |
|---|---|---|
| `.btn.btn--ink` | 42px pill, ink fill, cream text, 600 13.5px | **Primary** action (one per area) |
| `.btn.btn--ghost` | 42px pill, `--line-2` border, `--glass` fill | Secondary / Cancel |
| `.btn.btn--danger` | tomato fill | Destructive confirm |
| `.btn--sm` | 34px, 12.5px | Inside cards / toolbars |
| `.ibtn` | 40px circle, `--line-2` border, transparent | Icon-only action |
| `.ibtn--glass` | glass fill + rim | Top bar tools |
| `.ibtn--sm` / `--lg` | 32px / 48px | Dense rows / back button |
| `.ibtn[aria-pressed="true"]` | ink fill | Toggle on |

Hover: ink → `brightness(1.15)` (dark mode `.92`); ghost/icon → `--glass-2`. Disabled: `opacity: .45; cursor: not-allowed`. Every icon-only button needs `aria-label` + `title`. Buttons with class `.magnetic` lean toward the pointer (desktop only).

### 9.2 Inputs
- **Pill input / search**: 42px, `999px`, `--line-2` border, `--glass-2` fill, 16px padding. Focus = border turns `--text` (no glow ring).
- **Form field** (in dialogs): label (12.5px/600 muted) → control (min-height 44px, **radius 14px**) → hint (12px faint). Two-column grid; `.field--wide` spans both; one column on phones.
- **Checkbox**: 20px, radius 7px, `1.5px --line-2` border; checked = ink fill with cream tick.
- **Switch**: 44×26 pill, `--line-2` off, **pine** on, white 20px knob sliding 18px.
- **Segmented control** (`.seg`): `--well` track, 3px padding, buttons 12.5px/600 muted; selected = `--text` with a `--glass-3` travelling pill underneath.
- **Chip** (filter): 30px pill, glass-2 + line; pressed = ink.

### 9.3 Card
```html
<section class="card">
  <header class="card__head">
    <h2 class="card__title">Revenue</h2>
    <div class="card__tools"><!-- seg, ibtn --><button class="ibtn" aria-label="Expand">↗</button></div>
  </header>
  <!-- body -->
</section>
```
- Glass pane, 26px radius, 18px padding, head min-height 40px.
- The ↗ expand button lifts the card into a centred, fixed "focus" view (`.card.is-focus`: `--solid` bg, pop shadow, scrim behind) using **GSAP Flip**; a dashed placeholder (`.card-ph`) holds its spot.
- A **feature card** may be solid pine with cream text (one per page); its controls use `color-mix(in srgb, currentColor 26%, transparent)` borders.

### 9.4 Solid tile (the hero object)
The main entity of the app (deal, task, order, ticket…) is a **solid colour block**:
- Radius 22px, padding `14px 14px 14px 16px`, min-height ~152–176px.
- Background = tone of its state; text = matching `--on-*`.
- Layout: top row (date at `.78` opacity + round "more" button) → title (19px/600, 2-line clamp) → sub-line (12.5px, `.78`) → footer pushed down (amount 21px/700 + avatar stack).
- Whole tile is clickable via a stretched `::after` link; buttons inside sit above it (`z-index: 2`).
- Draggable tiles: `cursor: grab`, pressed state `.82` opacity, placeholder = `--well` + inset dashed line.

### 9.5 Pills, badges, status
- **Badge**: 11px/700, `3px 9px`, pill; `--butter | --pine | --tomato | --plain`.
- **Stage pill** (`.spill`): `--well` bg, 12px/600, 8px dot in the stage colour.
- **Status** (`.status`): `--well` bg, 7px dot — paid/done = good, due/active = butter, overdue = tomato + red text, review = pine, default = faint.
- **Dot badge** (unread): 8px tomato, `0 0 0 2px var(--bg)` ring.

### 9.6 Avatars
Sizes: xs 22 · sm 28 · md 36 · lg 48 · xl 120. Round, `object-fit: cover`. Photo when available, else initials (700) on a tint. Stacks overlap by `-8px` with a 2px ring in the surface colour (`--stack-ring`).

### 9.7 Tables
- Full width, `border-collapse: separate`, 13.5px.
- `th`: 12px/600 muted, left aligned, bottom hairline; sortable headers are buttons, sorted column turns `--text`.
- `td`: 12px padding, hairline between rows, none on the last.
- Row hover = `--well`. Numbers right-aligned (`.r`) and tabular.
- Person cell: avatar + bold name + 12px muted sub-line.
- Wrap in `.table-wrap { overflow-x: auto }`. On phones, rows become stacked mini-cards via `grid-template-areas`.

### 9.8 Charts
- Grid lines: `--line`, dashed `3 4`. Axis text 11px muted.
- Lines: 2.5px, round caps; comparison/forecast lines dashed `5 6` at 2px.
- Area fill: gradient from tone at **22%** opacity to 0.
- Points: filled tone, `--bg` stroke 2.5px. Crosshair: `--line-2` 1px.
- Tooltip: `--glass-3`, pop shadow, 12px radius, 12px text, rows of `● label … value`.
- Bars: rounded 12px inside a `--well` track; one highlighted bar in tomato, rest ink at `.82`.
- Donut / ring: 15–16px stroke, `--well` track, big centred number.
- Stacked bar: segments with 4px gaps, 12px radius each, legend table below.
- Meters: 8px pill track (`--well`); fill scales on X from the left (**never animate width**).
- Charts redraw at most once per frame through the shared GSAP ticker; they're focusable with a visible outline.

### 9.9 Overlays
| Component | Spec |
|---|---|
| **Popover / menu** | Fixed in `.pop-layer`, 18px radius, 6px padding, `--glass-3` (light: white .9 + 16px blur), min 200 / max 360px. Positions under its anchor (flips above if no room), stays 12px inside the viewport. Menu items: 13.5px/600, 12px radius, hover `--well`, danger in `--bad`. One open at a time; closes on outside click, Escape (focus returns), scroll, resize. Arrow keys move between items. |
| **Modal (form)** | Native `<dialog>`, max 560px, 26px radius, `#f7f5f0` in light. Head (20px/700 title + muted sub + close) → 2-col field grid → error line (`role="alert"`) → right-aligned Cancel (ghost) + Submit (ink/danger). On phones: **bottom sheet** (28px top radius, grab handle, scrolling body, sticky footer, full-width buttons). |
| **Drawer** | Native `<dialog>`, right side, 12px from edges, max 460px, 28px radius. Absolute close button top-right. Phones: bottom sheet, max 88dvh. |
| **Command palette** (⌘K) | `<dialog>` 620px, 12vh from top, 24px radius. 17px input + `esc` kbd, grouped results (UPPERCASE 11.5px group labels), 36px round lead icon/avatar per row, selected row = `--well`. |
| **Toast** | Bottom centre, ink pill, cream 13.5px/600 text, icon left, optional butter **Undo** button. Auto-hides after 2.6s (5s with undo). |
| **Backdrop** | `rgba(20,18,16,.26)` + 6px blur (dark: `rgba(0,0,0,.6)`), fades in .3s. |
| **Empty state** | Centred, 28px icon at .7, 600 title, 13px muted text (max 300px), optional action. Always write *what to do next*. |

---

## 10. Motion

**Library:** GSAP. **Easing token (CSS):** `--ease: cubic-bezier(.2, .8, .2, 1)`.

### Laws
1. **Only `transform` and `opacity` animate.** Never width, height, top, left. (Pills use `clip-path`, which is paint-only.)
2. **GSAP owns transforms.** CSS never transitions a property GSAP tweens. CSS transitions only for colour/opacity hover states (`.15–.2s`).
3. **Every duration goes through `dur()`** which returns `0` under `prefers-reduced-motion`. States still land, just instantly.
4. Always `clearProps` after entrances so hover and layout aren't left with inline transforms.
5. One ticker: charts and anything per-frame hook into `gsap.ticker`, no extra `requestAnimationFrame` loops.

### Vocabulary (reuse these, don't invent new ones)
| Name | What happens | Duration / ease |
|---|---|---|
| `riseTitle` | Page title letters rise from a per-word mask (`yPercent 115 → 0`, `rotation 6 → 0`) | 0.85s `power4.out`, stagger 0.022 |
| `landCards` | Cards land in reading order: `opacity 0, y 34, scale .985` → rest | 0.9s `power3.out`, stagger 0.07 |
| `fileIn` | Rows / small items after their card: `opacity 0, y 12` → rest | 0.55s `power3.out`, stagger 0.045 |
| `deal` | Colour tiles dealt like cards: `y 40, rotation ±3°, scale .94` → rest | 0.8s `back.out(1.4)`, stagger 0.06 |
| `pop` | Small thing arrives with overshoot: `scale .6 → 1` | 0.6s `back.out(3)` |
| `bump` | A changed figure lifts (`y -4, scale 1.06`) + flashes tomato | 0.55s `back.out(2.4)` |
| `floatUp` | "+$12,400" rises off a number and fades | 0.35s in, 0.8s out |
| `countTo` | Numbers roll through their formatter ($ stays $) | 1.2–1.4s `power3.out` |
| `squish` | Pressed button's inner icon: `scale .72 → 1` | 0.55s `back.out(3)` |
| `magnetic` | `.magnetic` buttons lean toward pointer (×0.24 / ×0.3) | quickTo 0.5s |
| `hoverLift` | `[data-lift]` items rise 4px on hover (after page settled) | 0.45s `power3.out` |
| `slidePill` | Tab/segment pill: two clip edges move separately (leading edge 0.55s `power3.inOut`, trailing 0.36s `power3.out`) so it stretches and gathers | — |
| Popover open / close | `opacity 0, scale .94, y -4` → rest / `scale .96` out | 0.32s `back.out(1.8)` / 0.16s `power2.in` |
| Dialog open / close | `y 18, scale .97` (sheet: `y 80`, drawer: `x 60`) → rest | 0.45s `back.out(1.5)` / 0.22s `power2.in` |
| Toast | `y 18, scale .96` → rest | 0.45s `back.out(1.8)` |
| Page change | Old page `opacity 0, y -8` | 0.18s `power2.in`, then new page enters |

### Choreography
- **App load:** content hidden until JS is ready (`html.js .app { visibility: hidden }`, with a 4s failsafe). One timeline: mesh breathes in → top bar & dock file in → tab pill finds its tab → page `enter()`.
- **Page enter:** title rises → stats file in (+0.12s) → numbers count (+0.15s) → cards land → contents file in.
- **Data change:** update in place; changed numbers `bump` or `countTo`; never re-run the whole entrance.
- Focus moves to the page title (`tabindex="-1"`) after navigation.

---

## 11. Theming

- Theme stored in `localStorage` (`<app>:theme` = `light | dark | system`) and applied **before first paint** by an inline script in `<head>` that sets `document.documentElement.dataset.theme`. No flash.
- Toggle lives at the bottom of the dock (moon in light, sun in dark).
- Set `<meta name="theme-color" content="#ebe8e1">` and update it with the theme.
- Dark mode specifics: ink inverts to paper (`#f1eee8`), dock becomes translucent with blur + hairline, chart pine lines become `#6cc59a`, tones get lighter "on" text where contrast needs it.

---

## 12. Responsive

| Breakpoint | Changes |
|---|---|
| **> 1180px** | Full layout: tabs centred in top bar, side dock, 12-col bento |
| **≤ 1180px** | Tabs drop to a second row (left aligned), dock-x 14px, bento → 6 cols, side rails go under |
| **≤ 900px** | Two-panel pages stack |
| **≤ 760px (phones)** | Dock becomes a **bottom bar** (centred pill, safe-area aware) with a "More" menu for secondary actions · tabs scroll horizontally edge-to-edge with faded edges · stats become a 2-col grid · single-column grids · modals & drawers become **bottom sheets** · toast sits above the dock · inputs 16px |
| **≤ 480px** | Stat icons hidden, page actions take full width |
| **≤ 374px** | Dock gaps removed, buttons 40px (fits 320px screens) |
| **Landscape phone** (`max-height: 500–560px`) | Slim side dock (40px buttons), tighter top bar, 3-col stats |
| **`pointer: coarse`** | Every control ≥ **44px** on its short side; inline links get padding + negative margin for a bigger hit area |
| **`hover: none`** | Remove sticky hover tints; use `:active` instead |

Always use `100dvh`, `env(safe-area-inset-*)` and `viewport-fit=cover`. Horizontally scrolling rows (chips, tabs, filters) get a mask fade at both edges so they read as scrollable.

---

## 13. Accessibility (non-negotiable)

- Skip link (`.skip`) as the first focusable element.
- `:focus-visible { outline: 2px solid var(--text); outline-offset: 2px; }` — on solid blocks use `outline-color: currentColor` / `var(--on)`.
- Icon-only buttons: `aria-label` + `title`. Decorative SVGs: `aria-hidden="true"`.
- Use native `<dialog>` with `showModal()` for focus trapping, Escape and inert background; clicking the backdrop closes.
- Menus: `role="menu"` + `menuitem` / `menuitemradio`, arrow keys, focus starts on first item, Escape returns focus to the trigger.
- Toggles use `aria-pressed`; switches `role="switch"` + `aria-checked`; expanders `aria-expanded`; current nav `aria-current="page"`.
- Split-letter titles keep the full text in `aria-label`, letters `aria-hidden`.
- Toasts / live status: `role="status" aria-live="polite"`. Form errors: `role="alert"`.
- Combobox search: `role="combobox"`, `aria-controls`, `role="listbox"`, `aria-selected`.
- Colour is never the only signal: status pills have text, stages have names.
- `prefers-reduced-motion`: all durations 0, CSS transitions/animations 0s.
- Don't autofocus the first field on touch devices (keyboard would cover the form).

---

## 14. Content & Formatting

- **Voice:** short, calm, human. Sentence case everywhere ("Log a call", not "Log A Call"). Brand wordmark lowercase.
- **Errors say what to do:** "Pipeline couldn't load. Check your connection and try again."
- **Required field error:** "`<Label>` is required."
- **Confirmations** offer **Undo** instead of "Are you sure?" whenever the action is reversible.
- **Numbers** (`Intl.NumberFormat('en-US')`): `1,284` · money `$12,480` · compact `$48.2K` / `$1.25M` · percent `92%` / `9.4%`.
- **Dates:** `Oct 27` (add year only if not current) · times `3:30 PM` · relative `just now`, `5 min ago`, `3 h ago`, `2 d ago`, `in 3 d`, then the date · day labels `Today`, `Tomorrow`, `Yesterday`, `Mon, Oct 27`.
- Keyboard shortcuts are shown in `<kbd>` (600 12px, 8px radius, line-2 border). ⌘K always opens search.

---

## 15. Code Conventions

- **BEM-ish class names:** `.block`, `.block__element`, `.block--modifier`. State classes `is-*` (`is-focus`, `is-over`, `is-empty`, `is-hi`).
- Page CSS is scoped: `[data-view="pipeline"] .pl-board { … }` with a short page prefix (`ov-`, `pl-`, `cx-`, `fin-`…).
- Tokens only on `:root`; components read tokens or local custom props (`--t`, `--on`, `--tile`, `--stack-ring`, `--arc`).
- Use `color-mix(in srgb, <token> N%, transparent)` for tints instead of new colours.
- Each page module exports `{ title, mount(root), enter(ctx), leave?() }`: `mount` builds once, `enter` plays the entrance or responds to params, `leave` closes floating things.
- Shared helpers live in `ui.ts` (formatting, icons, avatar, head, card, segmented, popover, menu, form, drawer, toast) and `motion.ts` (the motion vocabulary). Pages never duplicate them.
- A single store with `commit()` + subscriptions; pages update in place on data change.

---

## 16. Do / Don't

| ✅ Do | ❌ Don't |
|---|---|
| Use the four tones to mean something | Add new brand colours or gradients on components |
| Pill-shaped controls, 22–26px containers | Square corners or 4–8px "default" radii on cards |
| Glass panes with a lit rim | Heavy borders, drop shadows on everything |
| One ink primary button per area | Several competing dark buttons |
| Animate transform/opacity with the shared vocabulary | Animate width/height/top/left or use random easings |
| Count numbers up, bump them when they change | Let numbers jump silently |
| Bottom sheets and a bottom dock on phones | Shrink the desktop layout |
| 44px touch targets | Tiny icon buttons on touch screens |
| Undo after destructive actions | "Are you sure?" for everything |
| Test light **and** dark | Hard-code `#fff` / `#000` |

---

## 17. New App Checklist

- [ ] Paste the tokens (§3) and base reset; load Urbanist.
- [ ] Add the mesh background (§6) and the no-flash theme script (§11).
- [ ] Build the shell: top bar (brand + tab pill + tools), floating dock, `<main>` with views, overlay layer, dialogs, toast (§7).
- [ ] Every page opens with the page head: title + up to 3 counting stats + actions.
- [ ] Map the app's main entity states to butter → pine → tomato → ink (+ good for done, faint for lost/archived).
- [ ] Use only the components in §9; extend with modifiers, not new styles.
- [ ] Wire the motion vocabulary (§10) through `dur()`; check reduced motion.
- [ ] Check every breakpoint in §12, including 320px and landscape phone.
- [ ] Run the accessibility list in §13.
- [ ] Verify both themes.
