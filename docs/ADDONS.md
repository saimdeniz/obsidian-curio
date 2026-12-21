# Building Curio Addons

Curio ships a **domain-agnostic Extension API (`v2`)** that lets any independent Obsidian plugin extend Curio with Space Views, Virtual Read-Only Record Fields, Stats Index Strip Metrics, Side Inspector Sections, Custom Widgets, and native Settings — without modifying Curio's core code.

When zero addons are installed, Curio renders zero addon UI. When one or more addons register, Curio centrally manages **Enable/Disable** and **Linked Spaces** inside **Settings → Addons**.

---

## 1. Quick Start (5 Minutes)

1. Copy [`curio-api.d.ts`](./curio-api.d.ts) into your Obsidian plugin's `src/` folder.
2. Connect to Curio safely in `onload()` (handling both plugin load orders — whether Curio loads before or after your plugin) and clean up every disposer in `onunload()`:

```ts
import { Plugin } from 'obsidian';
import type { CurioExtensionAPI } from './curio-api';

export default class MyCurioAddon extends Plugin {
  private disposers: (() => void)[] = [];
  private apiListener: ((ev: CustomEvent<CurioExtensionAPI>) => void) | null = null;

  async onload() {
    // Always keep the listener active so toggling Curio OFF -> ON reconnects your addon automatically!
    this.apiListener = (ev) => this.connect(ev.detail);
    window.addEventListener('curio:api-ready', this.apiListener);

    const plugins = (this.app as any).plugins?.plugins ?? {};
    const existing = plugins['curio']?.api as
      | CurioExtensionAPI
      | undefined;
    if (existing) this.connect(existing);
  }

  onunload() {
    if (this.apiListener) {
      window.removeEventListener('curio:api-ready', this.apiListener);
      this.apiListener = null;
    }
    for (const dispose of this.disposers) dispose();
    this.disposers = [];
  }

  private connect(api: CurioExtensionAPI) {
    // 1. Register Addon Manifest (appears in Curio Settings -> Addons)
    this.disposers.push(
      api.registerAddon({
        id: 'my-addon',
        name: 'My Addon',
        version: this.manifest.version,
        description: 'Adds live metadata and custom views to Curio.',
        icon: 'sparkles',
        defaultMatchesSpace: (space) => space.name.toLowerCase().includes('books'),
        renderSettings: ({ container, ui }) => {
          // Mount your settings inside Curio's Settings -> Addons detail card
        },
      }),
    );

    // 2. Register Virtual Read-Only Record Fields (never touches YAML!)
    this.disposers.push(
      api.registerRecordFields({
        id: 'my-addon:fields',
        addonId: 'my-addon',
        addonName: 'My Addon',
        fields: [
          { key: 'myaddon.score', type: 'number' },
          { key: 'myaddon.featured', type: 'boolean' },
        ],
        resolve: (record) => ({
          'myaddon.score': 92,
          'myaddon.featured': true,
        }),
      }),
    );

    // 3. Register a Space View inside Curio's Addon Shell (Archive Banner + Sub-Tabs)
    this.disposers.push(
      api.registerSpaceView({
        id: 'my-addon:explorer',
        addonId: 'my-addon',
        addonName: 'My Addon',
        label: 'Explorer',
        icon: 'compass',
        matchesSpace: () => true,
        renderHeaderActions: (actionsEl, ctx) => {
          const btn = actionsEl.createEl('button', {
            type: 'button',
            text: 'Sync Now',
            cls: 'bc-btn bc-btn-accent',
          });
          btn.onclick = () => api.notifyDataChanged();
        },
        render: (ctx) => {
          return ctx.ui.renderCollectionView({
            container: ctx.container,
            studioRoot: ctx.studioRoot,
            space: ctx.space,
            records: ctx.records,
            schema: ctx.schema,
            savedViews: [],
            onSelectViewId: () => {},
            onSave: async () => {},
            onOpenInspector: ctx.onOpenInspector,
            drilldownFilter: ctx.drilldownFilter,
            onClearDrilldown: ctx.onClearDrilldown,
          });
        },
      }),
    );
  }
}
```

