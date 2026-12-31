import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', () => {
	class Notice {
		message: unknown;
		timeout?: number;

		constructor(message: unknown, timeout?: number) {
			this.message = message;
			this.timeout = timeout;
		}

		hide(): void {}
	}

	class TFile {
		path: string;
		basename: string;
		extension: string;

		constructor(path = '') {
			this.path = path;
			const fileName = path.split('/').pop() ?? path;
			const dotIdx = fileName.lastIndexOf('.');
			this.extension = dotIdx >= 0 ? fileName.slice(dotIdx + 1) : '';
			this.basename = dotIdx >= 0 ? fileName.slice(0, dotIdx) : fileName;
		}
	}

	return {
		Notice,
		TFile,
		Platform: { isMobile: false },
		getAllTags: () => [],
		setIcon: () => {},
	};
});

import { TFile, type App } from 'obsidian';
import {
	BUILT_IN_THEME_ACCENTS,
	CUSTOM_THEME_PREFIX,
	MAX_CUSTOM_THEMES,
	applyVisualPresetTransition,
	exportCustomThemeJson,
	findCustomTheme,
	isCustomThemeSeasonId,
	isVideoMediaPath,
	parseImportedCustomThemeJson,
	resolveEffectiveAccentHex,
	resolveThemeMediaUrl,
	sanitizeCustomThemeConfig,
	sanitizeThemeMediaPath,
	syncCustomThemesToRegistry,
	toCustomThemeSeasonId,
} from '../src/core/themes/customThemes';
import {
	clearAtmosphereThemesByGroup,
	getAtmosphereTheme,
} from '../src/core/themes/registry';
import { sanitizeImportedSettings } from '../src/settings/backupUtils';
import { DEFAULT_SETTINGS, type CurioSettings, type CustomThemeConfig } from '../src/types';

function makeSettings(overrides: Partial<CurioSettings> = {}): CurioSettings {
	return {
		...DEFAULT_SETTINGS,
		accentHex: '#C4452B',
		ambient: {
			season: 'default',
			animated: true,
			autoApplyAccent: false,
			...(overrides.ambient ?? {}),
		},
		...overrides,
	};
}

function makeMockApp(files: Record<string, string> = {}): App {
	const MockTFile = TFile as unknown as new (path: string) => TFile;
	const byPath = new Map<string, TFile>();
	for (const p of Object.keys(files)) {
		byPath.set(p, new MockTFile(p));
	}
	return {
		vault: {
			getAbstractFileByPath: (p: string) => byPath.get(p) ?? null,
			getResourcePath: (file: TFile) => files[file.path] ?? `app://local/${file.path}`,
		},
		metadataCache: {
			getFirstLinkpathDest: (linkpath: string) => byPath.get(linkpath) ?? null,
		},
	} as unknown as App;
}

afterEach(() => {
	vi.useRealTimers();
	clearAtmosphereThemesByGroup('custom');
});

