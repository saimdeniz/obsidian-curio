# Curio (`obsidian-curio`) — Design System Constitution (`design.md`)

> **Living Design Reference.** Every stylesheet, UI primitive, widget renderer, popover, and settings control in Curio MUST strictly conform to the rules in this document. No ad-hoc pixel values, no OS/Win32 native form controls, no hardcoded strings, and no layout shift.

---

## 1. Visual Philosophy — *Editorial Archive*

Curio is a self-contained **in-app studio** for Obsidian inspired by Swiss archival typography, literary journals, and precision broadsheet grids.

* **Independent Studio Atmosphere:** Curio owns its own warm archival palette, typography pairing, and structural grid in both **Dark** and **Light** modes (configurable in Settings), rather than inheriting arbitrary Obsidian theme quirks.
* **Structure Through Hairlines, Never Glow:** Visual hierarchy comes from `1px` structural borders, `1.5px` section masthead rules, typographic contrast (Serif display figures vs. tabular Monospace metadata), and whitespace — **never** neon glows, decorative gradients, glassmorphism blur, or heavy drop shadows.
* **Quiet By Default:** 98% of sessions are reading and exploration. Editing controls (`Edit` layout trigger, resize handles, pin/delete icons) stay invisible or whisper-quiet until the user enters Edit Mode.
* **Minimal, Purposeful Copy:** Avoid explanatory paragraphs, filler subtitles, or redundant labels. Let numbers, property keys, and clear 1–2 word headings speak.

---

## 2. Color & Surface Token Architecture

All styles are strictly scoped under `.curio-root[data-mode="dark" | "light"]`. Zero global CSS leaks into Obsidian's workspace.

### 2.1 Base Surface & Ink Tokens

| Token | Light Mode (*Archival Paper*) | Dark Mode (*Warm Obsidian*) | Purpose |
| :--- | :--- | :--- | :--- |
| `--bc-bg` | `#F6F3EC` | `#141311` | Primary canvas background |
| `--bc-surface` | `#F6F3EC` | `#141311` | Standard grid cell & header surface |
| `--bc-surface-elevated` | `#FBF9F4` | `#1C1A17` | Hover cells, cards, popovers, Side Inspector |
| `--bc-surface-subtle` | `#ECE7DC` | `#22201C` | Segmented tracks, table summary footers, empty bars |
| `--bc-border` | `#D9D2C4` | `#2E2B25` | Standard `1px` structural hairline |
| `--bc-border-strong` | `#1C1B18` | `#EAE4D8` | `1.5px` masthead rules & active popover borders |
| `--bc-ink` | `#1A1916` | `#EDE8DC` | Primary display & body text |
| `--bc-ink-muted` | `#656056` | `#A19A8D` | Secondary labels & metadata |
| `--bc-ink-faint` | `#8C867A` | `#756F64` | Micro-labels, axis ticks, inactive icons |
| `--bc-danger` | `#B42318` | `#F06257` | Destructive actions (`Remove`, `Delete Space`) |
| `--bc-overlay` | `rgba(20, 19, 16, 0.45)` | `rgba(0, 0, 0, 0.62)` | Side Inspector / modal scrim |

### 2.2 Dynamic Custom Accent Engine (Zero Fixed Color Presets Required)

Users choose **any** accent color via Curio's custom 2D Editorial Color Picker (HSL plane + Hue bar + Hex input). From the chosen `(h, s, l)`, Curio computes contrast-safe tokens automatically for the active mode:

* **Adaptive Luminance Clamp:**
  * Dark Mode: `safeL = clamp(l + 10, 54, 72)`, `safeS = clamp(s, 25, 82)`
  * Light Mode: `safeL = clamp(l, 34, 50)`, `safeS = clamp(s, 25, 82)`
* **Derived Tokens:**
  * `--bc-accent`: `hsl(h, safeS%, safeL%)`
  * `--bc-accent-soft`: `hsla(h, safeS%, safeL%, 0.16 dark / 0.11 light)`
  * `--bc-accent-fg`: `#141311` if `safeL > 58` else `#FAF8F3`
  * `--bc-heat-0`: neutral empty track (`#23201C` dark / `#EAE4D9` light)
  * `--bc-heat-1` … `--bc-heat-4`: 4-step monotonic archival ink ramp derived from `h` (luminance steps `22/34/48/64` in dark; `82/68/52/36` in light).
