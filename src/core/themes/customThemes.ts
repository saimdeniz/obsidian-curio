import { TFile, type App } from 'obsidian';
import type {
	CurioSettings,
	CustomThemeConfig,
	CustomThemeParticlePreset,
	ResolvedSeasonTheme,
	SeasonTheme,
	VisualPreset,
} from '../../types';
import { DEFAULT_PROFILE } from '../../types';
import { hexToHsl, hslToHex } from '../ColorEngine';
import {
	clearAtmosphereThemesByGroup,
	getAtmosphereTheme,
	registerAtmosphereTheme,
} from './registry';

export const CUSTOM_THEME_PREFIX = 'custom:';
export const MAX_CUSTOM_THEMES = 50;

export const BUILT_IN_THEME_ACCENTS: Record<string, string> = {
	winter: '#60A5FA',
	spring: '#F472B6',
	summer: '#F59E0B',
	autumn: '#EA580C',
	sakura: '#F472B6',
	rain: '#38BDF8',
	starry: '#818CF8',
	sunset: '#FB7185',
	moonlit: '#C084FC',
};

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const HEX_COLOR_RE = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
const VIDEO_MEDIA_EXT_RE = /\.(mp4|webm)$/i;
const THEME_MEDIA_MIME_BY_EXT: Record<string, string> = {
	webp: 'image/webp',
	gif: 'image/gif',
	png: 'image/png',
	jpg: 'image/jpeg',
	jpeg: 'image/jpeg',
	avif: 'image/avif',
	svg: 'image/svg+xml',
	mp4: 'video/mp4',
	webm: 'video/webm',
};
const VALID_PARTICLE_PRESETS = new Set<CustomThemeParticlePreset>([
	'none',
	'snow',
	'petals',
	'motes',
	'leaves',
	'sakura',
	'rain',
	'starry',
	'sunset',
	'moonlit',
]);

export type PaletteExtractionResult =
	| { ok: true; accentHex: string; surfaceTintHex: string; swatches: string[] }
	| { ok: false; reason: 'cors' | 'load' };