describe('Custom Themes: sanitizeThemeMediaPath', () => {
	it('accepts clean Vault-relative paths and valid https:// URLs', () => {
		expect(sanitizeThemeMediaPath('Attachments/curio/bg.webp')).toBe('Attachments/curio/bg.webp');
		expect(sanitizeThemeMediaPath('///media/themes/night sky.png')).toBe('media/themes/night sky.png');
		expect(sanitizeThemeMediaPath('  Assets/loop.mp4  ')).toBe('Assets/loop.mp4');
		expect(sanitizeThemeMediaPath('https://cdn.example.com/themes/sakura.webp?v=2#hero')).toBe(
			'https://cdn.example.com/themes/sakura.webp?v=2#hero',
		);
		expect(sanitizeThemeMediaPath('HTTPS://EXAMPLE.COM/art.png')).toBe('HTTPS://EXAMPLE.COM/art.png');
	});

	it('rejects javascript:, data:, file:, http:, path traversal, backslashes, and control characters', () => {
		expect(sanitizeThemeMediaPath('javascript:alert(1)')).toBe('');
		expect(sanitizeThemeMediaPath('JAVASCRIPT:void(0)')).toBe('');
		expect(sanitizeThemeMediaPath('data:text/html,<script>alert(1)</script>')).toBe('');
		expect(sanitizeThemeMediaPath('data:image/png;base64,AAAA')).toBe('');
		expect(sanitizeThemeMediaPath('file:///etc/passwd')).toBe('');
		expect(sanitizeThemeMediaPath('http://example.com/bg.jpg')).toBe('');
		expect(sanitizeThemeMediaPath('vbscript:msgbox(1)')).toBe('');

		// Path traversal & relative dot segments
		expect(sanitizeThemeMediaPath('../secret.png')).toBe('');
		expect(sanitizeThemeMediaPath('Attachments/../secret.png')).toBe('');
		expect(sanitizeThemeMediaPath('./bg.png')).toBe('');
		expect(sanitizeThemeMediaPath('Attachments/./bg.png')).toBe('');
		expect(sanitizeThemeMediaPath('Attachments//bg.png')).toBe('');

		// Backslashes, Windows drive letters, trailing slash
		expect(sanitizeThemeMediaPath('C:\\Users\\bg.png')).toBe('');
		expect(sanitizeThemeMediaPath('Attachments\\bg.png')).toBe('');
		expect(sanitizeThemeMediaPath('Attachments/folder/')).toBe('');

		// Control characters, empty, non-string, malformed https, overlong paths
		expect(sanitizeThemeMediaPath('Attachments/bg\x00.png')).toBe('');
		expect(sanitizeThemeMediaPath('Attachments/bg\n.png')).toBe('');
		expect(sanitizeThemeMediaPath('Attachments/bg\x1f.png')).toBe('');
		expect(sanitizeThemeMediaPath('Attachments/bg\x7f.png')).toBe('');
		expect(sanitizeThemeMediaPath('https://not a valid url')).toBe('');
		expect(sanitizeThemeMediaPath(`Attachments/${'a'.repeat(2050)}.png`)).toBe('');
		expect(sanitizeThemeMediaPath('')).toBe('');
		expect(sanitizeThemeMediaPath('   ')).toBe('');
		expect(sanitizeThemeMediaPath(null)).toBe('');
		expect(sanitizeThemeMediaPath(123)).toBe('');
	});
});

describe('Custom Themes: isVideoMediaPath', () => {
	it('identifies .mp4 and .webm paths case-insensitively with query/hash stripping', () => {
		expect(isVideoMediaPath('Attachments/ambient.mp4')).toBe(true);
		expect(isVideoMediaPath('Attachments/ambient.WEBM')).toBe(true);
		expect(isVideoMediaPath('https://cdn.example.com/loop.mp4?token=abc&v=2')).toBe(true);
		expect(isVideoMediaPath('https://cdn.example.com/loop.webm#t=0,10')).toBe(true);
		expect(isVideoMediaPath('  media/clip.MP4?quality=hd#start  ')).toBe(true);
	});

	it('returns false for images, double extensions, and empty/undefined values', () => {
		expect(isVideoMediaPath('Attachments/bg.webp')).toBe(false);
		expect(isVideoMediaPath('Attachments/bg.png')).toBe(false);
		expect(isVideoMediaPath('Attachments/bg.gif')).toBe(false);
		expect(isVideoMediaPath('Attachments/bg.svg')).toBe(false);
		expect(isVideoMediaPath('Attachments/fake.mp4.png')).toBe(false);
		expect(isVideoMediaPath('')).toBe(false);
		expect(isVideoMediaPath(undefined)).toBe(false);
	});
});