* **Harmonious Editorial Series Palette (`--bc-s1` … `--bc-s6`):**
  * `--bc-s1` always equals `--bc-accent`.
  * `--bc-s2` … `--bc-s6` use curated mineral inks (slate-teal, ochre, sage, plum, warm stone) tuned separately for light and dark readability — **never** raw neon HSL rainbow rotation.

---

## 3. Typography & Spacing Scale

### 3.1 Font Stacks (100% Local / Zero External CDN)
* `--bc-font-display`: `Georgia, "Iowan Old Style", "Palatino Linotype", "Times New Roman", serif` — Used for KPI numerals, Space titles, Diary day numbers, and card titles. Always `font-weight: 400; font-variant-numeric: tabular-nums;`.
* `--bc-font-ui`: `var(--font-interface, -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif)` — Clean UI controls and body labels.
* `--bc-font-mono`: `var(--font-monospace, ui-monospace, "Cascadia Mono", "SFMono-Regular", Consolas, monospace)` — Property keys, counts, dates, formulas, axis labels, and micro-headers. Always `font-variant-numeric: tabular-nums;`.

### 3.2 Scale & Radius Discipline
* **Minimum readable text:** `12px` (`0.75rem`) for UI text; `11px` allowed exclusively for SVG chart axis ticks.
* **Radius Discipline:** Strict sharp archival geometry — `--bc-radius: 2px` across all cards, buttons, inputs, popovers, and heatmap cells. Zero random `6px/8px/14px/18px` radius mixing.
* **Spacing Scale:** Multiples of `4px` (`4, 8, 12, 16, 20, 24, 32px`).

---

## 4. Zero-Shift Layout Geometry Contract

**Hard Rule:** Switching tabs, switching Spaces, toggling `Library / Year / Month`, opening popovers, or entering/exiting **Edit Mode** MUST produce **0px of horizontal or vertical layout jump**.

1. **Single Fixed `48px` Command Bar:**
   * Left: Space Switcher Dropdown (fixed `min-width: 128px`) · `1px` divider · Primary View Tabs (`Dashboard`, `Records`, `Calendar`, and opt-in `Diary`).
   * Active nav tabs use a bottom `2px solid` indicator inside the `48px` box (`border-bottom: 2px solid transparent` reserved when inactive).
   * Right: Time Scope (`Library | Year | Month` segmented control with fixed minimum item widths + fixed `104px` period stepper `‹ 2026 ›`) · `1px` divider · Quiet `30×30px` icon-only utility buttons (`Edit Layout` pencil icon, `Settings` gear icon).
   * Controls irrelevant to a view use `visibility: hidden` or occupy a reserved slot rather than collapsing and shifting neighboring buttons.
2. **Locked Control Heights:**
   * All buttons, inputs, dropdown triggers, and segmented controls share `height: 30px; box-sizing: border-box;` and always reserve `1px solid transparent` border even in ghost state.
   * Never switch `font-weight` between `400` and `700` on interactive tabs/buttons without reserving box width (prefer color/underline/background shifts).
3. **Locked Sub-Bar (`40px`) & Widget Header (`26px`):**
   * The Dashboard header row is strictly `40px` tall in both View Mode (Space title + source path) and Edit Mode (Space title + `+ Widget` + `Done`).
   * Every widget card header is strictly `26px` tall in both View Mode (title + property key) and Edit Mode (drag handle + title + span presets + pin + remove).
   * Edit Mode highlights cards with `inset box-shadow` — never increasing border width.
4. **Broadsheet Index Strip (Zero Text Wrapping / Collision):**
   * Uses `display: grid; grid-template-columns: repeat(auto-fit, minmax(156px, 1fr));`.
   * Every cell has locked `height: 66px`, `min-width: 0`, and a **single vertical stack** (1 truncated micro-label on top + 1 strictly `white-space: nowrap; text-overflow: ellipsis;` display value below). **Never** place two competing text labels side-by-side in a strip cell.
   * Hidden completely when empty in View Mode.

---

## 5. Custom UI Primitives (Zero Win32 / Native OS Controls)

Native browser `<select>`, `<input type="color">`, `<input type="checkbox">`, and `<input type="range">` default chrome are **strictly forbidden**. Curio provides its own styled Editorial primitives in `src/ui/primitives/`:

* `EditorialDropdown` — Click-outside & `Esc`-aware anchored popover (`1px solid var(--bc-border-strong)`), keyboard arrow navigation, optional search input.
* `EditorialPopover` — Anchored panel for Bases (`Views`, `Configure View`, `Sort`, `Group`, `Filter`, `Properties`).
* `EditorialSegmented` — Fixed-height `30px` recessed container with `24px` active plate.
* `EditorialToggle` — `34×18px` sharp `2px`-radius switch.
* `EditorialCheckbox` — `15×15px` sharp square check indicator.
* `EditorialSlider` — Custom `3px` hairline track + `12×12px` square accent thumb.
* `EditorialColorPicker` — Interactive 2D Saturation/Lightness canvas + Hue rail + Hex text input + live derived ramp preview.
* `EditorialSidePanel` — Full-height right-docked `440px` slide-in Inspector Drawer (`border-left: 1.5px solid var(--bc-border-strong)`) with fixed header, scrollable body, and fixed Prev/Next footer.
* `EditorialIcon` (`src/ui/primitives/Icon.ts`) — **Mandatory Lucide Icon Rule:** Every UI icon across Curio (navigation, toolbars, dropdown chevrons, property type badges, close/delete actions, calendar/diary triggers, edit handles) MUST be rendered using Obsidian's built-in **Lucide** icon set via `createIcon()` / `setLucideIcon()` (wrapping `setIcon`). Raw Unicode glyph icons (`⊞`, `⇅`, `▽`, `≡`, `⚙`, `×`, `📅`, etc.) and ad-hoc inline UI SVGs are **strictly forbidden** (pure-SVG data visualization charts inside `src/widgets/` are exempt).

---

## 6. Widget System, Size Rules & Property-Type Compatibility

### 6.1 Constrained Grid & Size Rules (Anti-Breakage Contract)
The Dashboard uses a **12-column ruled broadsheet grid** (`border-top: 1.5px solid var(--bc-border-strong); border-left: 1px solid var(--bc-border);`, zero gaps between cells; individual cells carry `border-right` and `border-bottom`).

Users **cannot** freely stretch widgets into unreadable proportions. Each widget type enforces a strict set of allowed column spans and a fixed row height tier (`compact: 168px` or `standard: 268px`):

| Widget Type | Allowed Spans (of 12) | Height Tier | Description |
| :--- | :--- | :--- | :--- |
| `metric` | `3`, `4`, `6` | `compact` | Single KPI (`Count`, `Distinct`, `Sum`, `Avg`, `Min`, `Max`) + optional sparkline or goal bar |
| `formula` | `3`, `4`, `6` | `compact` | Custom math expression (`Σ`, `avg`, `min`, `max`) with inline formula readout |
| `progress` | `4`, `6` | `compact` | Minimal archival progress meter + 3 compact ruled sub-metrics |
| `distribution` | `4`, `5`, `6` | `standard` | Donut or Horizontal/Vertical Bar for categorical / boolean fields |
| `treemap` | `6`, `8`, `12` | `standard` | Flat Swiss proportional rectangles (count or numeric/formula weight) |
| `activity` | `6`, `7`, `8`, `12` | `standard` | Monthly / Weekly / Yearly bar or area timeline + optional `Stack by` + summary chips |
| `weekday` | `4`, `6` | `standard` | Mon–Sun pattern derived from any date property + optional `Stack by` |
| `histogram` | `4`, `6`, `8` | `standard` | Numeric or `endDate − startDate` duration buckets + `Median · P75 · P90` header |
| `funnel` | `4`, `6` | `standard` | Ordered stage progression conversion bars |
| `heatmap` | `8`, `12` | `standard` | 52-week archival matrix (or monthly calendar heatmap in Month mode) |
| `coverage` | `6`, `8`, `12` | `standard` | Property fill-rate matrix (`0–100%`); clicking `<100%` opens Records filtered to `is empty` |
| `ranking` | `4`, `6` | `standard` | Top-N horizontal ranked list (numeric property, frequency count, or custom formula) |

### 6.2 Strict Property-Type ↔ Widget-Type Compatibility Matrix
Every widget is **100% custom-created by the user** with custom title, property binding, optional widget-level filter, and strict type guarding (e.g., users cannot assign a `text` property to a `Sum` or `Histogram` widget, while `list/array` properties like `tags` or `file.tags` unlock all categorical & frequency charts):

| Discovered Property Type | Allowed Widget Types |
| :--- | :--- |
| `number` / `formula` | `metric` (all aggs), `formula`, `histogram`, `ranking`, `treemap` (as weight), `heatmap` (as intensity) |
| `text` | `metric` (count / distinct), `distribution`, `treemap`, `funnel`, `ranking` (by frequency), `activity` / `weekday` (`Stack by`) |
| `array` / `list` (e.g. `tags`, `file.tags`, `genres`) | `metric` (count / distinct), `distribution`, `treemap`, `ranking` (by frequency), `activity` / `weekday` (`Stack by`) |
| `boolean` | `metric` (count / % true), `progress`, `distribution`, `funnel` |
| `date` (Note or `file.ctime`/`file.mtime`) | `activity`, `heatmap`, `weekday`, `histogram` (when paired as `end − start`), `metric` (date range `min–max`) |
| *Space Schema (Meta)* | `coverage` (all properties in Space, or `Space × Property` in Overview) |

