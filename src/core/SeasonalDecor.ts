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
	isVideoMediaPath,
	makeSvg,
	mountArtworkImage,
	mountArtworkVideo,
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

export interface TopBarDecorOptions {
	topBarMode?: string;
	animated?: boolean;
}

/**
 * Computes a stable identity key for a Custom Theme's TopBar media sky layer so
 * `StudioTopBar` can preserve live GIF/WebP/video playback seamlessly across view switches.
 */
export function computeTopBarCustomSkyKey(
	season: ResolvedSeasonTheme,
	decor: SeasonDecorMode,
	topBarMode = '',
): string {
	if (season === 'default' || decor === 'particles') return '';
	const theme = getAtmosphereTheme(season);
	if (!theme || theme.group !== 'custom') return '';
	const isFestive = decor === 'festive';
	const showSky = isFestive || (theme.showTopBarSkyInEditorial ?? true);
	if (!showSky) return '';
	const desktopImg = theme.artwork.topBarImage;
	const mobileImg = theme.artwork.mobileTopBarImage ?? theme.artwork.topBarImage;
	if (!desktopImg && !mobileImg) return '';
	return `${season}|${topBarMode}|${desktopImg ?? ''}|${mobileImg ?? ''}`;
}

/** Updates TopBar focal-Y CSS var and video play/pause state on a preserved custom sky host. */
export function syncPreservedTopBarSky(
	skyHost: HTMLElement,
	season: ResolvedSeasonTheme,
	animated = true,
): void {
	const theme = getAtmosphereTheme(season);
	const focusY = `${theme?.artwork.topBarFocusY ?? 50}%`;
	const mediaEls = skyHost.querySelectorAll<HTMLElement>('.bc-topbar-custom-img, .bc-topbar-custom-video');
	for (const el of Array.from(mediaEls)) {
		el.setCssProps({ '--bc-custom-topbar-y': focusY });
	}
	const doc = skyHost.ownerDocument;
	const reduced = Boolean(doc.defaultView?.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
	const shouldPlay = animated && !reduced && !doc.hidden;
	const videos = skyHost.querySelectorAll<HTMLVideoElement>('video.bc-topbar-custom-video');
	for (const vid of Array.from(videos)) {
		vid.autoplay = shouldPlay;
		if (shouldPlay) {
			if (vid.paused) void vid.play().catch(() => {});
		} else if (!vid.paused) {
			vid.pause();
		}
	}
}

/** Appends bottom-edge seasonal trim and responsive Desktop/Mobile sky artwork onto `.bc-topbar`. */
export function appendTopBarSeasonalDecor(
	bar: HTMLElement,
	season: ResolvedSeasonTheme,
	decor: SeasonDecorMode,
	options?: TopBarDecorOptions,
): void {
	if (season === 'default' || decor === 'particles') return;
	const theme = getAtmosphereTheme(season);
	if (!theme) return;

	const doc = bar.ownerDocument;
	const isFestive = decor === 'festive';
	const animated = options?.animated !== false;

	// 1. Bottom-edge SVG trim (delicate in Editorial, layered drift in Festive)
	if (theme.artwork.renderTopBarTrim) {
		const trimHost = bar.createDiv('bc-topbar-season-trim');
		trimHost.appendChild(theme.artwork.renderTopBarTrim(doc, isFestive));
	}

	const showSky =
		isFestive ||
		(theme.showTopBarSkyInEditorial ?? (theme.group === 'atmosphere' || theme.group === 'custom'));
	if (!showSky) return;

	// 2. Responsive TopBar scenic sky backdrop (custom image/video override OR Desktop 1200x48 + Mobile 390x48 SVGs)
	const desktopImg = theme.artwork.topBarImage;
	const mobileImg = theme.artwork.mobileTopBarImage ?? theme.artwork.topBarImage;
	const hasDesktop = Boolean(desktopImg || theme.artwork.renderTopBarDesktop);
	const hasMobile = Boolean(mobileImg || theme.artwork.renderTopBarMobile);
	if (!hasDesktop && !hasMobile) return;

	const focusY = `${theme.artwork.topBarFocusY ?? 50}%`;
	const skyHost = bar.createDiv('bc-topbar-festive-sky');
	if (theme.group === 'custom') {
		skyHost.dataset.customTheme = 'true';
		skyHost.dataset.skyKey = computeTopBarCustomSkyKey(season, decor, options?.topBarMode ?? '');
	}

	const mountTopBarMedia = (url: string, extraCls = '') => {
		const isVideo = isVideoMediaPath(url);
		const cls = extraCls
			? `${isVideo ? 'bc-topbar-custom-video' : 'bc-topbar-custom-img'} ${extraCls}`
			: (isVideo ? 'bc-topbar-custom-video' : 'bc-topbar-custom-img');
		const el = isVideo
			? mountArtworkVideo(skyHost, url, cls, animated)
			: mountArtworkImage(skyHost, url, cls, 'eager');
		el.setCssProps({ '--bc-custom-topbar-y': focusY });
	};

	if (desktopImg && desktopImg === mobileImg) {
		// Mount a single media element when desktop & mobile share the exact same URL (avoids duplicate video/GIF decode)
		mountTopBarMedia(desktopImg);
		return;
	}

	if (desktopImg) {
		mountTopBarMedia(desktopImg, 'bc-topbar-sky-desktop');
	} else if (theme.artwork.renderTopBarDesktop) {
		skyHost.appendChild(theme.artwork.renderTopBarDesktop(doc));
	}

	if (mobileImg) {
		mountTopBarMedia(mobileImg, 'bc-topbar-sky-mobile');
	} else if (theme.artwork.renderTopBarMobile) {
		skyHost.appendChild(theme.artwork.renderTopBarMobile(doc));
	}
}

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
 * for Full-Canvas Studio Atmosphere mode — supporting custom `artwork.fullCanvasImage`
 * (image, GIF/WebP, or hardware-accelerated `.mp4`/`.webm` video) and CSS-driven SVG silhouettes.
 */
export function renderFullCanvasBackdrop(
	parent: HTMLElement,
	theme: ResolvedSeasonTheme,
	animated = true,
): HTMLElement | null {
	if (theme === 'default') return null;
	const def = getAtmosphereTheme(theme);
	if (!def) return null;
	const hasCustomScrimOnly = def.group === 'custom' && Boolean(def.surfaceTintHex);
	if (!def.artwork.fullCanvasImage && !def.artwork.renderFullCanvas && !hasCustomScrimOnly) return null;

	const host = parent.createDiv('bc-ambient-scene');
	host.setAttribute('aria-hidden', 'true');
	host.dataset.sceneTheme = theme;

	if (def.artwork.fullCanvasImage) {
		if (isVideoMediaPath(def.artwork.fullCanvasImage)) {
			mountArtworkVideo(host, def.artwork.fullCanvasImage, 'bc-ambient-scene-video', animated);
		} else {
			mountArtworkImage(host, def.artwork.fullCanvasImage, 'bc-ambient-scene-img', 'eager');
		}
		host.createDiv('bc-ambient-scene-scrim');
	} else if (def.artwork.renderFullCanvas) {
		host.appendChild(def.artwork.renderFullCanvas(parent.ownerDocument));
	} else if (hasCustomScrimOnly) {
		host.createDiv('bc-ambient-scene-scrim');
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
	const mountThumb = (src: string) => {
		if (isVideoMediaPath(src)) {
			mountArtworkVideo(host, src, 'bc-season-thumb-img bc-theme-thumb-svg', false);
		} else {
			mountArtworkImage(host, src, 'bc-season-thumb-img bc-theme-thumb-svg', 'lazy');
		}
	};
	if (def?.artwork.thumbnailImage) {
		mountThumb(def.artwork.thumbnailImage);
		return;
	}
	if (def && !def.artwork.renderThumbnail) {
		const fallbackImg = def.artwork.fullCanvasImage ?? def.artwork.topBarImage;
		if (fallbackImg) {
			mountThumb(fallbackImg);
			return;
		}
	}
	host.appendChild(renderSeasonThumbnailSvg(host.ownerDocument, season));
}
