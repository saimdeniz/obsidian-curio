# Curio Pluggable Theme Registry

Curio's Seasonal & Atmosphere Themes live in `src/core/themes/` as declarative `AtmosphereThemeDefinition` objects registered in one central registry (`registry.ts`).

Settings → Appearance, settings backup validation (`backupUtils.ts`), canvas particles (`AmbientEngine.ts`), and all DOM/SVG artwork slots (`SeasonalDecor.ts`) read automatically from this registry — so you never have to chase `if/else` chains across multiple files.

## Architecture

| File | Responsibility |
| --- | --- |
| `types.ts` | `AtmosphereThemeDefinition`, `ThemeArtwork`, `ThemeParticleConfig`, and safe SVG/image DOM helpers |
| `seasons.ts` | Built-in meteorological seasons (`winter`, `spring`, `summer`, `autumn`) |
| `atmospheres.ts` | Built-in scenic atmospheres (`sakura`, `rain`, `starry`, `sunset`, `moonlit`) |
| `registry.ts` | `registerAtmosphereTheme`, `getAtmosphereTheme`, `listAtmosphereThemes`, `isValidAmbientSeason` |
| `index.ts` | Public barrel export |

---

## 1. Upgrade Any Existing Theme with Custom PNG / WebP / SVG Artwork

Every theme's `artwork` object supports optional image overrides alongside its lightweight SVG builders. Whenever an image URL (data URL, remote HTTPS URL, or resolved Obsidian vault resource path) is set, Curio automatically mounts a lazy `<img loading="lazy" decoding="async">` instead of the procedural SVG:

```ts
// Example inside src/core/themes/atmospheres.ts (or via registerAtmosphereTheme override):
artwork: {
	// Drop in high-res custom artwork for any slot:
	topBarImage: 'https://example.com/curio/moonlit-topbar-desktop.webp',
	mobileTopBarImage: 'https://example.com/curio/moonlit-topbar-mobile.webp', // optional; falls back to topBarImage
	fullCanvasImage: 'https://example.com/curio/moonlit-backdrop.webp',
	bannerImage: 'https://example.com/curio/moonlit-banner.webp',             // optional
	thumbnailImage: 'https://example.com/curio/moonlit-thumb.webp',           // optional; falls back to renderThumbnail / fullCanvasImage

	// Existing lightweight SVG builders stay as instant fallbacks when image fields are omitted:
	renderTopBarDesktop(doc) { /* ... */ },
	renderTopBarMobile(doc) { /* ... */ },
	renderFullCanvas(doc) { /* ... */ },
	renderThumbnail(doc) { /* ... */ },
}
```

> **Note:** Full-Canvas custom images automatically inherit Curio's Subtle / Balanced / Vivid intensity opacity (`--bc-scenic-opacity`), and `loading="lazy"` + `decoding="async"` are always applied before `src`.

---

## 2. Add a Brand-New Theme in 1 File + `registry.ts`

### Step 1 — Define the theme

Create a definition in `src/core/themes/atmospheres.ts` (or your own file, e.g. `src/core/themes/aurora.ts`):

```ts
import {
	makeSvg,
	svgEl,
	type AtmosphereThemeDefinition,
} from './types';

export const auroraTheme: AtmosphereThemeDefinition = {
	id: 'aurora',
	group: 'atmosphere', // 'season' | 'atmosphere'
	label: 'Northern Lights', // Or use `labelKey` if added to src/i18n/locales/*.ts
	subtitle: 'Emerald aurora ribbons over midnight snow',
	showTopBarSkyInEditorial: true,
	particles: {
		preset: 'starry', // 'snow' | 'petals' | 'motes' | 'leaves' | 'sakura' | 'rain' | 'starry' | 'sunset' | 'moonlit'
		density: 1.1,     // optional density multiplier (defaults to 1)
	},
	artwork: {
		// Option A: Pure custom image artwork (zero SVG code needed!)
		topBarImage: 'https://example.com/aurora-topbar.webp',
		fullCanvasImage: 'https://example.com/aurora-backdrop.webp',

		// Option B (or fallback): Lightweight procedural SVG builders
		renderTopBarDesktop(doc) {
			const svg = makeSvg(doc, '0 0 1200 48', 'xMidYMid slice');
			svg.setAttribute('class', 'bc-topbar-sky-desktop');
			svg.appendChild(svgEl(doc, 'path', {
				d: 'M420,10 Q720,32 1200,8 L1200,0 L420,0 Z',
				fill: 'rgba(52, 211, 153, 0.24)',
			}));
			return svg;
		},
		renderTopBarMobile(doc) {
			const svg = makeSvg(doc, '0 0 390 48', 'xMidYMid slice');
			svg.setAttribute('class', 'bc-topbar-sky-mobile');
			svg.appendChild(svgEl(doc, 'path', {
				d: 'M140,8 Q260,26 390,10 L390,0 L140,0 Z',
				fill: 'rgba(52, 211, 153, 0.24)',
			}));
			return svg;
		},
	},
};
```

### Step 2 — Register it in `src/core/themes/registry.ts`

```ts
import { auroraTheme } from './aurora';
registerAtmosphereTheme(auroraTheme);
```

That's it! Once registered:
- **Settings → Appearance** displays it automatically in the matching group (`Seasons` or `Atmospheres`).
- **Backup & Import (`backupUtils.ts`)** accepts its ID automatically via `isValidAmbientSeason()`.
- **Particles (`AmbientEngine.ts`)** run the configured `particles.preset` and `particles.density` automatically.
- **TopBar, Full-Canvas, Banner, Switcher & Avatar charms (`SeasonalDecor.ts`)** delegate to its `artwork` automatically.
- *(Optional)* Add matching CSS palette variables for `[data-season="aurora"]` in `src/styles/ambient-banner.css` and localized strings in `src/i18n/locales/`.

## Coding Rules for Contributors

- **Zero `innerHTML`** and **zero `document.createElement`** — use `svgEl` / `makeSvg` (SVG DOM) or Obsidian's `parent.createDiv` / `parent.createEl` / `mountArtworkImage`.
- **Unique SVG IDs** — always generate `<linearGradient>` / `<radialGradient>` IDs with `nextSvgId('bc-...')` so split panes never collide.
- **Zero static `el.style.*`** — style via CSS classes and CSS custom properties.
