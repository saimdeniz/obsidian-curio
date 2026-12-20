# Curio — Editorial Archive & Analytics Studio for Obsidian

**Curio** turns any folder, tag, or YAML property collection in your Obsidian Vault into a **schema-driven analytics studio, visual library, calendar, history journal, collection hub, activity tracker, awards showcase, and customizable dashboard** — with **zero hardcoded property names** and **100% local Vault data**.

Whether you track games, books, films, comics, research papers, projects, workouts, or daily habits, Curio automatically discovers your YAML frontmatter schema and builds tailored visualizations, filters, formulas, physical shelves, and interactive views around your own properties.

![Curio Dashboard](docs/media/dashboard.png)

---

## Core Philosophy

- **Zero Hardcoding (Schema-First):** Never forces fixed frontmatter names like `genre`, `rating`, or `status`. Point a Space at any folder, tag, or property filter and Curio discovers every property's type (`text`, `number`, `date`, `boolean`, `list`, `url`, `image`) directly from your Markdown notes.
- **100% Local & Non-Destructive:** Reads your existing Obsidian Markdown & YAML frontmatter directly through Obsidian's metadata cache. Inline edits, favorites, ratings, and note updates write back cleanly without altering your formatting or YAML ordering.
- **Editorial Design Language:** High-contrast broadsheet typography, 12-column responsive grids, full-bleed atmospheric section bands, **System / Dark / Light** theme modes (following Obsidian live), **Centered or Full-Width** content layout, a **16M custom accent color engine**, optional solid/gradient backdrops, and subtle **Seasonal Ambient** overlays.
- **Responsive & Keyboard-First:** Adapts fluidly across desktop monitors, narrow Obsidian split panes, and mobile viewports — with `Ctrl/Cmd + K` Quick Switcher, `Ctrl/Cmd + F` in-pane search focus, and native Obsidian `1.13+` declarative Settings Search support.
- **Bilingual UI:** Built-in **English** and **Türkçe** localization (`Settings → Appearance`).

---

## Views & Capabilities

### 1. Dashboard (Customizable Home)
A living home screen for every Space combining an editorial **Hero Banner** (with local media upload and an optional draggable/resizable **Banner Mascot / Sticker**), a **1–6 tile customizable KPI ribbon**, a **colorful 12-month Year-to-Date (YTD) Tempo Strip**, a **Last 30 Days** momentum tracker, embedded **Stats widgets**, and modular **Poster Shelves**.

- Built-in & rule-driven shelves: **In Progress**, **Upcoming**, **Recently Logged**, **On This Day (Past Years)**, **Pinned Library View**, and **Custom Shelves** (`property_match`, `date_span`, `date_upcoming`, `date_recent`, `date_on_this_day`, `all`).
- Full-width or half-width (50/50 side-by-side) block layout with live drag/reorder and display controls (**Card Size · Aspect Ratio · Cover/Contain**).
- Every KPI tile, YTD month bar, and shelf link drills straight into an accurately pre-filtered **Library**, **Calendar**, or **History** view.

*(See the hero showcase above for the full Dashboard view.)*

---

### 2. Library (Bases-Style Explorer & Physical Shelves)
A fast, visual explorer for browsing, filtering, grouping, and organizing thousands of notes in a Space.

- **4 Layouts (`Cards · Table · Bookshelf Spines · Game/Media Boxes`):** Switch seamlessly between responsive poster grids, structured inline-editable data tables, and physical shelf views driven by your own properties (e.g. spine thickness by `pages` or brand bands by `storefront` / `publisher`).
- **Cover & Shelf Studio (`Settings → Spaces → Cover & Shelf`):** Customize cover corners with drag-and-drop multi-slot badges (row or stack), bind any Space property's real values to **Lucide icons**, uploaded **PNG/SVG logos**, or custom brand colors, and attach a **Dynamic Cover Progress Bar** computed from any two numeric properties (e.g. `pagesRead / pages` or `playTime / hltbMain`).
- **Saved Views & Multi-Layer Filters:** Save unlimited custom views per Space with nested `AND`/`OR` filter groups (`All views` & `This view`), relative date operators (`last 7/30/90 days`, `this month`, `this year`, `next 30 days`), Obsidian Bases-style zero-shift Sort/Group/Filter/Properties popovers, in-place Properties drag-reordering, and column summary footers (`count`, `sum`, `avg`, `min`, `max`, `filled`, `empty`).
- **Inline Table Editing & Grouped Pagination:** Double-click table cells to edit text, numbers, booleans, dates, or tags/lists inline; switch globally between **Endless Scroll** and **Pagination** (`Settings → Appearance`).
- **Filtered Serendipity:** Pick a random record respecting your active Library filters via Command Palette (`Pick Random Record`).