describe('Custom Themes: sanitizeCustomThemeConfig', () => {
	it('sanitizes a complete valid config and normalizes hex colors, clamping, and swatches', () => {
		const clean = sanitizeCustomThemeConfig({
			id: 'cyber-rain',
			name: '  Cyber Rain  ',
			subtitle: '  Neon midnight drizzle  ',
			backdropPath: 'Attachments/cyber.webp',
			topBarMode: 'separate',
			topBarPath: 'https://cdn.example.com/topbar.png',
			topBarFocusY: 37.6,
			particlePreset: 'rain',
			particleDensity: 1.256,
			accentHex: '#38bdf8',
			surfaceTintHex: '#0f172a',
			extractedSwatches: [
				'#38bdf8',
				'#38BDF8', // duplicate (different case)
				'not-a-hex',
				'#f472b6',
				'#abc',
				'#112233',
				'#445566',
				'#778899',
				'#aabbcc', // 7th valid unique swatch -> dropped by max 6 cap
			],
		});

		expect(clean).toEqual({
			id: 'cyber-rain',
			name: 'Cyber Rain',
			subtitle: 'Neon midnight drizzle',
			backdropPath: 'Attachments/cyber.webp',
			topBarMode: 'separate',
			topBarPath: 'https://cdn.example.com/topbar.png',
			topBarFocusY: 38,
			particlePreset: 'rain',
			particleDensity: 1.26,
			accentHex: '#38BDF8',
			surfaceTintHex: '#0F172A',
			extractedSwatches: ['#38BDF8', '#F472B6', '#ABC', '#112233', '#445566', '#778899'],
		});
	});

	it('clamps topBarFocusY (0..100), particleDensity (0.4..1.8), validates topBarMode and strips invalid hexes', () => {
		const low = sanitizeCustomThemeConfig({
			id: 'low-bounds',
			name: 'Low',
			backdropPath: 'javascript:alert(1)',
			topBarMode: 'fullscreen',
			topBarPath: '../evil.png',
			topBarFocusY: -25,
			particlePreset: 'unknown-preset',
			particleDensity: 0.05,
			accentHex: 'rgb(255,0,0)',
			surfaceTintHex: '#12345',
			extractedSwatches: ['bad', '#12', null, 42],
		});

		expect(low).toEqual({
			id: 'low-bounds',
			name: 'Low',
			backdropPath: '',
			topBarMode: 'fullscreen',
			topBarFocusY: 0,
			particlePreset: 'none',
			particleDensity: 0.4,
		});

		const high = sanitizeCustomThemeConfig({
			id: 'high-bounds',
			name: 'High',
			backdropPath: 'bg.png',
			topBarMode: 'invalid-mode',
			topBarFocusY: 250,
			particlePreset: 'sakura',
			particleDensity: 9.5,
		});

		expect(high?.topBarMode).toBe('crop');
		expect(high?.topBarFocusY).toBe(100);
		expect(high?.particleDensity).toBe(1.8);

		const nonFinite = sanitizeCustomThemeConfig({
			id: 'nan-bounds',
			name: 'NaN Bounds',
			backdropPath: 'bg.png',
			topBarFocusY: Number.NaN,
			particleDensity: Number.POSITIVE_INFINITY,
		});
		expect(nonFinite?.topBarFocusY).toBeUndefined();
		expect(nonFinite?.particleDensity).toBeUndefined();
	});

	it('enforces id validation and respects generateMissingId', () => {
		expect(sanitizeCustomThemeConfig(null)).toBeNull();
		expect(sanitizeCustomThemeConfig([])).toBeNull();
		expect(sanitizeCustomThemeConfig({ id: 'ok', name: '   ' })).toBeNull();

		// Missing or forbidden IDs rejected by default
		expect(sanitizeCustomThemeConfig({ name: 'Missing ID' })).toBeNull();
		expect(sanitizeCustomThemeConfig({ id: '__proto__', name: 'Proto' })).toBeNull();
		expect(sanitizeCustomThemeConfig({ id: 'bad:id', name: 'Colon' })).toBeNull();
		expect(sanitizeCustomThemeConfig({ id: 'bad/id', name: 'Slash' })).toBeNull();
		expect(sanitizeCustomThemeConfig({ id: '..', name: 'Dots' })).toBeNull();

		// generateMissingId synthesizes a clean slugged ID
		const generated = sanitizeCustomThemeConfig(
			{ name: 'Midnight Kyoto!' },
			{ generateMissingId: true },
		);
		expect(generated).not.toBeNull();
		expect(generated!.id).toMatch(/^midnight-kyoto-[a-z0-9]+$/);
		expect(generated!.name).toBe('Midnight Kyoto!');

		const symbolOnly = sanitizeCustomThemeConfig(
			{ id: '__proto__', name: '✦✦✦' },
			{ generateMissingId: true },
		);
		expect(symbolOnly).not.toBeNull();
		expect(symbolOnly!.id).toMatch(/^theme-[a-z0-9]+$/);
	});
});