function isPlainObject(val: unknown): val is Record<string, unknown> {
	return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function normalizeHex(val: unknown): string | undefined {
	if (typeof val !== 'string') return undefined;
	const trimmed = val.trim();
	if (!HEX_COLOR_RE.test(trimmed)) return undefined;
	return trimmed.toUpperCase();
}

function resolveSeasonWithoutCycle(season: SeasonTheme | undefined, now: Date = new Date()): ResolvedSeasonTheme {
	if (!season || season === 'default') return 'default';
	if (season !== 'auto') return season;
	const month = now.getMonth() + 1;
	if (month === 12 || month <= 2) return 'winter';
	if (month >= 3 && month <= 5) return 'spring';
	if (month >= 6 && month <= 8) return 'summer';
	return 'autumn';
}

/** Converts a custom theme `id` into its prefixed `SeasonTheme` identifier (`custom:<id>`). */
export function toCustomThemeSeasonId(id: string): `custom:${string}` {
	const trimmed = id.trim();
	if (trimmed.startsWith(CUSTOM_THEME_PREFIX)) {
		return trimmed as `custom:${string}`;
	}
	return `${CUSTOM_THEME_PREFIX}${trimmed}`;
}

/** Type guard checking whether a season identifier targets a user-defined custom theme (`custom:<id>`). */
export function isCustomThemeSeasonId(val: string | undefined): val is `custom:${string}` {
	return typeof val === 'string' && val.startsWith(CUSTOM_THEME_PREFIX) && val.length > CUSTOM_THEME_PREFIX.length;
}

/** Finds the matching `CustomThemeConfig` entry in `settings.ambient.customThemes` for a `custom:<id>` season ID. */
export function findCustomTheme(
	settings: CurioSettings,
	seasonId: string | undefined,
): CustomThemeConfig | undefined {
	if (!isCustomThemeSeasonId(seasonId)) return undefined;
	const list = settings.ambient?.customThemes;
	if (!Array.isArray(list) || list.length === 0) return undefined;
	const rawId = seasonId.slice(CUSTOM_THEME_PREFIX.length);
	return list.find((theme) => theme.id === rawId);
}

/**
 * Resolves the effective studio accent hex without ever mutating `settings.accentHex`.
 * When `settings.ambient.autoApplyAccent` is `true` and the active theme defines an accent,
 * returns that theme's accent; otherwise preserves `settings.accentHex`.
 */
export function resolveEffectiveAccentHex(settings: CurioSettings): string {
	if (!settings.ambient?.autoApplyAccent) {
		return settings.accentHex;
	}
	const resolved = resolveSeasonWithoutCycle(settings.ambient.season);
	if (resolved === 'default') {
		return settings.accentHex;
	}
	if (isCustomThemeSeasonId(resolved)) {
		const customHex = normalizeHex(
			findCustomTheme(settings, resolved)?.accentHex ?? getAtmosphereTheme(resolved)?.accentHex,
		);
		return customHex ?? settings.accentHex;
	}
	const builtInHex = normalizeHex(
		getAtmosphereTheme(resolved)?.accentHex ?? BUILT_IN_THEME_ACCENTS[resolved],
	);
	return builtInHex ?? settings.accentHex;
}

/**
 * Validates and normalizes a custom theme media path (Vault-relative file path or `https://` URL).
 * Blocks `javascript:`, `data:`, `file:`, `http:`, control characters, backslashes, and `..` path traversal.
 */
export function sanitizeThemeMediaPath(raw: unknown): string {
	if (typeof raw !== 'string') return '';
	const trimmed = raw.trim();
	if (!trimmed || trimmed.length > 2048) return '';

	for (let i = 0; i < trimmed.length; i++) {
		const code = trimmed.charCodeAt(i);
		if (code <= 0x1f || code === 0x7f) return '';
	}

	if (/^https:\/\//i.test(trimmed)) {
		try {
			const parsed = new URL(trimmed);
			return parsed.protocol === 'https:' ? trimmed : '';
		} catch {
			return '';
		}
	}

	// Reject any URI scheme (javascript:, data:, file:, http:, vbscript:, etc.) or Windows drive paths
	if (trimmed.includes(':') || trimmed.includes('\\')) return '';

	const stripped = trimmed.replace(/^\/+/, '');
	if (!stripped || stripped.endsWith('/')) return '';

	const segments = stripped.split('/');
	const cleanSegments: string[] = [];
	for (const seg of segments) {
		const part = seg.trim();
		if (!part || part === '.' || part === '..') return '';
		cleanSegments.push(part);
	}
	return cleanSegments.length > 0 ? cleanSegments.join('/') : '';
}

function sanitizeCustomThemeId(raw: unknown): string {
	if (typeof raw !== 'string') return '';
	const trimmed = raw.trim();
	if (!trimmed || trimmed.length > 64) return '';
	if (FORBIDDEN_KEYS.has(trimmed)) return '';
	if (trimmed.includes(':') || trimmed.includes('/') || trimmed.includes('\\') || trimmed.includes('..')) {
		return '';
	}
	for (let i = 0; i < trimmed.length; i++) {
		const code = trimmed.charCodeAt(i);
		if (code <= 0x1f || code === 0x7f) return '';
	}
	return trimmed;
}

function generateCustomThemeId(name: string): string {
	const slug = name
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 24);
	const suffix = `${Date.now().toString(36).slice(-4)}${Math.random().toString(36).slice(2, 6)}`;
	return slug ? `${slug}-${suffix}` : `theme-${suffix}`;
}

/**
 * Validates and sanitizes a raw `CustomThemeConfig` object.
 * When `generateMissingId` is true (for single-theme JSON imports), generates a fresh ID if absent.
 */