![Library Explorer](docs/media/library.png)

---

### 3. Stats & Cross-Space Overview (14 Analytical Widgets)
Build multi-tab analytics dashboards tailored to each Space with **atmospheric full-bleed section bands**, a **12-column drag-and-drop grid**, a **2–5 card Index Strip**, and global **All Time | Year | Month** scoping (with inline year/month period jumper and date-role switcher).

| Category | Widget | What It Visualizes |
| :--- | :--- | :--- |
| **Time & Activity** | **Timeline (`activity`)** | Monthly, weekly, or yearly bars/area with Count, Average, or Sum Y-axis, optional Stack By, and 4-step intensity ramp |
| | **Calendar Heatmap (`heatmap`)** | 52-week annual matrix or full-width monthly calendar grid (count or numeric-weighted) |
| | **Weekday Pattern (`weekday`)** | Mon–Sun activity distribution with optional category stacking |
| | **Last 30 Days (`last_30_days`)** | Rolling 30-day bar pulse with active days, peak day, weekly pace, and category split |
| | **Activity Streak (`streak`)** | Current streak, longest streak, date ranges, and interactive 30-day pulse ribbon |
| **Categories & Ranks** | **Distribution (`distribution`)** | Adaptive Donut, Horizontal Bar, Vertical Bar, or Pill Cloud with Include/Exclude filters and `+N more` directory modal |
| | **Treemap (`treemap`)** | Proportional area tiles weighted by count or any numeric/formula property |
| | **Ranking (`ranking`)** | Top/bottom records ranked with `#1–#3` accented badges (Donut, H-Bar, V-Bar, Pills) |
| | **Funnel (`funnel`)** | Ordered pipeline stages with left-accented framed steps |
| | **Cross-Tab Matrix (`crosstab`)** | 2D row × column heat matrix with automatic year bucketing for dates and 2-rule AND drill-down |
| **Numeric & KPIs** | **Histogram (`histogram`)** | Numeric bucket distribution or duration spans with P95 outlier trimming and median/P75/P90 summary |
| | **Score Distribution (`score_dist`)** | Auto-scaled score histogram (5, 10, 100, or custom scale) with average, mode, and top-tier stats |
| | **KPI Metric (`metric`)** | Hero metric card with 12-month sparkline, optional Goal & Pacing tracker, and Period-over-Period comparison |
| | **Formula (`formula`)** | Live expression KPI (`playtime / 60`, `if(...)`, `today()`, `len(...)`, `lookup(...)`) with sparkline |

- **Per-Widget & Band 16M Accent Colors:** Assign custom section band palettes or individual widget accents from a 2D HSL picker with live 60fps preview.
- **In-Widget Field Tabs & Drill-Downs:** Attach up to 4 alternate properties to any widget to flip perspectives in place, and click any bar, slice, or cell to open a clean isolated Library or Addon drill-down.
- **Cross-Space Overview:** Toggle **Overview** in the Stats header to compare **Archive Mix**, **Cross-Space Activity**, **Unified Heatmap**, and **Pinned Widgets** across all Spaces at once.

![Stats Analytics Dashboard](docs/media/stats.png)

---

### 4. Calendar (Grid · List · Agenda · Year)
A visual release & activity calendar with a collapsible mini-month sidebar, scroll-linked active-week/day focus, and **drag-and-drop rescheduling** (drag any card onto another day to update its YAML date).

- **4 Modes:** Full-width **Grid**, **List**, **Agenda**, and **Year** overview.
- **Saved Date Presets:** Save one-click calendar profiles in the sidebar (e.g. switch instantly between a `releaseDate` calendar and a `startDate + endDate` activity calendar).
- **Dual Date Layer & Visibility Rules:** Overlay a secondary date property, fade or hide entries matching any property rule, and tune poster display controls per Space.

![Calendar Cover Grid](docs/media/calendar.png)

---

### 5. History (Interactive Heatmap · Ledger · Poster Stream)
Chronological activity journal for any Space with start/end date tracking.