describe('Custom Themes: exportCustomThemeJson & parseImportedCustomThemeJson', () => {
	it('round-trips a custom theme cleanly and supports wrapped { theme } payloads', () => {
		const original: CustomThemeConfig = {
			id: 'lo-fi-study',
			name: 'Lo-Fi Study',
			subtitle: 'Warm desk lamp & rain',
			backdropPath: 'Attachments/lofi.mp4',
			topBarMode: 'crop',
			topBarFocusY: 28,
			particlePreset: 'rain',
			particleDensity: 0.85,
			accentHex: '#F59E0B',
			surfaceTintHex: '#1E1B2E',
			extractedSwatches: ['#F59E0B', '#FB7185', '#38BDF8'],
		};

		const json = exportCustomThemeJson(original);
		const parsedRaw = JSON.parse(json) as Record<string, unknown>;
		expect(parsedRaw.curioCustomTheme).toBe(1);

		const reimported = parseImportedCustomThemeJson(json);
		expect(reimported).toEqual(original);

		// Also accepts `{ theme: { ... } }` envelope without an explicit id
		const wrapped = parseImportedCustomThemeJson(
			JSON.stringify({
				theme: {
					name: 'Wrapped Forest',
					backdropPath: 'https://cdn.example.com/forest.webp',
					topBarMode: 'fullscreen',
					particlePreset: 'leaves',
				},
			}),
		);
		expect(wrapped).not.toBeNull();
		expect(wrapped!.id).toMatch(/^wrapped-forest-[a-z0-9]+$/);
		expect(wrapped!.topBarMode).toBe('fullscreen');
		expect(wrapped!.particlePreset).toBe('leaves');
	});

	it('rejects malformed JSON, non-objects, missing names, and strips prototype pollution & unsafe paths', () => {
		expect(parseImportedCustomThemeJson('')).toBeNull();
		expect(parseImportedCustomThemeJson('   ')).toBeNull();
		expect(parseImportedCustomThemeJson('{not valid json')).toBeNull();
		expect(parseImportedCustomThemeJson('null')).toBeNull();
		expect(parseImportedCustomThemeJson('[]')).toBeNull();
		expect(parseImportedCustomThemeJson('"hello"')).toBeNull();
		expect(parseImportedCustomThemeJson('{"id":"x"}')).toBeNull();

		const hostileJson =
			'{"__proto__":{"pollutedTheme":true},"constructor":{"prototype":{"polluted2":true}},"name":"Safe Name","backdropPath":"javascript:alert(1)","topBarPath":"../secret.png","accentHex":"#00ffaa"}';
		const imported = parseImportedCustomThemeJson(hostileJson);
		expect(({} as Record<string, unknown>).pollutedTheme).toBeUndefined();
		expect(({} as Record<string, unknown>).polluted2).toBeUndefined();
		expect(imported).not.toBeNull();
		expect(imported!.backdropPath).toBe('');
		expect(imported!.topBarPath).toBeUndefined();
		expect(imported!.accentHex).toBe('#00FFAA');
	});
});

