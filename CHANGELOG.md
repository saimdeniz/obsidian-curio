# Changelog

All notable changes to **Curio** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/).

---

## [1.1.7] - 2026-12-29

### Added
- **Fallback Cover Properties:** Configure ordered fallback cover properties (`Settings → Spaces → General → Property Roles`) so Curio automatically chains fields (e.g., `poster` → `coverUrl` → `file.cover`) across Library, Shelf, Side Inspector, Calendar, Diary, Collection, Lists, Awards, Ratings, Profile, Notes, Tags, Dashboard, and Random/Record pickers without renaming YAML keys.
- **Available Addons Catalog:** Added a local, zero-network **Available Addons** section inside `Settings → Addons` highlighting companion Curio addons (**Folio** and **Lootar**) with installation status and direct GitHub links.

---

## [1.1.6] - 2026-12-27

### Added
- **Widget Studio v3 Redesign (`Add Widget` & `Edit Widget`):** Unified frosted-glass modal with a centered `Type | Configure` step bar, searchable 2-column widget gallery, underline category tabs, live preview with **Quick Property & Width** 2-click setup, grouped settings cards, icon-based visual Chart Style cards, 12-column visual span track, and 1-click accent color swatches.
- **Virtual File Metrics & Plain-Notes UX:** Added 8 zero-disk-I/O `file.*` metrics (`file.words`, `file.readingMin`, `file.headings`, `file.embeds`, `file.tasks`, `file.tasksDone`, `file.tasksOpen`, `file.cover`), bounded mtime-cached note excerpts for 0-YAML plain-note cards, and automatic 0-YAML Space Wizard setup.
- **Multi-Source Spaces & Folder Exclusions:** Combine multiple folders, tags, or property values with OR matching and exclude specific folders per Space.
- **Library Exploded & 2-Level Nested Grouping:** Split multi-value list properties across matching groups (`Split list values`) and nest a secondary `Then by (Sub-group)` level.
- **Obsidian Native Theme Preset:** Built-in minimalist theme card inside `Appearance → Themes` inheriting active Obsidian theme variables natively with smart archive-bar deduplication when the banner is hidden.
- **Generic Addon `Pin to Archive Bar` & In-Addon Nav History:** Addons can pin directly to the Archive Bar with automatic sub-view pill bars and full Back/Forward navigation history.

### Changed
- **Performance & Modularity:** Direct `TFolder` indexing, `DateUtils` parsing cache, `VaultSuggester` TTL cache (removing the 120-image cap and prioritizing upload folder), and modular splits for `CurioStudioView` and `CalendarPane`.

### Fixed
- Fixed `Image property: None` not hiding covers on Shelf/Collection views and added search + `file.cover` to the `Image property` dropdown.
- Fixed hover title shift on plain-note Library cards, duplicate favorite button on coverless Side Inspector notes, missing Heatmap widget icon (`grid`), and stray modal hover tooltips (`aria-labelledby`).

---

## [1.1.5] - 2026-12-26

### Added
- **Custom Themes Studio & Appearance Sub-Tabs (`General · Themes · Visuals`):** Create and manage up to 50 custom atmosphere themes with local Vault or URL image (`GIF`, `WebP`, `PNG`, `JPG`, `AVIF`, `SVG`) and looping video (`MP4`, `WebM`) backdrops.
- **TopBar Backdrop Modes:** Choose between **Seamless Full-Screen**, **Crop** (with vertical focal point control), or **Separate** TopBar artwork per custom theme.
- **Offline Canvas Palette Extraction:** Extract primary accent hex, subtle surface tint, and up to 6 color swatches from any theme backdrop directly on an offline local canvas (zero network calls), with optional auto-apply accent toggle.
- **Particle Overlays & Density Control:** Attach built-in ambient particle presets (`snow`, `petals`, `motes`, `leaves`, `sakura`, `rain`, `starry`, `sunset`, `moonlit`) with configurable density to any custom theme.
- **Custom Space Lucide Icons:** Assign any Obsidian Lucide icon per Space (`Settings → Spaces → General`) across the Top Bar, Space Switcher, Mobile Space Switcher, and Settings.
- **Frosted Visual Style Popover:** Unified 3-tab anchored popover (`Lucide Icon | Logo | Text Only`) with live preview, transparent swatch support, and Vault image suggester shared across Cover Studio Value Visuals and Addon visuals.
- **Addon SDK `mountLinkedSpaces`:** Added optional `mountLinkedSpaces(parent)` callback to `CurioAddonSettingsContext` so multi-tab addon settings can embed Curio's Linked Spaces card cleanly inside their primary sub-tab.

