import type {
	AmbientConfig,
	AtmosphereIntensity,
	AtmosphereScope,
	ResolvedSeasonTheme,
	SeasonDecorMode,
	SeasonTheme,
} from '../types';
import {
	appendLinearGrad,
	getAtmosphereTheme,
	makeSvg,
	mountArtworkImage,
	nextSvgId,
	svgEl,
} from './themes';

/** Resolves `'auto'` into the active meteorological season from the calendar date. */
export function resolveEffectiveSeason(season: SeasonTheme | undefined, now: Date = new Date()): ResolvedSeasonTheme {
	if (!season || season === 'default') return 'default';
	if (season !== 'auto') return season;
	const month = now.getMonth() + 1; // 1..12
	if (month === 12 || month <= 2) return 'winter';
	if (month >= 3 && month <= 5) return 'spring';
	if (month >= 6 && month <= 8) return 'summer';
	return 'autumn';
}

/** Backward-compatible alias for `resolveEffectiveSeason`. */
export const resolveSeasonTheme = resolveEffectiveSeason;

export function resolveSeasonDecor(ambient?: AmbientConfig): SeasonDecorMode {
	const d = ambient?.decor;
	if (d === 'particles' || d === 'editorial' || d === 'festive') return d;
	return 'editorial';
}

export function resolveAtmosphereScope(ambient?: AmbientConfig): AtmosphereScope {
	return ambient?.scope === 'full' ? 'full' : 'topbar';
}

export function resolveAtmosphereIntensity(ambient?: AmbientConfig): AtmosphereIntensity {
	const i = ambient?.intensity;
	if (i === 'subtle' || i === 'balanced' || i === 'vivid') return i;
	return 'balanced';
}

/** Appends bottom-edge seasonal trim and responsive Desktop/Mobile sky artwork onto `.bc-topbar`. */
export function appendTopBarSeasonalDecor(
	bar: HTMLElement,
	season: ResolvedSeasonTheme,
	decor: SeasonDecorMode,
): void {
	if (season === 'default' || decor === 'particles') return;
	const theme = getAtmosphereTheme(season);
	if (!theme) return;

	const doc = bar.ownerDocument;
	const isFestive = decor === 'festive';

	// 1. Bottom-edge SVG trim (delicate in Editorial, layered drift in Festive)
	if (theme.artwork.renderTopBarTrim) {
		const trimHost = bar.createDiv('bc-topbar-season-trim');
		trimHost.appendChild(theme.artwork.renderTopBarTrim(doc, isFestive));
	}

	const showSky = isFestive || (theme.showTopBarSkyInEditorial ?? theme.group === 'atmosphere');
	if (!showSky) return;

	// 2. Responsive TopBar scenic sky backdrop (custom image override OR Desktop 1200x48 + Mobile 390x48 SVGs)
	const desktopImg = theme.artwork.topBarImage;
	const mobileImg = theme.artwork.mobileTopBarImage ?? theme.artwork.topBarImage;
	const hasDesktop = Boolean(desktopImg || theme.artwork.renderTopBarDesktop);
	const hasMobile = Boolean(mobileImg || theme.artwork.renderTopBarMobile);
	if (!hasDesktop && !hasMobile) return;

	const skyHost = bar.createDiv('bc-topbar-festive-sky');
	if (desktopImg) {
		mountArtworkImage(skyHost, desktopImg, 'bc-profile-banner-img bc-topbar-sky-desktop');
	} else if (theme.artwork.renderTopBarDesktop) {
		skyHost.appendChild(theme.artwork.renderTopBarDesktop(doc));
	}

	if (mobileImg) {
		mountArtworkImage(skyHost, mobileImg, 'bc-profile-banner-img bc-topbar-sky-mobile');
	} else if (theme.artwork.renderTopBarMobile) {
		skyHost.appendChild(theme.artwork.renderTopBarMobile(doc));
	}
}

/** Semantic alias for mounting the TopBar seasonal trim and sky backdrop. */
export const mountTopBarSeasonSky = appendTopBarSeasonalDecor;