export function sanitizeCustomThemeConfig(
	raw: unknown,
	options?: { generateMissingId?: boolean },
): CustomThemeConfig | null {
	if (!isPlainObject(raw)) return null;

	const rawName = typeof raw.name === 'string' ? raw.name.trim().slice(0, 60) : '';
	if (!rawName) return null;

	let id = sanitizeCustomThemeId(raw.id);
	if (!id) {
		if (!options?.generateMissingId) return null;
		id = generateCustomThemeId(rawName);
	}

	const subtitle =
		typeof raw.subtitle === 'string' && raw.subtitle.trim()
			? raw.subtitle.trim().slice(0, 100)
			: undefined;

	const backdropPath = sanitizeThemeMediaPath(raw.backdropPath);
	const topBarMode: CustomThemeConfig['topBarMode'] =
		raw.topBarMode === 'fullscreen' || raw.topBarMode === 'separate'
			? raw.topBarMode
			: 'crop';
	const topBarPath = sanitizeThemeMediaPath(raw.topBarPath) || undefined;
	const topBarFocusY =
		typeof raw.topBarFocusY === 'number' && Number.isFinite(raw.topBarFocusY)
			? Math.round(Math.min(100, Math.max(0, raw.topBarFocusY)))
			: undefined;

	const rawPreset = typeof raw.particlePreset === 'string' ? raw.particlePreset : 'none';
	const particlePreset: CustomThemeParticlePreset = VALID_PARTICLE_PRESETS.has(
		rawPreset as CustomThemeParticlePreset,
	)
		? (rawPreset as CustomThemeParticlePreset)
		: 'none';

	const particleDensity =
		typeof raw.particleDensity === 'number' && Number.isFinite(raw.particleDensity)
			? Math.round(Math.min(1.8, Math.max(0.4, raw.particleDensity)) * 100) / 100
			: undefined;

	const accentHex = normalizeHex(raw.accentHex);
	const surfaceTintHex = normalizeHex(raw.surfaceTintHex);

	let extractedSwatches: string[] | undefined;
	if (Array.isArray(raw.extractedSwatches)) {
		const seen = new Set<string>();
		const list: string[] = [];
		for (const item of raw.extractedSwatches) {
			const clean = normalizeHex(item);
			if (!clean || seen.has(clean)) continue;
			seen.add(clean);
			list.push(clean);
			if (list.length >= 6) break;
		}
		if (list.length > 0) extractedSwatches = list;
	}

	return {
		id,
		name: rawName,
		...(subtitle ? { subtitle } : {}),
		backdropPath,
		topBarMode,
		...(topBarPath ? { topBarPath } : {}),
		...(topBarFocusY !== undefined ? { topBarFocusY } : {}),
		particlePreset,
		...(particleDensity !== undefined ? { particleDensity } : {}),
		...(accentHex ? { accentHex } : {}),
		...(surfaceTintHex ? { surfaceTintHex } : {}),
		...(extractedSwatches ? { extractedSwatches } : {}),
	};
}