describe('Custom Themes: resolveEffectiveAccentHex & registry helpers', () => {
	it('preserves settings.accentHex when autoApplyAccent is false or theme is default', () => {
		const sOff = makeSettings({
			accentHex: '#C4452B',
			ambient: { season: 'sakura', animated: true, autoApplyAccent: false },
		});
		expect(resolveEffectiveAccentHex(sOff)).toBe('#C4452B');
		expect(sOff.accentHex).toBe('#C4452B');

		const sDefault = makeSettings({
			accentHex: '#C4452B',
			ambient: { season: 'default', animated: true, autoApplyAccent: true },
		});
		expect(resolveEffectiveAccentHex(sDefault)).toBe('#C4452B');
	});

	it('applies built-in theme accents (including auto season) without mutating settings.accentHex', () => {
		const sBuiltIn = makeSettings({
			accentHex: '#C4452B',
			ambient: { season: 'starry', animated: true, autoApplyAccent: true },
		});
		expect(resolveEffectiveAccentHex(sBuiltIn)).toBe(BUILT_IN_THEME_ACCENTS.starry);
		expect(sBuiltIn.accentHex).toBe('#C4452B');

		vi.useFakeTimers();
		vi.setSystemTime(new Date(2026, 0, 15)); // January -> winter
		const sAuto = makeSettings({
			accentHex: '#C4452B',
			ambient: { season: 'auto', animated: true, autoApplyAccent: true },
		});
		expect(resolveEffectiveAccentHex(sAuto)).toBe(BUILT_IN_THEME_ACCENTS.winter);
		expect(sAuto.accentHex).toBe('#C4452B');
	});

	it('applies custom theme accents without mutating settings.accentHex and falls back cleanly when missing', () => {
		const customTheme: CustomThemeConfig = {
			id: 'emerald-mist',
			name: 'Emerald Mist',
			backdropPath: 'Attachments/emerald.webp',
			topBarMode: 'crop',
			particlePreset: 'motes',
			accentHex: '#10b981',
		};
		const customNoAccent: CustomThemeConfig = {
			id: 'monochrome',
			name: 'Monochrome',
			backdropPath: 'Attachments/mono.webp',
			topBarMode: 'fullscreen',
			particlePreset: 'none',
		};

		const settings = makeSettings({
			accentHex: '#C4452B',
			ambient: {
				season: toCustomThemeSeasonId('emerald-mist'),
				animated: true,
				autoApplyAccent: true,
				customThemes: [customTheme, customNoAccent],
			},
		});

		expect(isCustomThemeSeasonId(settings.ambient?.season)).toBe(true);
		expect(isCustomThemeSeasonId(CUSTOM_THEME_PREFIX)).toBe(false);
		expect(findCustomTheme(settings, settings.ambient?.season)?.name).toBe('Emerald Mist');

		expect(resolveEffectiveAccentHex(settings)).toBe('#10B981');
		expect(settings.accentHex).toBe('#C4452B');

		// Custom theme without accentHex falls back to user accentHex
		const sNoAccent = makeSettings({
			accentHex: '#C4452B',
			ambient: {
				season: toCustomThemeSeasonId('monochrome'),
				animated: true,
				autoApplyAccent: true,
				customThemes: [customNoAccent],
			},
		});
		expect(resolveEffectiveAccentHex(sNoAccent)).toBe('#C4452B');
	});

	it('syncs custom themes to registry with resolved vault URLs and topBarMode behavior', () => {
		const app = makeMockApp({
			'Attachments/bg.webp': 'app://local/Attachments/bg.webp',
			'Attachments/bar.png': 'app://local/Attachments/bar.png',
		});

		expect(resolveThemeMediaUrl(app, 'Attachments/bg.webp')).toBe('app://local/Attachments/bg.webp');
		expect(resolveThemeMediaUrl(app, 'https://cdn.example.com/art.webp')).toBe('https://cdn.example.com/art.webp');
		expect(resolveThemeMediaUrl(app, '../escape.png')).toBeNull();
		expect(resolveThemeMediaUrl(app, 'Attachments/missing.png')).toBeNull();

		syncCustomThemesToRegistry(app, [
			{
				id: 'full-mode',
				name: 'Full Mode',
				backdropPath: 'Attachments/bg.webp',
				topBarMode: 'fullscreen',
				particlePreset: 'starry',
				accentHex: '#818cf8',
			},
			{
				id: 'sep-mode',
				name: 'Separate Mode',
				backdropPath: 'Attachments/bg.webp',
				topBarMode: 'separate',
				topBarPath: 'Attachments/bar.png',
				topBarFocusY: 20,
				particlePreset: 'none',
			},
		]);

		const fullDef = getAtmosphereTheme('custom:full-mode');
		expect(fullDef?.artwork.fullCanvasImage).toBe('app://local/Attachments/bg.webp');
		expect(fullDef?.artwork.topBarImage).toBeUndefined();
		expect(fullDef?.accentHex).toBe('#818CF8');

		const sepDef = getAtmosphereTheme('custom:sep-mode');
		expect(sepDef?.artwork.fullCanvasImage).toBe('app://local/Attachments/bg.webp');
		expect(sepDef?.artwork.topBarImage).toBe('app://local/Attachments/bar.png');
		expect(sepDef?.artwork.topBarFocusY).toBe(20);
	});
});