- **Interactive Annual Heatmap:** Built-in 52-week heatmap header with year switcher, streak stats, and clickable month/day jump pills.
- **Customizable Ledger & Poster Layouts:** Switch between a dense editorial ledger with **user-selectable metadata columns** and normalized 5★ half-star ratings, or a visual day-grouped **Poster Stream**.
- **On This Day & In Progress:** Automatically surfaces past-year anniversaries and currently active items (`startDate` present, `endDate` empty) with elapsed day counters.

![History Ledger & Heatmap](docs/media/history-ledger.png)

<details>
<summary>History Poster Stream Layout</summary>

![History Poster Stream](docs/media/history-posters.png)

</details>

---

### 6. Collection Hub (Summary · Favorites · Ratings · Lists · Notes · Shelves)
A unified personal archive hub bringing your curated collections, scores, lists, reflections, and property taxonomies under one roof.

- **Summary:** 5-tile overview (`Favorites · Ratings · Lists · Notes · Shelves`) paired with viewport-adaptive preview strips that fill your screen cleanly with zero trailing gaps.
- **Favorites:** Curated favorites poster wall with optional **two-way YAML property sync** (`Settings → Spaces → General`) so existing frontmatter favorite flags work natively and persist directly in your Markdown files.
- **Ratings:** Half-star radial gauge, average & top-tier KPIs, interactive 10-step clickable score distribution chart, and auto-scaled poster wall (normalizing 5, 10, 100, or custom rating scales).
- **Lists:** Build both **Manual** curated lists and **Dynamic** rule-driven lists with optional customizable completion progress tracking against any property rule.
- **Notes (Multi-Tab):** Extract written reviews, reflections, or logs from **multiple Markdown headings** (e.g. `## Notes`, `## Review`, `## Quotes`) or frontmatter properties — skipping empty templates, with full-text search and inline editing.
- **Shelves (Taxonomy Explorer):** Browse any list, tag, or text property as **Visual 3-Cover Collage Cards** or a high-speed **Dense Index**, with count thresholds and one-click drill-down into Library.

![Collection Summary Hub](docs/media/collection-summary.png)

![Ratings Gauge & Distribution](docs/media/collection-ratings.png)

<details>
<summary>More Collection Views: Favorites, Multi-Tab Notes & Visual Shelves</summary>

![Collection Favorites](docs/media/collection-favorites.png)

![Multi-Tab Notes Feed](docs/media/notes.png)

![Visual Shelves Explorer](docs/media/shelves.png)

</details>

---

### 7. Activity & Annual Awards
- **Activity Hub:** Track your archive pace across **All · Logged · Ratings · Favorites · Lists · Notes** with year-over-year percentage deltas, daily averages, busiest month & top weekday insights, a Recent Activity stream, cumulative trend curve, and annual heatmap.
- **Annual Awards:** A year-by-year trophy showcase inspired by personal GOTY/BOTY lists — fully **domain-agnostic** with customizable award categories per Space (`Settings → Spaces → Awards`) and automatic **eligibility date filtering** so each year's nominees match your chosen date property.

![Activity Hub](docs/media/activity.png)

![Annual Awards Showcase](docs/media/awards.png)

---

### 8. Profile, Dual-Mode Side Inspector & Spaces Settings
- **Profile Hub:** Personal showcase with customizable header banner, local media upload, draggable/resizable **Banner Mascot / Sticker**, reorderable Profile tabs, Bento KPI cards, and embedded highlights.
- **Dual-Mode Side Inspector (`Studio` & `YAML`):** Slide-over editorial drawer for any record with instant mode switching, cover-mounted favorite toggle, half-star rating bar, **Add to List** popover, **View History** jump, **Pinned Readouts**, draggable **Quick Fields**, **Wikilink vs. Filter** configurable click/modifier behavior, **Referenced By** backlinks, an inline bottom **Note** editor, and opt-in Addon slots.
- **Spaces & Appearance Settings:** Manage unlimited independent Spaces (`General · Modules · Cover & Shelf · Awards · Formulas & Schema`), **Period Inclusion Rules**, Space cloning, and full JSON Backup/Import.

![Dual-Mode Side Inspector](docs/media/sidepanel.png)

<details>
<summary>Space Configuration (Settings → Spaces)</summary>

![Settings — Spaces & Schema Roles](docs/media/settings.png)

</details>

---

## Navigation, Multi-Leaf & Shortcuts