function getThemeMediaMime(extOrPath: string): string {
	const normalized = extOrPath.trim().toLowerCase().split(/[?#]/, 1)[0];
	const dotIdx = normalized.lastIndexOf('.');
	const ext = dotIdx >= 0 ? normalized.slice(dotIdx + 1) : normalized;
	return THEME_MEDIA_MIME_BY_EXT[ext] ?? '';
}

/** Returns `true` when a media path or resolved resource URL points to an `.mp4` or `.webm` video. */
export function isVideoMediaPath(pathOrUrl: string | undefined): boolean {
	if (typeof pathOrUrl !== 'string') return false;
	const clean = pathOrUrl.trim().split(/[?#]/, 1)[0];
	return VIDEO_MEDIA_EXT_RE.test(clean);
}

/**
 * Resolves a sanitized Vault-relative media path (or linkpath) to its backing `TFile`.
 * Returns `null` for `https://` URLs, unsafe paths, missing files, or folders.
 */
export function resolveThemeVaultFile(app: App, pathOrUrl: string | undefined): TFile | null {
	const clean = sanitizeThemeMediaPath(pathOrUrl);
	if (!clean || /^https:\/\//i.test(clean)) return null;

	const direct = app.vault.getAbstractFileByPath(clean);
	if (direct instanceof TFile) {
		return direct;
	}
	const linked = app.metadataCache.getFirstLinkpathDest(clean, '');
	if (linked instanceof TFile) {
		return linked;
	}
	return null;
}

/**
 * Safely resolves a Vault file path or `https://` URL to a renderable `<img>` resource URL.
 * Rejects `javascript:`, `data:`, path traversal, and `TFolder` targets.
 */
export function resolveThemeMediaUrl(app: App, pathOrUrl: string | undefined): string | null {
	const clean = sanitizeThemeMediaPath(pathOrUrl);
	if (!clean) return null;
	if (/^https:\/\//i.test(clean)) return clean;

	const file = resolveThemeVaultFile(app, clean);
	return file ? app.vault.getResourcePath(file) : null;
}

/**
 * Synchronizes user-defined `CustomThemeConfig[]` into the central theme registry,
 * removing stale `custom:*` entries and registering all current themes with resolved URLs.
 */
export function syncCustomThemesToRegistry(
	app: App,
	customThemes: CustomThemeConfig[] | undefined,
): void {
	clearAtmosphereThemesByGroup('custom');
	if (!Array.isArray(customThemes) || customThemes.length === 0) return;

	for (const ct of customThemes) {
		const cleanId = sanitizeCustomThemeId(ct?.id);
		if (!cleanId) continue;

		const seasonId = toCustomThemeSeasonId(cleanId);
		const backdropUrl = resolveThemeMediaUrl(app, ct.backdropPath) ?? undefined;
		const separateTopBarUrl =
			ct.topBarMode === 'separate'
				? (resolveThemeMediaUrl(app, ct.topBarPath) ?? undefined)
				: undefined;
		const topBarImage =
			ct.topBarMode === 'fullscreen'
				? undefined
				: (separateTopBarUrl ?? backdropUrl);
		const thumbnailImage = backdropUrl ?? separateTopBarUrl;
		const topBarFocusY =
			typeof ct.topBarFocusY === 'number' && Number.isFinite(ct.topBarFocusY)
				? Math.round(Math.min(100, Math.max(0, ct.topBarFocusY)))
				: 50;
		const density =
			typeof ct.particleDensity === 'number' && Number.isFinite(ct.particleDensity)
				? Math.min(1.8, Math.max(0.4, ct.particleDensity))
				: 1;
		const preset: CustomThemeParticlePreset = VALID_PARTICLE_PRESETS.has(ct.particlePreset)
			? ct.particlePreset
			: 'none';

		registerAtmosphereTheme({
			id: seasonId,
			group: 'custom',
			label: ct.name?.trim() || cleanId,
			subtitle: ct.subtitle?.trim() || undefined,
			showTopBarSkyInEditorial: true,
			accentHex: normalizeHex(ct.accentHex),
			surfaceTintHex: normalizeHex(ct.surfaceTintHex),
			particles: {
				preset,
				density,
			},
			artwork: {
				fullCanvasImage: backdropUrl,
				topBarImage,
				mobileTopBarImage: topBarImage,
				thumbnailImage,
				topBarFocusY,
			},
		});
	}
}

interface ColorBucket {
	rSum: number;
	gSum: number;
	bSum: number;
	count: number;
}

interface AnalyzedColor {
	r: number;
	g: number;
	b: number;
	hex: string;
	h: number;
	s: number;
	l: number;
	count: number;
}

function rgbToHex(r: number, g: number, b: number): string {
	const toByte = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
	return `#${toByte(r)}${toByte(g)}${toByte(b)}`.toUpperCase();
}

function colorDistance(a: AnalyzedColor, b: AnalyzedColor): number {
	const dr = a.r - b.r;
	const dg = a.g - b.g;
	const db = a.b - b.b;
	return Math.sqrt(dr * dr + dg * dg + db * db);
}

function isSecurityError(err: unknown): boolean {
	if (err instanceof DOMException && err.name === 'SecurityError') return true;
	if (err instanceof Error) {
		const msg = `${err.name} ${err.message}`.toLowerCase();
		return msg.includes('security') || msg.includes('tainted') || msg.includes('cross-origin');
	}
	return false;
}

function analyzeCanvasPalette(canvas: HTMLCanvasElement): PaletteExtractionResult {
	const ctx = canvas.getContext('2d', { willReadFrequently: true });
	if (!ctx) {
		return { ok: false, reason: 'load' };
	}

	let pixels: Uint8ClampedArray;
	try {
		pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
	} catch (err) {
		return { ok: false, reason: isSecurityError(err) ? 'cors' : 'load' };
	}

	const buckets = new Map<number, ColorBucket>();
	let totalR = 0;
	let totalG = 0;
	let totalB = 0;
	let totalCount = 0;

	for (let i = 0; i < pixels.length; i += 4) {
		const a = pixels[i + 3];
		if (a < 128) continue;
		const r = pixels[i];
		const g = pixels[i + 1];
		const b = pixels[i + 2];
		totalR += r;
		totalG += g;
		totalB += b;
		totalCount += 1;

		// 5-bit per channel quantization (32x32x32 bins) for crisp color separation
		const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
		const existing = buckets.get(key);
		if (existing) {
			existing.rSum += r;
			existing.gSum += g;
			existing.bSum += b;
			existing.count += 1;
		} else {
			buckets.set(key, { rSum: r, gSum: g, bSum: b, count: 1 });
		}
	}

	if (totalCount === 0 || buckets.size === 0) {
		return { ok: false, reason: 'load' };
	}

	const analyzed: AnalyzedColor[] = [];
	for (const bucket of buckets.values()) {
		const r = bucket.rSum / bucket.count;
		const g = bucket.gSum / bucket.count;
		const b = bucket.bSum / bucket.count;
		const hex = rgbToHex(r, g, b);
		const hsl = hexToHsl(hex) ?? { h: 0, s: 0, l: 50 };
		analyzed.push({ r, g, b, hex, h: hsl.h, s: hsl.s, l: hsl.l, count: bucket.count });
	}

	// Rank candidates favoring rich chromatic representation + area coverage
	const swatchRanked = [...analyzed].sort((a, b) => {
		const scoreA = Math.sqrt(a.count) * (0.45 + (a.s / 100) * 1.35) * (1 - Math.abs(a.l - 50) / 80);
		const scoreB = Math.sqrt(b.count) * (0.45 + (b.s / 100) * 1.35) * (1 - Math.abs(b.l - 50) / 80);
		return scoreB - scoreA;
	});

	const picked: AnalyzedColor[] = [];
	for (const minDist of [52, 32, 16]) {
		for (const cand of swatchRanked) {
			if (picked.length >= 6) break;
			if (picked.every((p) => colorDistance(p, cand) >= minDist)) {
				picked.push(cand);
			}
		}
		if (picked.length >= 6) break;
	}

	// Select most vibrant legible accent
	const accentCandidates = [...analyzed].sort((a, b) => {
		const legA = a.l >= 22 && a.l <= 80 ? 1 : 0.3;
		const legB = b.l >= 22 && b.l <= 80 ? 1 : 0.3;
		const midA = 1 - Math.abs(a.l - 54) / 60;
		const midB = 1 - Math.abs(b.l - 54) / 60;
		const scoreA = (a.s + 8) * Math.max(0.2, midA) * legA * Math.log2(a.count + 2);
		const scoreB = (b.s + 8) * Math.max(0.2, midB) * legB * Math.log2(b.count + 2);
		return scoreB - scoreA;
	});

	const bestAccent = accentCandidates[0] ?? picked[0];
	const accentS = Math.max(38, Math.min(84, bestAccent.s));
	const accentL = Math.max(46, Math.min(68, bestAccent.l));
	const accentHex = bestAccent.s >= 28 && bestAccent.l >= 34 && bestAccent.l <= 72
		? bestAccent.hex
		: hslToHex(bestAccent.h, accentS, accentL).toUpperCase();

	// Derive a calm dark atmospheric surface/scrim tint from dominant image mood
	const avgHex = rgbToHex(totalR / totalCount, totalG / totalCount, totalB / totalCount);
	const avgHsl = hexToHsl(avgHex) ?? { h: bestAccent.h, s: 24, l: 16 };
	const tintHue = avgHsl.s >= 12 ? avgHsl.h : bestAccent.h;
	const tintSat = Math.max(16, Math.min(42, Math.round((avgHsl.s + bestAccent.s * 0.35) * 0.65)));
	const tintLit = 15;
	const surfaceTintHex = hslToHex(tintHue, tintSat, tintLit).toUpperCase();

	const swatches = picked.map((p) => p.hex);
	if (!swatches.includes(accentHex)) {
		swatches.unshift(accentHex);
	}

	return {
		ok: true,
		accentHex,
		surfaceTintHex,
		swatches: swatches.slice(0, 6),
	};
}

/**
 * Extracts a curated 6-swatch palette, vibrant legible `accentHex`, and calm atmospheric
 * `surfaceTintHex` from an image URL using an offscreen 64×64 `<canvas>` (Obsidian DOM helpers only).
 * Returns `{ ok: false, reason: 'cors' }` cleanly if a cross-origin image taints the canvas.
 */
export function extractImagePalette(srcUrl: string): Promise<PaletteExtractionResult> {
	const trimmed = typeof srcUrl === 'string' ? srcUrl.trim() : '';
	if (!trimmed) {
		return Promise.resolve({ ok: false, reason: 'load' });
	}

	return new Promise<PaletteExtractionResult>((resolve) => {
		const img = createEl('img');
		if (/^https:\/\//i.test(trimmed)) {
			img.crossOrigin = 'anonymous';
		}

		let settled = false;
		const finish = (result: PaletteExtractionResult) => {
			if (settled) return;
			settled = true;
			window.clearTimeout(timeoutId);
			img.onload = null;
			img.onerror = null;
			resolve(result);
		};

		const timeoutId = window.setTimeout(() => finish({ ok: false, reason: 'load' }), 12000);

		img.onerror = () => finish({ ok: false, reason: 'load' });
		img.onload = () => {
			try {
				const canvas = createEl('canvas');
				canvas.width = 64;
				canvas.height = 64;
				const ctx = canvas.getContext('2d', { willReadFrequently: true });
				if (!ctx) {
					finish({ ok: false, reason: 'load' });
					return;
				}
				ctx.drawImage(img, 0, 0, 64, 64);
				finish(analyzeCanvasPalette(canvas));
			} catch (err) {
				finish({ ok: false, reason: isSecurityError(err) ? 'cors' : 'load' });
			}
		};

		img.src = trimmed;
	});
}

/**
 * Extracts a curated 6-swatch palette from a local Blob or `https://` video URL (`.mp4` / `.webm`)
 * by sampling a decoded frame from an offscreen muted `<video>` onto a 64×64 `<canvas>`.
 */
export function extractVideoPalette(srcUrl: string): Promise<PaletteExtractionResult> {
	const trimmed = typeof srcUrl === 'string' ? srcUrl.trim() : '';
	if (!trimmed) {
		return Promise.resolve({ ok: false, reason: 'load' });
	}

	return new Promise<PaletteExtractionResult>((resolve) => {
		const video = createEl('video', {
			attr: {
				muted: '',
				playsinline: '',
				preload: 'auto',
			},
		});
		video.muted = true;
		video.playsInline = true;
		video.preload = 'auto';
		if (/^https:\/\//i.test(trimmed)) {
			video.crossOrigin = 'anonymous';
		}

		let settled = false;
		let seekFallbackTimer: number | null = null;
		const finish = (result: PaletteExtractionResult) => {
			if (settled) return;
			settled = true;
			window.clearTimeout(timeoutId);
			if (seekFallbackTimer !== null) {
				window.clearTimeout(seekFallbackTimer);
				seekFallbackTimer = null;
			}
			video.onloadeddata = null;
			video.onseeked = null;
			video.onerror = null;
			try {
				video.pause();
				video.removeAttribute('src');
				video.load();
			} catch {
				// Ignore cleanup errors on detached offscreen video
			}
			resolve(result);
		};

		const sampleFrame = () => {
			try {
				if (video.videoWidth <= 0 || video.videoHeight <= 0) {
					finish({ ok: false, reason: 'load' });
					return;
				}
				const canvas = createEl('canvas');
				canvas.width = 64;
				canvas.height = 64;
				const ctx = canvas.getContext('2d', { willReadFrequently: true });
				if (!ctx) {
					finish({ ok: false, reason: 'load' });
					return;
				}
				ctx.drawImage(video, 0, 0, 64, 64);
				finish(analyzeCanvasPalette(canvas));
			} catch (err) {
				finish({ ok: false, reason: isSecurityError(err) ? 'cors' : 'load' });
			}
		};

		const timeoutId = window.setTimeout(() => finish({ ok: false, reason: 'load' }), 12000);

		video.onerror = () => finish({ ok: false, reason: 'load' });
		video.onseeked = () => sampleFrame();
		video.onloadeddata = () => {
			if (Number.isFinite(video.duration) && video.duration > 0.4 && video.currentTime === 0) {
				try {
					seekFallbackTimer = window.setTimeout(() => {
						seekFallbackTimer = null;
						sampleFrame();
					}, 1200);
					video.currentTime = Math.min(0.35, video.duration * 0.1);
					return;
				} catch {
					if (seekFallbackTimer !== null) {
						window.clearTimeout(seekFallbackTimer);
						seekFallbackTimer = null;
					}
				}
			}
			sampleFrame();
		};

		video.src = trimmed;
	});
}

/**
 * Extracts a palette from a Vault-relative media path (image or `.mp4`/`.webm` video) or `https://` URL
 * without network calls. For local Vault files, reads binary bytes directly via `app.vault.readBinary`
 * into a same-origin `blob:` URL so `<canvas>` is never tainted by Obsidian Electron's `app://<hash>` URLs.
 */
export async function extractThemeMediaPalette(
	app: App,
	pathOrUrl: string | undefined,
): Promise<PaletteExtractionResult> {
	const clean = sanitizeThemeMediaPath(pathOrUrl);
	if (!clean) {
		return { ok: false, reason: 'load' };
	}

	const isVideo = isVideoMediaPath(clean);
	const vaultFile = resolveThemeVaultFile(app, clean);
	if (vaultFile) {
		let blobUrl: string | null = null;
		try {
			const buf = await app.vault.readBinary(vaultFile);
			const mime = getThemeMediaMime(vaultFile.extension || vaultFile.path);
			const blob = new Blob([buf], mime ? { type: mime } : undefined);
			blobUrl = URL.createObjectURL(blob);
			return isVideo
				? await extractVideoPalette(blobUrl)
				: await extractImagePalette(blobUrl);
		} catch {
			return { ok: false, reason: 'load' };
		} finally {
			if (blobUrl) {
				URL.revokeObjectURL(blobUrl);
			}
		}
	}

	if (/^https:\/\//i.test(clean)) {
		return isVideo ? extractVideoPalette(clean) : extractImagePalette(clean);
	}

	return { ok: false, reason: 'load' };
}

/** Exports a `CustomThemeConfig` as clean, portable formatted JSON. */
export function exportCustomThemeJson(theme: CustomThemeConfig): string {
	const clean = sanitizeCustomThemeConfig(theme, { generateMissingId: true }) ?? theme;
	return JSON.stringify(
		{
			curioCustomTheme: 1,
			...clean,
		},
		null,
		2,
	);
}

/**
 * Validates and sanitizes an imported custom theme JSON string.
 * Blocks prototype pollution and unsafe URLs/paths, generating a fresh unique ID when needed.
 */
export function parseImportedCustomThemeJson(raw: string): CustomThemeConfig | null {
	if (typeof raw !== 'string' || !raw.trim()) return null;
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw, (key, value: unknown): unknown => {
			if (FORBIDDEN_KEYS.has(key)) return undefined;
			return value;
		});
	} catch {
		return null;
	}
	if (!isPlainObject(parsed)) return null;
	const candidate = isPlainObject(parsed.theme) ? parsed.theme : parsed;
	return sanitizeCustomThemeConfig(candidate, { generateMissingId: true });
}

/**
 * Transitions `settings.visualPreset` between `'studio'` and `'native'` while preserving
 * the user's pre-native Profile Banner & Mascot toggles in `settings.nativePresetSnapshot`.
 *
 * - Entering `'native'` saves the current banner/mascot state and disables both cleanly.
 * - Leaving `'native'` restores any toggle that was enabled prior to entering `'native'`
 *   without clobbering manual re-enables made while in `'native'`, then clears the snapshot.
 * - Returns `true` when the visual preset actually changed.
 */
export function applyVisualPresetTransition(
	settings: CurioSettings,
	nextPreset: VisualPreset,
): boolean {
	const prevPreset: VisualPreset = settings.visualPreset ?? 'studio';
	settings.visualPreset = nextPreset;
	if (prevPreset === nextPreset) return false;

	if (nextPreset === 'native') {
		const curProfile = settings.profile;
		const prevShowBanner = curProfile?.showBanner !== false;
		const hasSticker = Boolean(curProfile?.bannerSticker);
		const prevStickerEnabled = hasSticker ? Boolean(curProfile?.bannerSticker?.enabled) : undefined;
		settings.nativePresetSnapshot = {
			showBanner: prevShowBanner,
			...(prevStickerEnabled !== undefined ? { stickerEnabled: prevStickerEnabled } : {}),
		};
		settings.profile = { ...DEFAULT_PROFILE, ...(curProfile ?? {}), showBanner: false };
		if (settings.profile.bannerSticker) {
			settings.profile.bannerSticker = { ...settings.profile.bannerSticker, enabled: false };
		}
		return true;
	}

	const snap = settings.nativePresetSnapshot;
	if (snap) {
		if (snap.showBanner && settings.profile?.showBanner === false) {
			settings.profile = { ...DEFAULT_PROFILE, ...(settings.profile ?? {}), showBanner: true };
		}
		if (snap.stickerEnabled && settings.profile?.bannerSticker && !settings.profile.bannerSticker.enabled) {
			settings.profile.bannerSticker = { ...settings.profile.bannerSticker, enabled: true };
		}
		delete settings.nativePresetSnapshot;
	}
	return true;
}
