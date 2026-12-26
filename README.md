# Curio — Editorial Archive & Analytics Studio for Obsidian

![Version](https://img.shields.io/badge/version-1.1.5-C4452B)
![Obsidian](https://img.shields.io/badge/Obsidian-1.7.0%2B-7C3AED)
![Privacy](https://img.shields.io/badge/network%20requests-0%20(100%25%20offline)-16A34A)
![License](https://img.shields.io/badge/license-MIT-blue)

**Curio** turns any folder, tag, or YAML property collection in your Obsidian Vault into a **schema-driven analytics studio, visual library, calendar, history journal, collection hub, activity tracker, awards showcase, and customizable dashboard** — with **zero hardcoded property names** and **100% local Vault data**.

Whether you track games, books, films, comics, research papers, projects, workouts, or daily habits, Curio automatically discovers your YAML frontmatter schema and builds tailored visualizations, filters, formulas, physical shelves, and interactive views around your own properties.

![Curio Dashboard](docs/media/dashboard.png)

---

## Core Philosophy & Privacy

- **Zero Hardcoding (Schema-First Spaces):** Never forces fixed frontmatter names like `genre`, `rating`, or `status`. Point a Space at any **folder**, **tag**, or **property** filter, assign a custom **Lucide icon**, define reusable **formulas**, and Curio discovers every property's type (`text`, `number`, `date`, `boolean`, `list`) straight from your Markdown notes.
- **100% Local & Offline (`0` Network Requests):** Curio makes zero external network requests and collects zero telemetry. Even custom theme palette extraction runs locally via an offline browser Canvas.
- **Non-Destructive YAML Handling:** Reads your existing notes through Obsidian's metadata cache and **never modifies your YAML frontmatter unless you explicitly edit a value**. When you do edit inline, Curio preserves your existing YAML key order and formatting.
- **Editorial Design & Bilingual UI:** High-contrast broadsheet typography, 12-column responsive grids, atmospheric section bands, **System / Dark / Light** modes, **Centered or Full-Width** layout, **27 modular CSS files**, and built-in **English** and **Türkçe** localization (`Settings → Appearance`).

---

## Views & Capabilities

### 1. Dashboard (Customizable Home)
A living home screen for every Space combining an editorial **Hero Banner** (with local media upload and an optional draggable/resizable **Banner Mascot / Sticker**), a **1–6 tile customizable KPI ribbon**, a **12-month Year-to-Date (YTD) Tempo Strip**, a **Last 30 Days** momentum tracker, embedded **Stats widgets**, and modular **Poster Shelves**.

- Built-in & rule-driven shelves: **In Progress**, **Upcoming**, **Recently Logged**, **On This Day (Past Years)**, **Pinned Library View**, and **Custom Shelves** (`property_match`, `date_span`, `date_upcoming`, `date_recent`, `date_on_this_day`, `all`).
- Full-width or half-width (50/50 side-by-side) block layout with drag/reorder and live display controls (**Card Size · Aspect Ratio · Cover/Contain**).
- Every KPI tile, YTD month bar, and shelf link drills directly into a pre-filtered **Library**, **Calendar**, or **History** view.

---

### 2. Library (Windowed Virtual Explorer & Physical Shelves)
A high-speed explorer built on an **O(log N) windowed virtualizer** (`VirtualList` & `VirtualPosterGrid`) for browsing, filtering, grouping, and batch-editing thousands of notes smoothly.

- **4 Layouts (`Cards · Customizable Bookshelf Spines · Game/Media Boxes · Bases-Style Table`):** Switch between virtualized poster grids, a redesigned **Bases-style inline-editable Table** (with resizable columns and column summary footers: `count`, `sum`, `avg`, `min`, `max`, `filled`, `empty`), and **Physical Shelves** with configurable shelf materials (`hairline`, `walnut`, `oak`, `slate`, `alcove`), spine finishes (`matte`, `ribbed`, `foil`, `linen`), spine color modes (`palette`, `cover`, `stripe`), property-driven spine thickness, and face-out favorites.
- **Cover & Shelf Studio (`Settings → Spaces → Cover & Shelf`):** Place drag-and-drop multi-slot badges in any cover corner with auto-responsive sizing (`auto`, `xs`–`lg`), multi-value styles (`capsule`, `grid`, `counter`), optional **click-to-edit interactive badges** (`popover` or 1-click `cycle`), a **frosted-glass Visual Style Popover** (`Lucide Icon | Logo | Text Only` + transparent swatch), and a **2-property Cover Progress Bar**.
- **Bulk Multi-Select Action Bar:** Select multiple records directly in Library to batch-edit frontmatter properties, add to lists, or toggle favorites in one pass.
- **Saved Views & Multi-Layer Filters:** Save unlimited views per Space with nested `AND`/`OR` filter groups (`All views` & `This view`), multi-value operators (`contains_any`, `contains_all`, `not_contains_any`, `not_contains_all`), relative date operators, zero-shift Sort/Group/Filter/Properties popovers, and a global **Endless Scroll vs. Pagination** toggle.
- **D20 / Reel Random Picker:** Roll an animated **D20** or **Reel** random record picker respecting your active Space and Library filters (`Pick Random Record`).

![Library Explorer](docs/media/library.png)

---

### 3. Dashboards, Stats & Cross-Space Overview (14 Widgets)
Build multi-tab analytics dashboards for each Space with **Option-A atmospheric section bands** (with an 8-color curated palette + 16M custom HSL color picker), a **12-column drag-and-drop grid**, a **2–5 card Index Strip**, and a centered clickable **All Time | Year | Month** Period Picker.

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

- **In-Widget Field Tabs & Drill-Downs:** Attach up to 4 alternate properties to any widget to flip perspectives in place, and click any bar, slice, or cell to open an isolated Library or Addon drill-down.
- **Cross-Space Overview:** Switch to the **Overview** tab in Stats to compare **Archive Mix**, **Cross-Space Activity**, **Unified Heatmap**, and **Pinned Widgets** across all Spaces together.

![Stats Analytics Dashboard](docs/media/stats.png)

---

### 4. Calendar & History
- **Calendar (`Grid · List · Agenda · Year`):** Collapsible mini-month sidebar, scroll-linked active-week/day focus, **drag-and-drop rescheduling** (drag any card onto another day to update its YAML date), one-click **Saved Date Presets**, a **Dual Date Layer**, and visibility dim/hide rules.
- **History (`Heatmap · Diary Ledger · Poster Stream`):** Centered translucent **Interactive Heatmap** with `All Time` and year switching, streak stats, clickable month/day jump pills, a customizable **Diary Ledger** with user-selectable metadata columns and normalized 5★ half-star ratings, day-grouped **Poster Stream**, **On This Day** anniversaries, and **In Progress** elapsed counters.

![Calendar Cover Grid](docs/media/calendar.png)

![History Ledger & Heatmap](docs/media/history-ledger.png)

<details>
<summary>History Poster Stream Layout</summary>

![History Poster Stream](docs/media/history-posters.png)

</details>

---

### 5. Collection Hub, Activity & Annual Awards
- **Summary & Favorites:** 5-tile Collection overview (`Favorites · Ratings · Lists · Notes · Shelves`) with viewport-adaptive preview strips, plus a Favorites wall with optional **two-way YAML property sync**.
- **Ratings:** Half-star radial gauge, average & top-tier KPIs, interactive 10-step clickable score distribution chart, and auto-scaled poster wall (normalizing 5, 10, 100, or custom scales).
- **Dynamic & Manual Lists:** Curate manual ordered lists or live rule-driven dynamic lists with optional customizable completion progress tracking against any property rule.
- **Notes (`Feed · Grid · Pinboard` + Inline Markdown Studio):** Extract reflections from **multiple Markdown headings** (e.g. `## Notes`, `## Review`, `## Quotes`) or frontmatter properties; browse in full-width **Feed**, **Grid**, or Google Keep-style **Pinboard** with independent per-layout sliders, optional per-note card colors (never mutating note YAML), and an **Inline Markdown Studio Editor** with formatting toolbar and Undo/Redo (`Ctrl+Z` / `Ctrl+Y` / `Ctrl+Shift+Z`).
- **Shelves (Taxonomy Explorer):** Browse any list, tag, or text property as **Visual 3-Cover Collage Cards** or a **Dense Index**, with **drag-and-drop property pill reordering** (`tagsFieldOrder`) and one-click Library drill-down.
- **Activity & Annual Awards:** Track pace across **All · Logged · Ratings · Favorites · Lists · Notes** with YoY deltas and cumulative trends, and curate domain-agnostic year-by-year **Annual Awards** with custom categories and date eligibility filtering.

![Collection Summary Hub](docs/media/collection-summary.png)

![Ratings Gauge & Distribution](docs/media/collection-ratings.png)

<details>
<summary>More Collection, Activity & Awards Views</summary>

![Collection Favorites](docs/media/collection-favorites.png)

![Multi-Tab Notes Feed](docs/media/notes.png)

![Visual Shelves Explorer](docs/media/shelves.png)

![Activity Hub](docs/media/activity.png)

![Annual Awards Showcase](docs/media/awards.png)

</details>

---

### 6. Dedicated Mobile App Mode
Curio includes a purpose-built **Mobile UI mode** (`Settings → Appearance → UI Mode: Auto | Desktop | Mobile`) tailored for phones and narrow tablets:

- **Slide-Over Navigation Drawer & Mobile Space Switcher:** Reach every Space (with custom Lucide icons) and archive view with thumb-friendly ergonomics.
- **Responsive Panes & Touch Side Inspector:** Adaptive mobile layouts across Library (all layouts), Calendar, History Ledger, Collection, Notes, and a touch-draggable Side Inspector bottom sheet.
- **Android Hardware Back Bridge:** Pressing the system Back button on Android cleanly dismisses open popovers, modals, drawers, and the Side Inspector before navigating back.

---

### 7. Profile, Editorial Dossier Side Inspector & Custom Themes Studio
- **Profile Hub:** Personal showcase with header banner, local media upload, draggable/resizable **Banner Mascot / Sticker**, reorderable Profile tabs, Bento KPI cards, and customizable poster shelves.
- **Editorial Dossier Side Inspector (`Studio` & `YAML`):** Slide-over 3-tab dossier for any record with cover badges, favorite toggle, half-star rating bar, **Add to List** popover, **View History** jump, **Pinned Readouts**, draggable **Quick Fields**, configurable **Wikilink vs. Filter** click/modifier behavior, **Referenced By** backlinks, inline **Note Studio** editor, **Space Quick Actions**, and opt-in Addon slots (`body` & `hero` + header actions).
- **Settings & Custom Themes Studio (`v1.1.5`):** Unified Option-A Settings across `Spaces`, `Profile`, `Appearance` (`General · Themes · Visuals`), `Addons`, and `Backup`. Built-in Seasonal & Atmosphere themes (`Auto`, `Winter`, `Spring`, `Summer`, `Autumn`, `Sakura`, `Rain`, `Starry`, `Sunset`, `Moonlit`) sit alongside the **Custom Themes Studio**:
  - **Animated Image & Video Backdrops:** Use local Vault or URL **GIF, WebP, PNG, JPG, AVIF, SVG, MP4, or WebM** media with zero-flicker loading.
  - **Seamless Full-Screen TopBar Modes:** Choose **Seamless Full-Screen**, **Crop** (with vertical focus slider), or **Separate** TopBar media.
  - **Offline Canvas Palette Extraction:** Automatically sample dominant accent hex, subtle surface tint, and up to 6 swatches from your backdrop locally in-browser.
  - **Particles & Frosted-Glass UI:** Layer configurable particle presets & density on top of translucent frosted-glass popovers and controls.

![Dual-Mode Side Inspector](docs/media/sidepanel.png)

<details>
<summary>Space Configuration (Settings → Spaces)</summary>

![Settings — Spaces & Schema Roles](docs/media/settings.png)

</details>

---

## Navigation, Multi-Leaf & Shortcuts

- **Global Quick Switcher (`Ctrl/Cmd + K`):** Jump to any Space, Saved Library View, or record across your Vault from anywhere inside Curio.
- **Instant In-View Search (`Ctrl/Cmd + F`):** Focus the active pane's search box across Library, History, Collection, Notes, Shelves, and Addon views.
- **Independent Multi-Leaf Tabs:** Open multiple Curio tabs side by side in Obsidian; each leaf retains its own Space, View, and Time Scope independently.
- **Space Quick Actions & Command Palette:** Bind any Obsidian command to Top Bar or Side Inspector quick actions per Space, and assign hotkeys in Obsidian's **Settings → Hotkeys** for Curio commands (`Open Dashboard`, `Open Library`, `Open Calendar`, `Open Stats`, `Open History`, `Open Shelves`, `Open Stats Overview`, `Open Settings`, `Pick Random Record`, `Jump to Today`, `Previous/Next Period`, and native Obsidian `1.13+` Settings Search).
- **Full JSON Backup & Space Cloning:** Export/import your entire Curio configuration (Spaces, custom themes, widgets, views, profiles, awards, lists, and layouts) or clone any Space in `Settings → Backup`.

---

## Public Addon API (`v2`)

Curio ships an opt-in **Extension API (`v2`)** so independent Obsidian plugins can extend any Space cleanly while keeping Curio's core 100% domain-agnostic:

- **Zero-Touch Core & Central Management:** When zero addons are installed, Curio renders zero addon chrome. Installed addons are enabled/disabled and linked to Spaces centrally in **Settings → Addons** (with optional `mountLinkedSpaces` mounting for tabbed addon settings).
- **Shared Addon Shell & Multi-Addon Switcher:** Addons mount under the top-bar **Addons** tab using Curio's Archive Banner, sub-tab bar, Top Bar actions (`registerTopBarAction`), inline linked Stats tabs (`renderStatsTab`), and **`api.ui.renderCollectionView`** for full Library parity.
- **Shared Editorial UI Kit (`api.ui`):** Ready-to-use native primitives matching Curio 1:1 — `createDropdown`, `createSegmented`, `createToggle`, `createSlider`, frosted-glass `createPopover` / `closePopoverForHost`, `createModal`, `createVirtualList`, `renderVirtualPosterGrid`, `renderPageHeroBand`, `utilBar`, `renderKpiStrip`, `renderCallout`, `renderEmptyState`, `settings` (`createSectionHead`, `createGroup`, `createRow`, `createSubTabs`), `visuals` (`renderIconPicker`, `renderVisualStylePicker`, `renderValueVisualsEditor`, `renderStyledBadge`), and `media` (`resolveImageSrc`, `openImageUploader`).
- **Virtual Fields, Metrics & Inspector Slots:** Inject read-only virtual fields (`registerRecordFields`, never written to YAML), Stats Index metrics (`registerIndexMetric`), custom widgets (`registerWidgetType`), Side Inspector sections/hero badges with header actions (`registerInspectorSection`), and read active context via `getInspectedFile()` and `getActiveSelection()`.

Developer documentation & TypeScript SDK:
- [docs/ADDONS.md](docs/ADDONS.md) — Architecture, lifecycle, quick-start template, and best practices
- [docs/curio-api.d.ts](docs/curio-api.d.ts) — Complete 1:1 TypeScript declarations for `CurioExtensionAPI` / `CurioPublicAPI` (`v2`)
- [CHANGELOG.md](CHANGELOG.md) — Full version history (`1.0.0` – `1.1.5`)

---

## Installation (Manual / Local Testing)

1. Download or build the release artifacts: `main.js`, `styles.css`, and `manifest.json`.
2. Copy all three files into your Vault at:
   ```text
   <YourVault>/.obsidian/plugins/curio/
   ```
3. Restart Obsidian (or reload plugins) and enable **Curio** under **Settings → Community Plugins**.
4. Open Curio from the left ribbon icon or Command Palette (`Curio: Open dashboard`), then configure your first Space in **Settings → Spaces**.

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
CHANGELOG.md         # Keep-a-Changelog release history (1.0.0 – 1.1.5)
docs/
├── ADDONS.md        # Curio Addon Extension API (v2) developer guide
├── curio-api.d.ts   # Public TypeScript SDK declarations (1:1 ExtensionRegistry parity)
└── media/           # Editorial showcase screenshots

src/
├── core/            # SpaceIndex, QueryEngine, FormulaEngine, CoverStudio, ExtensionRegistry, ColorEngine, AmbientEngine, themes/
├── i18n/            # English & Turkish locales (100% key parity enforced by tests)
├── settings/        # Option-A Settings tabs (Spaces, Cover & Shelf Studio, Appearance & Custom Themes Studio, Profile, Addons, Backup)
├── styles/          # 27 modular CSS files bundled into dist/styles.css
├── types/           # Strict TypeScript interfaces for Spaces, Views, Widgets, Lists, Awards & Settings
├── ui/              # Primitives (VirtualList, VirtualPosterGrid, Popover, ModalShell, VisualStylePicker), SideInspector, QuickSwitcher
├── views/           # HomeDashboard, Library/Bookshelf, Calendar, Stats/Overview, History, Collection, Notes Studio, Shelves, Mobile
└── widgets/         # 14 analytical widget renderers & shared WidgetCardChrome
```

---

## License

[MIT](LICENSE)