- **Global Quick Switcher (`Ctrl/Cmd + K`):** Instantly jump to any Space, Saved Library View, or record across your entire Vault from anywhere inside Curio.
- **Instant In-View Search (`Ctrl/Cmd + F`):** Focus the active pane's search box immediately across Library, History, Collection, Notes, Shelves, and Addon views.
- **Independent Multi-Leaf Tabs:** Open multiple Curio tabs side by side in Obsidian — each tab preserves its own active Space, View, and Time Scope independently.
- **Obsidian Command Palette:** Bind custom hotkeys in Obsidian's native **Settings → Hotkeys** for `Open Dashboard`, `Open Library`, `Open Calendar`, `Open Stats`, `Open History`, `Open Shelves`, `Open Stats Overview`, `Open Settings`, `Pick Random Record`, `Jump to Today`, `Previous Period`, and `Next Period`.
- **Full JSON Backup & Space Cloning:** Export/import your entire Curio configuration (all Spaces, themes, widgets, views, profiles, awards, lists, and layouts) or clone any Space setup in `Settings → Backup`.

---

## Addon Extension API & SDK (`v2`)

Curio includes an opt-in **Extension API** so independent Obsidian companion plugins can extend any Space cleanly while keeping Curio's core 100% domain-agnostic:

- **Zero-Touch Core & Central Management:** Enable/disable installed addons and link them to specific Spaces centrally in **Settings → Addons** (with native Obsidian `SecretComponent` styling and autocomplete suggesters).
- **Shared Addon Shell & Library Parity:** Addons mount under the top-bar **Addons** tab using Curio's shared Archive Banner, sub-tab switcher, Top Bar utility actions, inline linked Stats tabs, and **`api.ui.renderCollectionView`** (inheriting Saved Views, isolated `All views` + `This view` filters, Cards/Table/Shelf layouts, Display sliders, Pagination, Sort/Group/Properties, and Stats drill-down `Save as View` with zero duplicated UI).
- **Virtual Read-Only Record Fields (`registerRecordFields`):** Inject computed read-only fields into Curio's `SpaceIndex` (never written to YAML) to unlock all 14 native Stats widgets and Library/Addon filtering & sorting automatically.
- **Stats Index Metrics & Side Inspector Slots:** Register custom KPI tiles in the Stats Index Strip (`registerIndexMetric`) and contextual blocks or compact Hero corner badges in the Side Inspector (`registerInspectorSection` with `slot: 'body' | 'hero'`).

Build your own Curio addon using the developer guide and TypeScript definitions:
- [docs/ADDONS.md](docs/ADDONS.md) — Architecture, lifecycle, quick-start template, and best practices
- [docs/curio-api.d.ts](docs/curio-api.d.ts) — Complete TypeScript declarations for `CurioExtensionAPI` (`v2`)

---

## Installation (Manual / Local Testing)

1. Download or build the release artifacts: `main.js`, `styles.css`, and `manifest.json`.
2. Copy all three files into your Vault at:
   ```text
   <YourVault>/.obsidian/plugins/obsidian-curio/
   ```
3. Restart Obsidian (or reload plugins) and enable **Curio** under **Settings → Community Plugins**.
4. Open Curio from the left ribbon icon or Command Palette (`Curio: Open Dashboard`), then configure your first Space in **Settings → Spaces**.

---

## Development

```bash
# Install dependencies
npm install

# Run TypeScript type check
npm run typecheck

# Run ESLint (Obsidian Community Plugin rules)
npm run lint

# Run unit test suite (Vitest)
npm test

# Build production bundle into dist/
npm run build
```

### Project Structure

```text
docs/
├── ADDONS.md        # Curio Addon Extension API (v2) developer guide
├── curio-api.d.ts   # Public TypeScript SDK declarations
└── media/           # Editorial showcase screenshots

src/
├── core/            # SpaceIndex, QueryEngine, FormulaEngine, CoverStudio, ExtensionRegistry, ColorEngine, AmbientEngine
├── i18n/            # English & Turkish locales (100% key parity enforced by tests)
├── settings/        # Modular Settings tabs (Spaces, Cover & Shelf Studio, Awards, Profile, Appearance, Addons, Backup)
├── styles/          # 25 modular CSS files bundled into dist/styles.css
├── types/           # Strict TypeScript interfaces for Spaces, Views, Widgets, Lists, Awards & Settings
├── ui/              # Primitives, Dual-Mode SideInspector, WidgetBuilderModal, QuickSwitcher, FilterEditor
├── views/           # HomeDashboard, Library/Shelves, Calendar, Stats/Overview, History, Collection, Activity, Awards, Profile
└── widgets/         # 14 analytical widget renderers & shared WidgetCardChrome
```

---

## License

[MIT](LICENSE)