### Changed
- **Option-A Settings Layout Unity:** Standardized section headers, grouped rows, and visual spacing across Appearance, Spaces, Profile, Addons, and Backup settings tabs.
- **Zero-Flicker Media Optimization:** Eliminated backdrop and media flicker when switching themes, Spaces, or views.

---

## [1.1.4] - 2026-12-26

*(Note: version `1.1.3` was not published; releases progressed directly from `1.1.2` to `1.1.4`.)*

### Fixed
- Resolved Obsidian plugin review scorecard static-style and CSS compatibility warnings across `VirtualList`, `DashboardPane`, `StatsSectionBands`, `DiaryLedgerView`, `DiaryMobileLedgerView`, `DiaryRowRenderer`, `BulkActionBar`, `RecordsRenderer`, and stylesheets.

---

## [1.1.2] - 2026-12-26

### Added
- **Windowed Virtual Scroll & Bases-Style Table:** O(log N) windowed virtualizer (`VirtualList` and `VirtualPosterGrid`) for Cards, Bookshelf/Media Shelves, and a redesigned Bases-style Table with physical viewport fill, `heightGroup` propagation, and keep-alive tab-return scroll sync.
- **Customizable Bookshelf & Bulk Multi-Select:** Added shelf materials (`hairline`, `walnut`, `oak`, `slate`, `alcove`), spine finishes (`matte`, `ribbed`, `foil`, `linen`), spine color modes (`palette`, `cover`, `stripe`), dynamic full-width shelves, face-out favorites, and a multi-select **Bulk Action Edit Bar** in Library.
- **Dedicated Mobile App Mode:** Full mobile/tablet UX (`Auto | Desktop | Mobile`) with a slide-over navigation drawer, mobile Space switcher, touch-friendly Calendar & Diary views, draggable Side Inspector bottom sheet, and Android hardware Back navigation bridge.
- **Notes Studio & Pinboard:** Full-width **Feed**, **Grid**, and Google Keep-style **Pinboard** layouts with independent per-layout sliders, real-time card width scaling, per-note card color fills (stored in settings without mutating YAML), shared inline Markdown Studio toolbar, and Undo/Redo (`Ctrl+Z` / `Ctrl+Y` / `Ctrl+Shift+Z`).
- **Shelves Drag-and-Drop Reordering:** Drag taxonomy property pills in Shelves (`tagsFieldOrder`) to customize tab order per Space.
- **Atmosphere Themes v2:** Pluggable theme & seasonal registry, Full-Canvas ambient mode, and Dark/Light surface parity across cards and overlays.
- **Public Addon API v2 & Shared UI Kit:** Exposed frosted-glass popovers (`createPopover`, `closePopoverForHost`), `createModal`, `createVirtualList`, `renderVirtualPosterGrid`, `renderPageHeroBand`, `utilBar`, `renderKpiStrip`, `renderCallout`, `renderEmptyState`, `settings`, `visuals` (Value Visuals Editor, SVG/PNG logo support, transparent badge backgrounds), `media`, and a multi-addon switcher in the Addon Shell.
- **History Heatmap Year Switcher:** Centered translucent year selector with `All Time` support and desktop card polish.

### Changed
- Extracted `random-picker.css` (`27` modular CSS files total), split `WidgetConfigTabs` into `WidgetDataTab` and `WidgetDisplayTab`, extracted `NoteCardRenderer` from `NotesPane`, and deduplicated `CoverValueVisualsPanel` via `VisualStylePicker`.
- Replaced raw `scrollIntoView()` calls with container-scoped `scrollElementInsideContainer()`, added popout-safe `ResizeObserver` handling in `InspectorNoteSection`, and removed dead exports, unused EN/TR i18n keys, and orphaned CSS classes.