describe('Backup Sanitization: customThemes, autoApplyAccent, space.icon, notesDisplayByLayout, tagsFieldOrder', () => {
	it('preserves and sanitizes ambient.customThemes, ambient.autoApplyAccent, and custom season references', () => {
		const raw = JSON.stringify({
			ambient: {
				season: 'custom:neon-dusk',
				animated: true,
				autoApplyAccent: true,
				customThemes: [
					{
						id: 'neon-dusk',
						name: 'Neon Dusk',
						backdropPath: 'Attachments/dusk.mp4',
						topBarMode: 'crop',
						topBarFocusY: 140,
						particlePreset: 'sunset',
						particleDensity: 3.0,
						accentHex: '#fb7185',
						extractedSwatches: ['#fb7185', '#FB7185', 'invalid'],
					},
					{
						// Duplicate ID -> dropped
						id: 'neon-dusk',
						name: 'Duplicate',
						backdropPath: 'Attachments/other.png',
						topBarMode: 'crop',
						particlePreset: 'none',
					},
					{
						// Missing name -> dropped
						id: 'broken',
						name: '',
						backdropPath: 'Attachments/broken.png',
					},
				],
			},
			spaces: [
				{
					id: 'books',
					name: 'Books',
					source: { mode: 'folder', value: 'Books' },
				},
			],
		});

		const clean = sanitizeImportedSettings(raw);
		expect(clean.ambient?.autoApplyAccent).toBe(true);
		expect(clean.ambient?.season).toBe('custom:neon-dusk');
		expect(clean.ambient?.customThemes).toHaveLength(1);
		expect(clean.ambient?.customThemes?.[0]).toMatchObject({
			id: 'neon-dusk',
			name: 'Neon Dusk',
			backdropPath: 'Attachments/dusk.mp4',
			topBarFocusY: 100,
			particleDensity: 1.8,
			accentHex: '#FB7185',
			extractedSwatches: ['#FB7185'],
		});

		// Referencing a custom season whose ID is not present in customThemes falls back to 'default'
		const danglingSeason = sanitizeImportedSettings(
			JSON.stringify({
				ambient: {
					season: 'custom:deleted-theme',
					animated: false,
					autoApplyAccent: 'yes', // non-boolean stripped
					customThemes: [],
				},
				spaces: [{ id: 'books', name: 'Books', source: { mode: 'folder', value: 'Books' } }],
			}),
		);
		expect(danglingSeason.ambient?.season).toBe('default');
		expect(danglingSeason.ambient?.autoApplyAccent).toBeUndefined();
		expect(danglingSeason.ambient?.customThemes).toBeUndefined();

		// Caps customThemes at MAX_CUSTOM_THEMES
		const tooMany = Array.from({ length: MAX_CUSTOM_THEMES + 10 }, (_, idx) => ({
			id: `theme-${idx}`,
			name: `Theme ${idx}`,
			backdropPath: `Attachments/t-${idx}.webp`,
			topBarMode: 'crop',
			particlePreset: 'none',
		}));
		const capped = sanitizeImportedSettings(
			JSON.stringify({
				ambient: { season: 'default', animated: true, customThemes: tooMany },
				spaces: [{ id: 'books', name: 'Books', source: { mode: 'folder', value: 'Books' } }],
			}),
		);
		expect(capped.ambient?.customThemes).toHaveLength(MAX_CUSTOM_THEMES);
	});

	it('sanitizes space.icon, space.features.notesDisplayByLayout clamping, and space.features.tagsFieldOrder', () => {
		const raw = JSON.stringify({
			spaces: [
				{
					id: 'books',
					name: 'Books',
					icon: '  book-open  ',
					source: { mode: 'folder', value: 'Books' },
					features: {
						notesDisplayByLayout: {
							feed: { cardSize: 10, imageFit: 'contain', aspectRatio: 0.2 },
							grid: { cardSize: 999, imageFit: 'invalid', aspectRatio: 5.0 },
							board: { cardSize: 50, imageFit: 'cover', aspectRatio: 1.4 },
						},
						tagsFieldOrder: ['genre', '', '  ', 123, 'mood', 'era'],
					},
				},
				{
					id: 'bad-icon',
					name: 'Bad Icon',
					icon: '<script>evil</script>',
					source: { mode: 'folder', value: 'Notes' },
					features: {
						notesDisplayByLayout: {
							board: { cardSize: 900, imageFit: 'contain', aspectRatio: Number.NaN },
						},
						tagsFieldOrder: 'not-an-array',
					},
				},
				{
					id: 'long-icon',
					name: 'Long Icon',
					icon: 'a'.repeat(49),
					source: { mode: 'folder', value: 'Notes2' },
				},
			],
		});

		const clean = sanitizeImportedSettings(raw);

		// Space 1: valid icon, feed/grid clamped 48..160, board clamped 160..360, tagsFieldOrder filtered
		const books = clean.spaces[0];
		expect(books.icon).toBe('book-open');
		expect(books.features.notesDisplayByLayout).toEqual({
			feed: { cardSize: 48, imageFit: 'contain', aspectRatio: 0.55 },
			grid: { cardSize: 160, imageFit: 'cover', aspectRatio: 2.0 },
			board: { cardSize: 160, imageFit: 'cover', aspectRatio: 1.4 },
		});
		expect(books.features.tagsFieldOrder).toEqual(['genre', 'mood', 'era']);

		// Space 2: invalid icon stripped, board upper clamp 360 + NaN aspectRatio fallback 1.5, invalid tagsFieldOrder undefined
		const badIcon = clean.spaces[1];
		expect(badIcon.icon).toBeUndefined();
		expect(badIcon.features.notesDisplayByLayout).toEqual({
			board: { cardSize: 360, imageFit: 'contain', aspectRatio: 1.5 },
		});
		expect(badIcon.features.tagsFieldOrder).toBeUndefined();

		// Space 3: overlong icon (>48 chars) stripped
		expect(clean.spaces[2].icon).toBeUndefined();
	});
});