---

## 2. Extension Capabilities

### Virtual Record Fields (`registerRecordFields`)
**Recommended first step for any data addon.** Virtual fields are merged read-only into Curio's `SpaceIndex` and `schema` (never written to Markdown frontmatter). Registering fields automatically unlocks:
- Every built-in Curio Stats widget (**Histogram**, **Distribution**, **Donut**, **Treemap**, **Progress**, **Ranking**, **Cross-Tab**, **KPI Metric**),
- **Library** & **Addon CollectionView** Filter, Sort, Group, and Properties popovers,
- **Widget `Click opens` drilldown routing** directly into your Addon's Space View.

Prefix keys with your addon ID (`myaddon.price`, `myaddon.status`) to avoid collisions with user frontmatter.

### Space Views & The Addon Shell (`registerSpaceView`)
- Whenever the active Space has ≥1 linked addon view, Curio displays a clean **`Addons`** tab in the top bar.
- Opening **Addons** renders Curio's shared **Archive Banner** + an **Addon Sub-Tab Bar** (`ADDON NAME | Tab 1 | Tab 2 …`) matching Curio's native `Profile | Library | History | Notes | Shelves` chrome. When 2+ addons are active for a Space, the addon name becomes a seamless switcher popover.
- Use `renderTopBarActions(el, ctx)` to place minimal icon-only utility buttons (e.g., Sync) in Curio's top bar right next to the Profile avatar, or `renderHeaderActions(el, ctx)` for right-aligned controls in the sub-nav bar.
- Use **`ctx.ui.renderCollectionView(...)`** to inherit Curio's full Library engine (Saved Views, Display sliders, inline Drilldown pill + `Save as View`, Sort/Group/Filter/Properties, Cards + Table, virtualized batching) with zero duplicated UI code.
- Always wire `drilldownFilter: ctx.drilldownFilter` and `onClearDrilldown: ctx.onClearDrilldown` so Stats widgets configured with **Click opens → Your View** filter cleanly.

### Stats Index Strip Metrics (`registerIndexMetric`)
Register KPI tiles (`id` prefixed with `addon:`) that users can add to any Stats tab's top Index Strip via **+ Metric → Addons**. Optional `onClick({ openAddonView })` can jump directly to your Space View with a `CurioDrilldownFilter`.

### Side Inspector Sections (`registerInspectorSection`)
Inject contextual blocks into Curio's Side Inspector whenever `matchesRecord(record, space)` returns `true`. Set `slot: 'body'` (default) for full inspector cards below Pinned Readouts, or `slot: 'hero'` to mount compact icon badges in the bottom-right corner of the Hero header without cluttering the cover thumbnail. Use Curio CSS variables (`--bc-bg`, `--bc-surface`, `--bc-border`, `--bc-accent`, `--bc-ink`, `--bc-ink-muted`) and `ctx.ui.*` primitives so sections blend seamlessly in Dark & Light modes.

### Custom Widget Types (`registerWidgetType`)
Prefer `registerRecordFields` + Curio's native widgets whenever possible. If you need a specialized chart that Curio's built-in widgets cannot express, register a custom widget (`id` prefixed with `addon:`).

### Settings & Space Linking (`registerAddon`)
Curio owns the **Enabled in Curio** toggle and **Linked Spaces** chips for every addon centrally in **Settings → Addons**. Your `renderSettings` callback only needs to render your addon's own provider/API/sync preferences. Native Obsidian controls such as `SecretComponent` automatically inherit `.bc-btn` chrome inside Curio Settings.

---

## 3. Refreshing Data & Theme Sync
- Call `api.notifyDataChanged()` whenever background sync or cache updates complete — Curio invalidates `SpaceIndex` and refreshes active panes cleanly.
- Subscribe to `api.onThemeChange(snap)` to stay synced with Curio's active locale (`en` / `tr`), Dark/Light mode, and Studio accent hex.
- Always invoke every disposer function returned by `register*` inside `onunload()` so hot-reloading or disabling your addon leaves zero stale entries in Curio.