### Fixed
- Resolved Obsidian Store pre-flight warnings, HSV color picker accuracy, mobile/narrow virtual grid column math, and grouped virtual scroll sync.

---

## [1.1.1] - 2026-12-24

### Added
- **Editorial Dossier 3-Tab Side Inspector:** Refactored Side Inspector into a structured 3-tab dossier with dashboard and inspector cover badges, plus addon header actions (`subtitle` and `renderHeaderActions` on `CurioInspectorExtension`).
- **Dynamic & Multi-Value Cover Badges:** Added container-responsive badge sizing (`auto`, `xs`, `sm`, `md`, `lg`), multi-value single-slot styles (`capsule`, `grid`, `counter`), and studio multi-select editing.
- **Multi-Heading Notes Extraction:** Extracted core `NotesExtractor` supporting multiple configurable Markdown headings per Space.

### Changed
- Unified KPI metric resolution across Home Dashboard, Profile Bento, and Stats Index Strips.
- Added cold-start optimizations, LRU image resolution cache, lazy-loaded `<img>` guards, and `requestAnimationFrame` cleanup across views.

---

## [1.1.0] - 2026-12-22

### Added
- **Interactive Cover Badges:** Opt-in click-to-edit badges directly on cover corners (`popover` picker or 1-click `cycle` mode) writing cleanly back to frontmatter.
- **D20 & Reel Random Picker:** Animated filtered random record picker (`Pick Random Record` command and Library action) respecting active Space and view filters.

### Changed
- Preserved original YAML frontmatter property ordering during inline edits and quick actions.
- Upgraded `SpaceIndex` lookups to O(1) indexed maps and replaced raw `createElement` calls with Obsidian `createEl` helpers.

---

## [1.0.x] - 2026-12-14 to 2026-12-22

- **1.0.9 (2026-12-22):** Added `Auto` seasonal resolution, `Sakura` drifting petals, 3-tier Seasonal Decor (`Particles Only`, `Editorial`, `Festive`), Option-A atmospheric section bands with 8-color curated palette, centered clickable Stats Period Picker (`All Time`, 3×4 Months grid, Years list), Space Quick Actions (Top Bar & Side Inspector command bindings), Active Selection API (`getInspectedFile`, `getActiveSelection`), and customizable Profile poster shelves.
- **1.0.8 (2026-12-21):** Completed internal Beacon-to-Curio rename across API symbols, classes, documentation, and CSS roots.
- **1.0.7 (2026-12-21):** Added Bases multi-value filter operators (`contains_any`, `contains_all`, `not_contains_any`, `not_contains_all`), Obsidian `1.13+` declarative `getSettingDefinitions` settings search, safer Notes tab management, and removed `display: contents` for Obsidian `1.6.5` compatibility.
- **1.0.6 (2026-12-21):** Resolved Obsidian plugin review static-style and `createEl` audit checks.
- **1.0.5 (2026-12-21):** Introduced archive modules (Collection Hub, Activity Hub, Annual Awards), Cover & Shelf Studio v2, and live System theme mode.
- **1.0.4 (2026-12-15):** Rebranded plugin to **Curio** (`id: curio`) and resolved Obsidian Store lint checks.
- **1.0.3 (2026-12-15):** Full Obsidian Store ESLint, static-style extraction (`utilities.css`), CSS compatibility, and GitHub Actions build provenance compliance.
- **1.0.2 (2026-12-14):** Aligned plugin ID, manifest metadata, and Obsidian Store API guidelines.
- **1.0.1 (2026-12-14):** Introduced Extension API v2 foundation, shared Addon Shell, Bases-style Library toolbar, Stats tab-level drilldown targets, and Side Inspector Pinned Readouts & Quick Fields.
- **1.0.0 (2026-12-14):** Initial release with schema-driven Spaces, Home Dashboard, Library Explorer, Calendar, Stats Analytics Studio, History Diary, and CI/release workflows.