describe('Obsidian Native visual preset snapshot & restore', () => {
	const baseSticker = { path: 'mascot.png', x: 85, y: 0, height: 140 };

	it('saves and restores banner & mascot toggles when switching to native and back', () => {
		const s = makeSettings({
			visualPreset: 'studio',
			profile: {
				displayName: 'Test',
				showBanner: true,
				bannerSticker: { ...baseSticker, enabled: true },
			},
		});

		expect(applyVisualPresetTransition(s, 'native')).toBe(true);
		expect(s.visualPreset).toBe('native');
		expect(s.profile?.showBanner).toBe(false);
		expect(s.profile?.bannerSticker?.enabled).toBe(false);
		expect(s.nativePresetSnapshot).toEqual({ showBanner: true, stickerEnabled: true });

		// Re-clicking native is idempotent and does not clobber the snapshot
		expect(applyVisualPresetTransition(s, 'native')).toBe(false);
		expect(s.nativePresetSnapshot).toEqual({ showBanner: true, stickerEnabled: true });

		// Switching back to any studio/custom theme restores both and clears snapshot
		expect(applyVisualPresetTransition(s, 'studio')).toBe(true);
		expect(s.visualPreset).toBe('studio');
		expect(s.profile?.showBanner).toBe(true);
		expect(s.profile?.bannerSticker?.enabled).toBe(true);
		expect(s.nativePresetSnapshot).toBeUndefined();
	});

	it('does not force-enable toggles that were already off before native', () => {
		const s = makeSettings({
			visualPreset: 'studio',
			profile: {
				displayName: 'Test',
				showBanner: false,
				bannerSticker: { ...baseSticker, enabled: false },
			},
		});

		expect(applyVisualPresetTransition(s, 'native')).toBe(true);
		expect(s.nativePresetSnapshot).toEqual({ showBanner: false, stickerEnabled: false });

		expect(applyVisualPresetTransition(s, 'studio')).toBe(true);
		expect(s.profile?.showBanner).toBe(false);
		expect(s.profile?.bannerSticker?.enabled).toBe(false);
		expect(s.nativePresetSnapshot).toBeUndefined();
	});

	it('preserves manual re-enable made while inside native mode', () => {
		const s = makeSettings({
			visualPreset: 'studio',
			profile: {
				displayName: 'Test',
				showBanner: false,
				bannerSticker: { ...baseSticker, enabled: true },
			},
		});

		applyVisualPresetTransition(s, 'native');
		// User manually turns banner ON while still in Obsidian Native
		s.profile = { displayName: 'Test', ...(s.profile ?? {}), showBanner: true };

		applyVisualPresetTransition(s, 'studio');
		expect(s.profile?.showBanner).toBe(true);
		expect(s.profile?.bannerSticker?.enabled).toBe(true);
		expect(s.nativePresetSnapshot).toBeUndefined();
	});
});
