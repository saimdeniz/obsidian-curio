import type { I18nKey } from '../../i18n';
import type { ResolvedSeasonTheme, SeasonDecorMode } from '../../types';
import { SVG_NS } from '../utils';

/** Theme grouping displayed in Settings -> Appearance. */
export type AtmosphereThemeGroup = 'season' | 'atmosphere' | 'custom';

/**
 * Built-in resolved theme IDs plus open string support so contributors can
 * register brand-new themes without editing core union types first.
 */
export type AtmosphereThemeId = Exclude<ResolvedSeasonTheme, 'default'> | (string & {});

/** Built-in particle presets rendered by `AmbientEngine`. */
export type ThemeParticlePreset =
	| 'snow'
	| 'petals'
	| 'motes'
	| 'leaves'
	| 'sakura'
	| 'rain'
	| 'starry'
	| 'sunset'
	| 'moonlit';

export interface ThemeParticleConfig {
	preset: ThemeParticlePreset | 'none';
	/** Optional density multiplier applied on top of scope/intensity scaling (defaults to `1`). */
	density?: number;
}

/**
 * Declarative artwork layer for an atmosphere theme.
 *
 * Every visual slot supports BOTH:
 * - **Custom image artwork** (`topBarImage`, `mobileTopBarImage`, `fullCanvasImage`, `bannerImage`, `thumbnailImage`)
 *   accepting PNG/WebP/SVG URLs or resolved Obsidian vault resource URLs, rendered safely with
 *   `loading="lazy"` and `decoding="async"` before `src`.
 * - **Lightweight procedural SVG builders** (`renderTopBarDesktop`, `renderTopBarMobile`, `renderFullCanvas`,
 *   `renderThumbnail`, `renderTopBarTrim?`, `renderBannerDecor?`, `renderSwitcherCharm?`, `renderAvatarCharm?`)
 *   used automatically whenever no custom image override is set.
 */
export interface ThemeArtwork {
	/** Optional desktop TopBar artwork image URL/resource path (overrides `renderTopBarDesktop`). */
	topBarImage?: string;
	/** Optional mobile TopBar artwork image URL/resource path (falls back to `topBarImage`, then `renderTopBarMobile`). */
	mobileTopBarImage?: string;
	/** Optional Full-Canvas backdrop image URL/resource path (overrides `renderFullCanvas`). */
	fullCanvasImage?: string;
	/** Optional Archive/Profile banner artwork image URL/resource path (overrides `renderBannerDecor`). */
	bannerImage?: string;
	/** Optional Settings -> Appearance card thumbnail image URL/resource path (overrides `renderThumbnail`). */
	thumbnailImage?: string;
	/** Optional vertical crop focus percentage (`0..100`, default `50`) for TopBar artwork images. */
	topBarFocusY?: number;

	renderTopBarDesktop?: (doc: Document) => SVGSVGElement;
	renderTopBarMobile?: (doc: Document) => SVGSVGElement;
	renderTopBarTrim?: (doc: Document, isFestive: boolean) => SVGSVGElement;
	renderFullCanvas?: (doc: Document) => SVGSVGElement;
	renderThumbnail?: (doc: Document) => SVGSVGElement;
	renderBannerDecor?: (banner: HTMLElement, decor: SeasonDecorMode, hasCustomSticker: boolean) => void;
	renderSwitcherCharm?: (doc: Document, decor: SeasonDecorMode) => SVGSVGElement | null;
	renderAvatarCharm?: (doc: Document) => SVGSVGElement;
}

/** Complete, self-contained registration contract for a Curio Seasonal or Atmosphere theme. */
export interface AtmosphereThemeDefinition {
	id: AtmosphereThemeId;
	group: AtmosphereThemeGroup;
	/** Primary i18n dictionary key for the theme name. */
	labelKey?: I18nKey;
	/** Fallback display label for custom/external themes without an i18n key. */
	label?: string;
	/** Primary i18n dictionary key for the theme subtitle. */
	subtitleKey?: I18nKey;
	/** Fallback subtitle for custom/external themes without an i18n key. */
	subtitle?: string;
	/** Whether TopBar sky artwork is shown in `editorial` decor mode (defaults to `true` for `'atmosphere'` and `'custom'` themes). */
	showTopBarSkyInEditorial?: boolean;
	/** Optional primary accent hex color used when `ambient.autoApplyAccent` is enabled. */
	accentHex?: string;
	/** Optional subtle atmospheric surface/scrim tint hex color for full-canvas backdrop contrast. */
	surfaceTintHex?: string;
	particles: ThemeParticleConfig;
	artwork: ThemeArtwork;
}