/** Appends a fluffy snow cap (Winter) or seasonal micro-accent along the top of the Space Switcher pill. */
export function appendFrostCap(
	host: HTMLElement,
	season: ResolvedSeasonTheme,
	decor: SeasonDecorMode,
): void {
	if (season === 'default' || decor === 'particles') return;
	const theme = getAtmosphereTheme(season);
	const charm = theme?.artwork.renderSwitcherCharm?.(host.ownerDocument, decor);
	if (charm) host.appendChild(charm);
}

/** Appends a Festive charm (Santa hat / maple leaf / sakura blossom / sun / etc.) onto Top Bar or Hero Avatar wrapper. */
export function appendAvatarSeasonalCharm(
	wrap: HTMLElement,
	season: ResolvedSeasonTheme,
	decor: SeasonDecorMode,
	variant: 'topbar' | 'hero' = 'topbar',
): void {
	if (season === 'default' || decor !== 'festive') return;
	const theme = getAtmosphereTheme(season);
	const svg = theme?.artwork.renderAvatarCharm?.(wrap.ownerDocument);
	if (!svg) return;
	const charmHost = wrap.createSpan(variant === 'hero' ? 'bc-avatar-charm bc-hero-avatar-charm' : 'bc-avatar-charm');
	charmHost.appendChild(svg);
}

/**
 * Appends seasonal vignette, sculpted bottom snow/petal ridge, and (in Festive mode)
 * an overhanging top-left canopy plus bottom-right scene or upper-right sparkle scatter
 * — or a custom `artwork.bannerImage` override when configured on the theme.
 */
export function appendBannerSeasonalDecor(
	banner: HTMLElement,
	season: ResolvedSeasonTheme,
	decor: SeasonDecorMode,
	hasCustomSticker: boolean,
): void {
	if (season === 'default' || decor === 'particles') return;
	const theme = getAtmosphereTheme(season);
	if (!theme) return;

	const tintHost = banner.createDiv('bc-banner-season-tint');
	if (theme.artwork.bannerImage) {
		mountArtworkImage(tintHost, theme.artwork.bannerImage, 'bc-profile-banner-img');
		return;
	}
	theme.artwork.renderBannerDecor?.(banner, decor, hasCustomSticker);
}

/**
 * Renders an original, minimalist bottom-anchored scenic backdrop (`.bc-ambient-scene`)
 * for Full-Canvas Studio Atmosphere mode — supporting both custom `artwork.fullCanvasImage`
 * overrides and CSS-driven Dark/Light SVG silhouettes from the central theme registry.
 */
export function renderFullCanvasBackdrop(
	parent: HTMLElement,
	theme: ResolvedSeasonTheme,
): HTMLElement | null {
	if (theme === 'default') return null;
	const def = getAtmosphereTheme(theme);
	if (!def) return null;
	if (!def.artwork.fullCanvasImage && !def.artwork.renderFullCanvas) return null;

	const host = parent.createDiv('bc-ambient-scene');
	host.setAttribute('aria-hidden', 'true');
	host.dataset.sceneTheme = theme;

	if (def.artwork.fullCanvasImage) {
		mountArtworkImage(host, def.artwork.fullCanvasImage, 'bc-profile-banner-img bc-ambient-scene-svg');
	} else if (def.artwork.renderFullCanvas) {
		host.appendChild(def.artwork.renderFullCanvas(parent.ownerDocument));
	}
	return host;
}

function buildDefaultThumbnailSvg(doc: Document): SVGSVGElement {
	const svg = makeSvg(doc, '0 0 220 72', 'xMidYMid slice');
	svg.setAttribute('class', 'bc-theme-thumb-svg');
	svg.appendChild(svgEl(doc, 'rect', { width: '220', height: '72', fill: 'var(--bc-surface-subtle)' }));
	svg.appendChild(svgEl(doc, 'rect', { x: '14', y: '14', width: '58', height: '44', rx: '6', fill: 'var(--bc-surface)', stroke: 'var(--bc-border)', 'stroke-width': '1' }));
	svg.appendChild(svgEl(doc, 'rect', { x: '81', y: '14', width: '58', height: '44', rx: '6', fill: 'var(--bc-surface)', stroke: 'var(--bc-border)', 'stroke-width': '1' }));
	svg.appendChild(svgEl(doc, 'rect', { x: '148', y: '14', width: '58', height: '44', rx: '6', fill: 'var(--bc-surface)', stroke: 'var(--bc-border)', 'stroke-width': '1' }));
	svg.appendChild(svgEl(doc, 'line', { x1: '24', y1: '44', x2: '56', y2: '44', stroke: 'var(--bc-ink-faint)', 'stroke-width': '2', 'stroke-linecap': 'round', opacity: '0.45' }));
	svg.appendChild(svgEl(doc, 'line', { x1: '91', y1: '44', x2: '124', y2: '44', stroke: 'var(--bc-ink-faint)', 'stroke-width': '2', 'stroke-linecap': 'round', opacity: '0.45' }));
	svg.appendChild(svgEl(doc, 'line', { x1: '158', y1: '44', x2: '188', y2: '44', stroke: 'var(--bc-ink-faint)', 'stroke-width': '2', 'stroke-linecap': 'round', opacity: '0.45' }));
	return svg;
}