### 6.3 Clickable Data & Vault Hygiene
* Every chart segment, bar, treemap tile, heatmap day, and ranking row is interactive: clicking drills into **Records** (pre-filtered) or opens the **Side Inspector Panel**.
* Widgets bound to a property with missing values render a quiet clickable footer: `N notes missing <field> · Inspect →`, opening **Records** pre-filtered to `<field> is empty`.

---

## 7. Multi-Surface Information Architecture

1. **Spaces (Zero Hardcoded Tabs):**
   * Fresh install has **0 hardcoded Spaces** (no built-in Games/Books).
   * Users create Spaces in **Settings** (`Folder`, `Tag`, or `Property` source + optional `All views` filter).
   * **Overview** is a clean cross-Space pinboard showing only widgets explicitly pinned by the user.
   * Properties are discovered **live** via `metadataCache` (Note properties + Obsidian File properties + User Formula properties).
   * Each Space has only **3 optional Field Roles** (chosen from discovered property dropdowns, never free-typed): `Primary Date` (+ optional `Range Start Date`), `Default Card Image`, and `Period Inclusion Rule`.
2. **Dashboard:** Quiet view mode by default. Icon-only `Edit` trigger enters Edit Mode for Index Strip editing, drag-and-drop reorder, constrained span presets, pin, delete, and `+ Widget` (Live-Preview Builder modal).
3. **Records (Obsidian Bases-Inspired Explorer):**
   * Left: Saved Views dropdown (`All`, user-created views, `+ Add view`) + inline `Configure view` (Name, `Cards`/`Table` layout, `Card size` slider, `Image property`, `Image fit`, continuous `Image aspect ratio` slider).
   * Right: `Sort` (multi-level), `Group` (live grouped sections with direction), `Filter` (`All views` & `This view` scopes, `All (AND)` / `Any (OR)`, operators + formula mode), `Properties` (searchable 3-tier Note/File/Formula list + `+ Add formula` + `Hide all`), `Search`, `+ New`.
   * Table view includes a ruled bottom **Summaries** row (`count`, `sum`, `avg`, `min`, `max`).
   * Clicking any card or row slides open the **Right-Docked Editorial Side Inspector Panel** (with live inline property editing and `Prev / Next` stepping).
4. **Calendar:** Dynamic date property picker populated from the Space's discovered `date` properties (defaults to Space's `Primary Date` role, never hardcoded), cover toggle, and multi-day span support when `Start Date` + `End Date` are present.
5. **Diary (Opt-In Per Space, Disabled by Default):**
   * Toggled per Space in Settings (`OFF` by default).
   * Pure chronological editorial ledger (no `+ Log Entry` button — pure reading + Side Inspector editing on click).
   * Shows an `In Progress` top band for notes where `Start Date` is set and `End Date` is empty, followed by monthly grouped entries with serif day numerals, optional cover thumbnail, `Start → End · Xd` span, and user-chosen metadata columns.
6. **Dual-Mounted Editorial Settings:**
   * Implemented as one shared controller mounted both inside **Obsidian Settings → Community Plugins → Curio** (`PluginSettingTab`) AND accessible via the quiet `⚙` icon in the Studio topbar.
   * Houses Theme Mode (`Dark`/`Light`), Language, Studio Custom Color Picker, Spaces & Field Roles Manager, and JSON Backup/Restore.

---

## 8. Internationalization (i18n) & Zero-Hardcoding Contract

* **Default Locale:** English (`en`).
* **Zero Hardcoded Strings:** Every UI label, button, tooltip, operator, empty state, and date/month/weekday name MUST be resolved through `t('key', params)`.
* **Extensible Locale Registry:** Adding a new language (e.g. `tr`, `de`, `ja`) requires adding only a single typed dictionary file in `src/i18n/locales/<code>.ts` and registering it in `src/i18n/index.ts`.
* **Zero Hardcoded Domain/Property Assumptions:** No code may assume frontmatter keys like `date`, `title`, `rating`, `status`, `cover`, or `played` exist unless explicitly bound by the user or discovered dynamically from the vault's `metadataCache`.