// ── Shared SVG & Image DOM Helpers (Zero innerHTML, Zero document.createElement) ──

let svgUid = 0;

/** Returns a collision-free SVG element ID so split panes never clash on gradient URLs. */
export function nextSvgId(prefix: string): string {
	svgUid += 1;
	return `${prefix}-${svgUid}`;
}

export function svgEl(doc: Document, tag: string, attrs: Record<string, string>): SVGElement {
	const el = doc.createElementNS(SVG_NS, tag);
	for (const [k, v] of Object.entries(attrs)) {
		el.setAttribute(k, v);
	}
	return el;
}

export function makeSvg(doc: Document, viewBox: string, preserveAspectRatio?: string): SVGSVGElement {
	const svg = doc.createElementNS(SVG_NS, 'svg');
	svg.setAttribute('viewBox', viewBox);
	svg.setAttribute('fill', 'none');
	svg.setAttribute('aria-hidden', 'true');
	if (preserveAspectRatio) svg.setAttribute('preserveAspectRatio', preserveAspectRatio);
	return svg;
}

export function appendLinearGrad(
	doc: Document,
	defs: SVGElement,
	id: string,
	coords: { x1: string; y1: string; x2: string; y2: string },
	stops: [string, string, string?][],
): void {
	const grad = svgEl(doc, 'linearGradient', { id, ...coords });
	for (const [offset, color, opacity] of stops) {
		const attrs: Record<string, string> = { offset, 'stop-color': color };
		if (opacity !== undefined) attrs['stop-opacity'] = opacity;
		grad.appendChild(svgEl(doc, 'stop', attrs));
	}
	defs.appendChild(grad);
}

export function appendRadialGlowDef(
	doc: Document,
	defs: SVGElement,
	id: string,
	stops: [string, string, string, string][],
): void {
	const grad = svgEl(doc, 'radialGradient', { id, cx: '50%', cy: '50%', r: '50%' });
	for (const [offset, cls, fallback, opacity] of stops) {
		grad.appendChild(svgEl(doc, 'stop', { offset, class: cls, 'stop-color': fallback, 'stop-opacity': opacity }));
	}
	defs.appendChild(grad);
}

export function appendLinearGlowDef(
	doc: Document,
	defs: SVGElement,
	id: string,
	coords: { x1: string; y1: string; x2: string; y2: string },
	stops: [string, string, string, string][],
): void {
	const grad = svgEl(doc, 'linearGradient', { id, ...coords });
	for (const [offset, cls, fallback, opacity] of stops) {
		grad.appendChild(svgEl(doc, 'stop', { offset, class: cls, 'stop-color': fallback, 'stop-opacity': opacity }));
	}
	defs.appendChild(grad);
}

/** Draws a crisp 6-point crystalline snowflake centered at (cx, cy) with radius r. */
export function appendCrystalFlake(
	doc: Document,
	parent: SVGElement,
	cx: number,
	cy: number,
	r: number,
	opacity: number,
	color = '#e6f6ff',
): void {
	const g = svgEl(doc, 'g', {
		transform: `translate(${cx} ${cy})`,
		stroke: color,
		'stroke-width': String(Math.max(0.9, r * 0.14)),
		'stroke-linecap': 'round',
		opacity: String(opacity),
	});
	for (let i = 0; i < 6; i++) {
		const a = (Math.PI / 3) * i;
		const cos = Math.cos(a);
		const sin = Math.sin(a);
		const x2 = (cos * r).toFixed(1);
		const y2 = (sin * r).toFixed(1);
		g.appendChild(svgEl(doc, 'line', { x1: '0', y1: '0', x2, y2 }));
		const mx = cos * r * 0.56;
		const my = sin * r * 0.56;
		const br = r * 0.34;
		for (const side of [-1, 1]) {
			const ba = a + side * 0.65;
			g.appendChild(svgEl(doc, 'line', {
				x1: mx.toFixed(1),
				y1: my.toFixed(1),
				x2: (mx + Math.cos(ba) * br).toFixed(1),
				y2: (my + Math.sin(ba) * br).toFixed(1),
			}));
		}
	}
	parent.appendChild(g);
}