function buildAutoThumbnailSvg(doc: Document): SVGSVGElement {
	const svg = makeSvg(doc, '0 0 220 72', 'xMidYMid slice');
	svg.setAttribute('class', 'bc-theme-thumb-svg');
	const defs = svgEl(doc, 'defs', {});
	svg.appendChild(defs);
	const gid = nextSvgId('bc-th-auto');
	appendLinearGrad(doc, defs, gid, { x1: '0', y1: '0', x2: '1', y2: '1' }, [
		['0%', '#1e3a6e'],
		['34%', '#5a2d5a'],
		['68%', '#8c5324'],
		['100%', '#4d2219'],
	]);
	svg.appendChild(svgEl(doc, 'rect', { width: '220', height: '72', fill: `url(#${gid})` }));
	svg.appendChild(svgEl(doc, 'circle', { cx: '42', cy: '36', r: '12', fill: '#7cc4fa', opacity: '0.88' }));
	svg.appendChild(svgEl(doc, 'circle', { cx: '90', cy: '36', r: '12', fill: '#f48fb1', opacity: '0.88' }));
	svg.appendChild(svgEl(doc, 'circle', { cx: '138', cy: '36', r: '12', fill: '#f6c453', opacity: '0.88' }));
	svg.appendChild(svgEl(doc, 'circle', { cx: '184', cy: '36', r: '12', fill: '#e58a48', opacity: '0.88' }));
	svg.appendChild(svgEl(doc, 'path', { d: 'M0,72 L0,60 Q65,52 135,60 T220,56 L220,72 Z', fill: 'rgba(255,255,255,0.16)' }));
	return svg;
}

/** Builds a miniature scenic SVG thumbnail for Settings -> Appearance theme cards using DOM SVG nodes. */
export function renderSeasonThumbnailSvg(doc: Document, season: SeasonTheme): SVGSVGElement {
	if (season === 'default') return buildDefaultThumbnailSvg(doc);
	if (season === 'auto') return buildAutoThumbnailSvg(doc);
	const def = getAtmosphereTheme(season);
	if (def?.artwork.renderThumbnail) {
		return def.artwork.renderThumbnail(doc);
	}
	return buildDefaultThumbnailSvg(doc);
}

/**
 * Mounts a Settings -> Appearance theme card preview inside `host`, preferring an explicit
 * `artwork.thumbnailImage`, then `artwork.renderThumbnail`, then `fullCanvasImage` / `topBarImage`
 * for image-only themes, and finally falling back to the neutral card SVG.
 */
export function mountSeasonThumbnail(host: HTMLElement, season: SeasonTheme): void {
	const def = season === 'default' || season === 'auto' ? undefined : getAtmosphereTheme(season);
	if (def?.artwork.thumbnailImage) {
		mountArtworkImage(host, def.artwork.thumbnailImage, 'bc-profile-banner-img bc-theme-thumb-svg');
		return;
	}
	if (def && !def.artwork.renderThumbnail) {
		const fallbackImg = def.artwork.fullCanvasImage ?? def.artwork.topBarImage;
		if (fallbackImg) {
			mountArtworkImage(host, fallbackImg, 'bc-profile-banner-img bc-theme-thumb-svg');
			return;
		}
	}
	host.appendChild(renderSeasonThumbnailSvg(host.ownerDocument, season));
}
