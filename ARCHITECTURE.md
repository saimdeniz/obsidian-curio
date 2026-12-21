# Curio — Code Architecture & Maintainability Rules

This document complements [design.md](./design.md) and defines the permanent structural rules that keep `obsidian-curio` modular, fast, and free of spaghetti code as new features are added.

---

## 1. File Size Budget
- **Target size:** `150 – 350 lines` per `.ts` module.
- **Hard ceiling:** **`450 lines`** per `.ts` module.
- Before adding a new feature to a file nearing 450 lines, split it by responsibility (data engine vs. UI popovers vs. renderer).

## 2. Strict One-Way 4-Layer Architecture
Dependencies must only flow downward — never upward or circularly:

```
src/types/          → Pure TypeScript interfaces & defaults (zero runtime deps)
      ▲
src/core/           → Pure data, indexing, formulas, queries, color math (zero DOM!)
      ▲
src/ui/primitives/  → Reusable zero-Win32 UI controls (Popover, Dropdown, DatePicker, Suggester, BatchLoader)
      ▲
src/views/ · src/widgets/ · src/settings/  → Feature orchestration & rendering
```

- `core/` must never import from `ui/`, `views/`, `widgets/`, or `settings/`.
- `ui/primitives/` must never import from `views/` or `settings/`.

## 3. Zero Duplicated Interactive Primitives
Any UI behavior needed in 2 or more views MUST live in `src/ui/primitives/`:
- `Popover.ts` — `.curio-root`-anchored portal popovers with nested stack & flip-up
- `Dropdown.ts` — Searchable Editorial select menu
- `Segmented.ts` — Hairline-ruled Editorial segmented control
- `DatePicker.ts` — Zero-Win32 Editorial calendar date picker
- `Suggester.ts` — Live autocomplete suggester popover (used by Settings Note Source & Side Inspector)
- `BatchLoader.ts` — `IntersectionObserver` + sentinel progressive batch loader (used by Records Cards, Records Table, and Diary Ledger)
- `Icon.ts` — Mandatory Obsidian Lucide icon wrapper (`createIcon`, `setLucideIcon`); zero raw Unicode UI glyphs or `innerHTML` SVGs anywhere in UI chrome

## 4. Pure Data Engines Separate from DOM Rendering
- Heavy data logic (filtering, sorting, grouping, date parsing, formula evaluation, aggregations) belongs in pure TypeScript modules (`core/` or `*Index.ts`) covered by Vitest unit tests (`tests/`).
- DOM pane modules focus strictly on rendering, state wiring, and delegating mutations.

## 5. Clean Callback Contracts & Zero Unsafe Casts
- Every reusable pane/controller exposes an explicit `updateCallbacks(partial)` method.
- Never use `as unknown as` to mutate private fields across classes.

## 6. Styling Discipline
- Static layout and visual tokens belong in modular stylesheets under `src/styles/`.
- Inline `el.style.*` assignments are reserved for dynamic runtime values (e.g. `gridTemplateColumns`, `aspectRatio`, `backgroundColor` from data).
- Every change must pass `npm test` (`vitest run`) and `npm run build` (`tsc --noEmit && vite build`).
