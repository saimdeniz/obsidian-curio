import type { CanvasBackgroundConfig, ResolvedThemeMode, ThemeMode } from '../types';

/** Resolves `'system'` against Obsidian's live `theme-light` / `theme-dark` body class (with OS fallback). */
export function resolveThemeMode(mode: ThemeMode, doc?: Document | null): ResolvedThemeMode {
	if (mode === 'dark' || mode === 'light') return mode;
	const targetDoc = doc ?? (typeof activeDocument !== 'undefined' ? activeDocument : null);
	const bodyCls = targetDoc?.body?.classList;
	if (bodyCls?.contains('theme-light')) return 'light';
	if (bodyCls?.contains('theme-dark')) return 'dark';
	if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
		return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
	}
	return 'dark';
}

export interface HSL {
	h: number; // 0..360
	s: number; // 0..100
	l: number; // 0..100
}

export interface DerivedAccentPalette {
	accent: string;
	accentSoft: string;
	accentFg: string;
	heat1: string;
	heat2: string;
	heat3: string;
	heat4: string;
}

export function hexToHsl(hex: string): HSL | null {
	if (!hex || typeof hex !== 'string') return null;
	const clean = hex.trim().replace(/^#/, '');
	let r: number;
	let g: number;
	let b: number;
	if (clean.length === 3) {
		r = parseInt(clean[0] + clean[0], 16);
		g = parseInt(clean[1] + clean[1], 16);
		b = parseInt(clean[2] + clean[2], 16);
	} else if (clean.length === 6) {
		r = parseInt(clean.slice(0, 2), 16);
		g = parseInt(clean.slice(2, 4), 16);
		b = parseInt(clean.slice(4, 6), 16);
	} else {
		return null;
	}
	if (isNaN(r) || isNaN(g) || isNaN(b)) return null;

	const rn = r / 255;
	const gn = g / 255;
	const bn = b / 255;
	const max = Math.max(rn, gn, bn);
	const min = Math.min(rn, gn, bn);
	let h = 0;
	let s = 0;
	const l = (max + min) / 2;

	if (max !== min) {
		const d = max - min;
		s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
		switch (max) {
			case rn: h = (gn - bn) / d + (gn < bn ? 6 : 0); break;
			case gn: h = (bn - rn) / d + 2; break;
			case bn: h = (rn - gn) / d + 4; break;
		}
		h /= 6;
	}

	return {
		h: Math.round(h * 360) % 360,
		s: Math.round(s * 100),
		l: Math.round(l * 100),
	};
}

export function hslToHex(h: number, s: number, l: number): string {
	const hh = ((h % 360) + 360) % 360;
	const ss = Math.max(0, Math.min(100, s)) / 100;
	const ll = Math.max(0, Math.min(100, l)) / 100;
	const a = ss * Math.min(ll, 1 - ll);
	const f = (n: number) => {
		const k = (n + hh / 30) % 12;
		const color = ll - a * Math.max(Math.min(k - 3, 9 - k, 1), -1);
		return Math.round(255 * color).toString(16).padStart(2, '0');
	};
	return `#${f(0)}${f(8)}${f(4)}`;
}

/**
 * Derives accessible Editorial Archive accent tokens + 4-step heatmap ink ramp
 * from any user-selected hex color, strictly adhering to design.md Section 2.2.
 */
export function deriveAccentPalette(hex: string, mode: ThemeMode): DerivedAccentPalette {
	const parsed = hexToHsl(hex) ?? { h: 11, s: 66, l: 47 };
	const { h, s, l } = parsed;
	const isDark = resolveThemeMode(mode) === 'dark';

	const safeS = Math.max(25, Math.min(82, s));
	const safeL = isDark
		? Math.max(54, Math.min(72, l + 10))
		: Math.max(34, Math.min(50, l));

	const accent = hslToHex(h, safeS, safeL);
	const accentSoft = `hsla(${h}, ${safeS}%, ${safeL}%, ${isDark ? 0.16 : 0.11})`;
	const accentFg = safeL > 58 ? '#141311' : '#FAF8F3';

	if (isDark) {
		return {
			accent,
			accentSoft,
			accentFg,
			heat1: hslToHex(h, Math.max(22, safeS - 20), 22),
			heat2: hslToHex(h, Math.max(30, safeS - 10), 34),
			heat3: hslToHex(h, safeS, 48),
			heat4: hslToHex(h, Math.min(88, safeS + 8), 64),
		};
	}

	return {
		accent,
		accentSoft,
		accentFg,
		heat1: hslToHex(h, Math.max(22, safeS - 14), 82),
		heat2: hslToHex(h, Math.max(32, safeS - 4), 68),
		heat3: hslToHex(h, safeS, 52),
		heat4: hslToHex(h, Math.min(88, safeS + 8), 36),
	};
}

function hexToRgba(hex: string, alpha: number): string {
	const clean = (hex || '').trim().replace(/^#/, '');
	let r = 20, g = 19, b = 17;
	if (clean.length === 3) {
		r = parseInt(clean[0] + clean[0], 16);
		g = parseInt(clean[1] + clean[1], 16);
		b = parseInt(clean[2] + clean[2], 16);
	} else if (clean.length === 6) {
		r = parseInt(clean.slice(0, 2), 16);
		g = parseInt(clean.slice(2, 4), 16);
		b = parseInt(clean.slice(4, 6), 16);
	}
	if (isNaN(r) || isNaN(g) || isNaN(b)) return `rgba(20, 19, 17, ${alpha})`;
	return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
}

/** Applies derived accent tokens + optional solid/gradient studio backdrop to `.beacon-root`. */
export function applyStudioTheme(
	el: HTMLElement,
	mode: ThemeMode,
	accentHex: string,
	background?: CanvasBackgroundConfig,
): void {
	const resolved = resolveThemeMode(mode, el.ownerDocument);
	el.dataset.mode = resolved;
	el.dataset.bgMode = background?.mode ?? 'default';
	const derived = deriveAccentPalette(accentHex, resolved);
	el.style.setProperty('--bc-accent', derived.accent);
	el.style.setProperty('--bc-s1', derived.accent);
	el.style.setProperty('--bc-accent-soft', derived.accentSoft);
	el.style.setProperty('--bc-accent-fg', derived.accentFg);
	el.style.setProperty('--bc-heat-1', derived.heat1);
	el.style.setProperty('--bc-heat-2', derived.heat2);
	el.style.setProperty('--bc-heat-3', derived.heat3);
	el.style.setProperty('--bc-heat-4', derived.heat4);

	// Derive harmonious vibrant multi-hue series (--bc-s2..s6) shifted cleanly from user accent
	const baseHsl = hexToHsl(accentHex) ?? { h: 11, s: 66, l: 47 };
	const isDark = resolved === 'dark';
	const sat = isDark ? 64 : 58;
	const lit = isDark ? 63 : 42;
	const offsets = [150, 215, 290, 35, 335];
	offsets.forEach((deg, i) => {
		el.style.setProperty(`--bc-s${i + 2}`, hslToHex((baseHsl.h + deg) % 360, sat, lit));
	});

	// Reset custom backdrop overrides first
	el.style.removeProperty('--bc-canvas-bg');
	el.style.removeProperty('--bc-bg');
	el.style.removeProperty('--bc-surface');
	el.style.removeProperty('--bc-surface-elevated');
	el.style.removeProperty('--bc-surface-subtle');
	el.style.removeProperty('--bc-panel-solid');
	el.style.removeProperty('--bc-border');

	if (!background || background.mode === 'default') return;

	if (background.mode === 'solid') {
		const hsl = hexToHsl(background.colorA);
		if (hsl) {
			const baseL = isDark ? Math.min(26, hsl.l) : Math.max(82, hsl.l);
			const baseHex = hslToHex(hsl.h, Math.min(48, hsl.s), baseL);
			const elevHex = hslToHex(hsl.h, Math.min(44, hsl.s), isDark ? Math.min(32, baseL + 4) : Math.min(99, baseL + 4));
			const subtleHex = hslToHex(hsl.h, Math.min(40, hsl.s), isDark ? Math.min(36, baseL + 7) : Math.max(76, baseL - 5));
			const borderHex = hslToHex(hsl.h, Math.min(30, hsl.s), isDark ? Math.min(44, baseL + 13) : Math.max(66, baseL - 14));
			el.style.setProperty('--bc-bg', baseHex);
			el.style.setProperty('--bc-surface', baseHex);
			el.style.setProperty('--bc-surface-elevated', elevHex);
			el.style.setProperty('--bc-panel-solid', elevHex);
			el.style.setProperty('--bc-surface-subtle', subtleHex);
			el.style.setProperty('--bc-border', borderHex);
			el.style.setProperty('--bc-canvas-bg', baseHex);
		}
		return;
	}

	if (background.mode === 'gradient') {
		const intensity = Math.max(0.1, Math.min(0.75, background.intensity ?? 0.35));
		const cA = hexToRgba(background.colorA || '#3A231B', intensity);
		const cB = hexToRgba(background.colorB || '#192938', intensity * 0.8);
		const gradientCss = background.style === 'diagonal'
			? `linear-gradient(135deg, ${cA} 0%, ${cB} 100%)`
			: background.style === 'radial'
			? `radial-gradient(circle at 16% 12%, ${cA} 0%, transparent 56%), radial-gradient(circle at 84% 84%, ${cB} 0%, transparent 58%)`
			: `radial-gradient(ellipse 85% 48% at 50% 0%, ${cA} 0%, transparent 72%), radial-gradient(ellipse 65% 45% at 85% 100%, ${cB} 0%, transparent 70%)`;
		el.style.setProperty('--bc-canvas-bg', `${gradientCss}, var(--bc-bg)`);
		// Subtle translucent studio cells, while overlays/drawers/popovers stay 100% opaque via --bc-panel-solid!
		el.style.setProperty('--bc-surface', isDark ? 'rgba(20, 19, 17, 0.56)' : 'rgba(246, 243, 236, 0.62)');
		el.style.setProperty('--bc-surface-elevated', isDark ? 'rgba(28, 26, 23, 0.82)' : 'rgba(251, 249, 244, 0.86)');
		el.style.setProperty('--bc-panel-solid', isDark ? '#1C1A17' : '#FBF9F4');
	}
}

const WIDGET_ACCENT_PROPS = [
	'--bc-accent',
	'--bc-accent-soft',
	'--bc-accent-fg',
	'--bc-heat-1',
	'--bc-heat-2',
	'--bc-heat-3',
	'--bc-heat-4',
	'--bc-s1',
	'--bc-s2',
	'--bc-s3',
	'--bc-s4',
	'--bc-s5',
	'--bc-s6',
] as const;

/**
 * Applies (or clears) a per-widget 16M custom accent color directly on a widget card element.
 * Automatically tints bars, heatmaps, cross-tab cells, progress meters, sparklines, and multi-series
 * charts while preserving clear peak contrast and readability in both dark and light themes.
 */
export function applyWidgetAccentVars(
	el: HTMLElement,
	accentHex: string | undefined,
	mode: ThemeMode,
): void {
	const baseHsl = accentHex ? hexToHsl(accentHex) : null;
	if (!accentHex || !baseHsl) {
		for (const p of WIDGET_ACCENT_PROPS) el.style.removeProperty(p);
		return;
	}
	const resolved = resolveThemeMode(mode, el.ownerDocument);
	const derived = deriveAccentPalette(accentHex, resolved);
	const isDark = resolved === 'dark';
	el.style.setProperty('--bc-accent', derived.accent);
	el.style.setProperty('--bc-accent-soft', derived.accentSoft);
	el.style.setProperty('--bc-accent-fg', derived.accentFg);
	el.style.setProperty('--bc-heat-1', derived.heat1);
	el.style.setProperty('--bc-heat-2', derived.heat2);
	el.style.setProperty('--bc-heat-3', derived.heat3);
	el.style.setProperty('--bc-heat-4', derived.heat4);
	el.style.setProperty('--bc-s1', derived.accent);
	// Same-hue softer bar tone so Timeline/Histogram/Weekday non-peak bars harmonize while Peak still pops
	const barSat = Math.max(28, Math.min(68, baseHsl.s - 12));
	const barLit = isDark ? 42 : 62;
	el.style.setProperty('--bc-s2', hslToHex(baseHsl.h, barSat, barLit));

	// Harmonious shifted tones for multi-series charts (Donut, Distribution, Treemap, Stacked bars)
	const sat = isDark ? 64 : 58;
	const lit = isDark ? 62 : 42;
	const offsets = [145, 215, 285, 38];
	offsets.forEach((deg, idx) => {
		el.style.setProperty(`--bc-s${idx + 3}`, hslToHex((baseHsl.h + deg) % 360, sat, lit));
	});
}