/** Draws a stylized 5-petal sakura blossom centered at (cx, cy). */
export function appendSakuraBloom(
	doc: Document,
	parent: SVGElement,
	cx: number,
	cy: number,
	r: number,
	petalColor = '#f9a8d4',
	opacity = 0.94,
): void {
	const g = svgEl(doc, 'g', { transform: `translate(${cx} ${cy})`, opacity: String(opacity) });
	for (let i = 0; i < 5; i++) {
		const deg = i * 72 - 18;
		g.appendChild(svgEl(doc, 'ellipse', {
			cx: '0',
			cy: String(-r * 0.62),
			rx: String(r * 0.42),
			ry: String(r * 0.64),
			transform: `rotate(${deg})`,
			fill: petalColor,
		}));
	}
	g.appendChild(svgEl(doc, 'circle', { cx: '0', cy: '0', r: String(r * 0.28), fill: '#fde047' }));
	parent.appendChild(g);
}

/** Draws a true crescent moon `<path>` (transparent cutout — crisp in both Dark and Light Mode). */
export function appendCrescentMoon(
	doc: Document,
	parent: SVGElement,
	cx: number,
	cy: number,
	r: number,
	fill = '#fef9c3',
): void {
	const x1 = (cx - 0.076 * r).toFixed(2);
	const y1 = (cy - 0.997 * r).toFixed(2);
	const x2 = (cx + 0.936 * r).toFixed(2);
	const y2 = (cy + 0.351 * r).toFixed(2);
	const rOut = r.toFixed(2);
	const rIn = (r * 0.853).toFixed(2);
	parent.appendChild(svgEl(doc, 'path', {
		d: `M${x1} ${y1} A${rOut} ${rOut} 0 1 0 ${x2} ${y2} A${rIn} ${rIn} 0 0 1 ${x1} ${y1} Z`,
		fill,
	}));
}

/**
 * Safely mounts a decorative custom artwork `<img>` using Obsidian DOM helpers with
 * `loading` and `decoding="async"` explicitly set before `src`.
 */
export function mountArtworkImage(
	parent: HTMLElement,
	src: string,
	cls: string,
	loading: 'lazy' | 'eager' = 'lazy',
): HTMLImageElement {
	const img = parent.createEl('img', {
		cls,
		attr: {
			loading,
			decoding: 'async',
			alt: '',
			'aria-hidden': 'true',
		},
	});
	img.src = src;
	return img;
}

/**
 * Safely mounts a muted looping hardware-accelerated `<video>` artwork layer using
 * Obsidian DOM helpers, respecting `autoplay`, `prefers-reduced-motion`, and document visibility.
 */
export function mountArtworkVideo(
	parent: HTMLElement,
	src: string,
	cls: string,
	autoplay = true,
): HTMLVideoElement {
	const doc = parent.ownerDocument;
	const reduced = Boolean(doc.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
	const shouldPlay = autoplay && !reduced && !doc.hidden;
	const attrs: Record<string, string> = {
		preload: 'auto',
		muted: '',
		loop: '',
		playsinline: '',
		'aria-hidden': 'true',
	};
	if (shouldPlay) {
		attrs.autoplay = '';
	}
	const video = parent.createEl('video', { cls, attr: attrs });
	video.muted = true;
	video.loop = true;
	video.playsInline = true;
	video.autoplay = shouldPlay;
	video.preload = 'auto';
	video.src = src;
	if (shouldPlay) {
		void video.play().catch(() => {});
	}
	return video;
}
