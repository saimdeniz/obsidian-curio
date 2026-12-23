import type {
	CoverBadgeSize,
	CoverLogoPackId,
	CoverMultiValueStyle,
	CoverSlotConfig,
	CoverStudioConfig,
	CoverValueStyle,
	SpaceConfig,
	VaultRecord,
} from '../types';
import type { SpaceIndex } from './SpaceIndex';
import { FormulaEngine } from './FormulaEngine';
import { toFiniteNumber } from './DateUtils';
import { HEX_COLOR_RE, safeStr, stripWikilinkSyntax } from './utils';

export interface BuiltinLogoDef {
	id: string;
	pack: CoverLogoPackId;
	label: string;
	abbr: string;
	color: string;
	aliases: string[];
}

/**
 * Opt-in built-in logo badge packs (zero domain hardcoding: only active when the user
 * enables a pack or maps a value in Settings -> Spaces -> Cover & Shelf).
 * Rendered via crisp SVG/monogram vector badges (zero external network fetches, zero innerHTML).
 */
export const BUILTIN_LOGO_PACKS: BuiltinLogoDef[] = [
	// Gaming Pack
	{ id: 'steam', pack: 'gaming', label: 'Steam', abbr: 'STM', color: '#1b2838', aliases: ['steam'] },
	{ id: 'epic', pack: 'gaming', label: 'Epic Games', abbr: 'EPIC', color: '#2a2a2e', aliases: ['epic', 'epic games', 'epicgames', 'egs'] },
	{ id: 'gog', pack: 'gaming', label: 'GOG', abbr: 'GOG', color: '#6b3fa0', aliases: ['gog', 'gog.com', 'gog galaxy'] },
	{ id: 'ps5', pack: 'gaming', label: 'PlayStation 5', abbr: 'PS5', color: '#00439c', aliases: ['ps5', 'playstation 5', 'playstation', 'psn', 'ps4', 'playstation 4', 'ps3', 'ps2', 'ps1', 'vita', 'psp'] },
	{ id: 'xbox', pack: 'gaming', label: 'Xbox', abbr: 'XBX', color: '#107c10', aliases: ['xbox', 'xbox series x', 'xbox series s', 'xbox series x|s', 'xbox one', 'xbox 360', 'game pass', 'xbox game pass', 'pc game pass'] },
	{ id: 'switch', pack: 'gaming', label: 'Nintendo Switch', abbr: 'NSW', color: '#e60012', aliases: ['switch', 'nintendo switch', 'nintendo', 'nintendo switch 2', '3ds', 'wii u', 'wii', 'nds', 'gba'] },
	{ id: 'pc', pack: 'gaming', label: 'PC', abbr: 'PC', color: '#3b4d61', aliases: ['pc', 'pc (microsoft windows)', 'windows', 'microsoft windows', 'linux', 'mac', 'macos'] },
	{ id: 'ubisoft', pack: 'gaming', label: 'Ubisoft', abbr: 'UBI', color: '#0070ff', aliases: ['ubisoft', 'ubisoft connect', 'ubisoft+', 'uplay'] },
	{ id: 'ea', pack: 'gaming', label: 'EA', abbr: 'EA', color: '#ff4747', aliases: ['ea', 'ea app', 'ea play', 'origin', 'electronic arts'] },
	{ id: 'itch', pack: 'gaming', label: 'itch.io', abbr: 'ITCH', color: '#fa5c5c', aliases: ['itch', 'itch.io'] },
	{ id: 'battlenet', pack: 'gaming', label: 'Battle.net', abbr: 'BNET', color: '#009ae4', aliases: ['battle.net', 'battlenet', 'blizzard'] },
	{ id: 'humble', pack: 'gaming', label: 'Humble', abbr: 'HMB', color: '#cc2929', aliases: ['humble', 'humble bundle', 'humble choice'] },
	{ id: 'primegaming', pack: 'gaming', label: 'Prime Gaming', abbr: 'PRM', color: '#5c16c5', aliases: ['prime gaming', 'amazon games', 'amazon'] },

	// Streaming & Media Pack
	{ id: 'netflix', pack: 'streaming', label: 'Netflix', abbr: 'N', color: '#e50914', aliases: ['netflix'] },
	{ id: 'hbo', pack: 'streaming', label: 'HBO / Max', abbr: 'MAX', color: '#002be7', aliases: ['hbo', 'hbo max', 'max'] },
	{ id: 'disney', pack: 'streaming', label: 'Disney+', abbr: 'D+', color: '#113ccf', aliases: ['disney', 'disney+', 'disney plus'] },
	{ id: 'prime', pack: 'streaming', label: 'Prime Video', abbr: 'PRV', color: '#00a8e1', aliases: ['prime video', 'amazon prime', 'amazon prime video'] },
	{ id: 'appletv', pack: 'streaming', label: 'Apple TV+', abbr: 'TV+', color: '#1d1d1f', aliases: ['apple tv', 'apple tv+', 'appletv'] },
	{ id: 'crunchyroll', pack: 'streaming', label: 'Crunchyroll', abbr: 'CR', color: '#f47521', aliases: ['crunchyroll'] },
	{ id: 'hulu', pack: 'streaming', label: 'Hulu', abbr: 'HULU', color: '#1ce783', aliases: ['hulu'] },
	{ id: 'paramount', pack: 'streaming', label: 'Paramount+', abbr: 'P+', color: '#0064ff', aliases: ['paramount', 'paramount+'] },
	{ id: 'youtube', pack: 'streaming', label: 'YouTube', abbr: 'YT', color: '#ff0000', aliases: ['youtube', 'yt'] },
	{ id: 'audible', pack: 'streaming', label: 'Audible', abbr: 'AUD', color: '#f7991c', aliases: ['audible'] },
	{ id: 'kindle', pack: 'streaming', label: 'Kindle', abbr: 'KND', color: '#1e73be', aliases: ['kindle', 'kindle unlimited'] },
	{ id: 'spotify', pack: 'streaming', label: 'Spotify', abbr: 'SPT', color: '#1db954', aliases: ['spotify'] },
	{ id: 'mubi', pack: 'streaming', label: 'MUBI', abbr: 'MUBI', color: '#1e22aa', aliases: ['mubi'] },
];

const BUILTIN_BY_ID = new Map<string, BuiltinLogoDef>(BUILTIN_LOGO_PACKS.map(d => [d.id, d]));

export type ResolvedCoverLogo =
	| { kind: 'image'; src: string; label: string }
	| { kind: 'icon'; icon: string; label: string }
	| { kind: 'badge'; def: BuiltinLogoDef; label: string };

export function normalizeCoverBadgeSize(size?: string): CoverBadgeSize {
	if (size === 'xs' || size === 'sm' || size === 'md' || size === 'lg') return size;
	return 'auto';
}

export function normalizeCoverMultiValueStyle(style?: string): CoverMultiValueStyle {
	if (style === 'grid' || style === 'counter') return style;
	return 'capsule';
}

export function normalizeCoverMultiValueMax(max?: number): number {
	if (max === 0) return 0;
	if (typeof max === 'number' && Number.isFinite(max)) {
		const rounded = Math.round(max);
		if (rounded >= 1 && rounded <= 4) return rounded;
	}
	return 3;
}

export function makeValueStyleKey(property: string, value: string): string {
	return `${property.trim().toLowerCase()}::${value.trim().toLowerCase()}`;
}

/** Looks up the property-scoped value style (if configured). */
export function getValueStyle(
	studio: CoverStudioConfig | undefined,
	property: string | undefined,
	rawVal: string,
): CoverValueStyle | undefined {
	if (!studio?.valueStyles || !property) return undefined;
	return studio.valueStyles[makeValueStyleKey(property, rawVal)];
}

/** Resolves a property value into a property-scoped Lucide icon / uploaded image, or legacy custom/pack mapping. */
export function resolveCoverLogo(
	rawVal: string,
	studio: CoverStudioConfig | undefined,
	spaceIndex: SpaceIndex,
	property?: string,
): ResolvedCoverLogo | null {
	if (!studio) return null;
	const clean = rawVal.trim();
	if (!clean) return null;
	const lower = clean.toLowerCase();

	// 1. Property-scoped Value Visual (v2 primary system)
	const scoped = getValueStyle(studio, property, clean);
	if (scoped) {
		if (scoped.image?.trim()) {
			const src = spaceIndex.resolveImageSrc(scoped.image.trim());
			if (src) return { kind: 'image', src, label: clean };
		}
		if (scoped.icon?.trim()) {
			return { kind: 'icon', icon: scoped.icon.trim(), label: clean };
		}
		// If the user explicitly saved a scoped entry with neither image nor icon (Text Only),
		// do NOT resurrect legacy mappings for this property+value.
		if (scoped.image === '' && scoped.icon === '') return null;
	}

	// 2. Legacy explicit global mapping (backwards compatibility)
	const mapped = studio.logoMappings?.[lower];
	if (mapped) {
		if (mapped.startsWith('pack:')) {
			const def = BUILTIN_BY_ID.get(mapped.slice(5));
			if (def) return { kind: 'badge', def, label: clean };
		} else if (mapped.startsWith('lucide:')) {
			const ic = mapped.slice(7).trim();
			if (ic) return { kind: 'icon', icon: ic, label: clean };
		} else {
			const src = spaceIndex.resolveImageSrc(mapped);
			if (src) return { kind: 'image', src, label: clean };
		}
	}

	// 3. Legacy enabled built-in packs (backwards compatibility only)
	const enabledPacks = studio.enabledLogoPacks;
	if (!enabledPacks?.length) return null;
	const packSet = new Set(enabledPacks);

	for (const def of BUILTIN_LOGO_PACKS) {
		if (!packSet.has(def.pack)) continue;
		if (def.aliases.includes(lower)) return { kind: 'badge', def, label: clean };
	}
	for (const def of BUILTIN_LOGO_PACKS) {
		if (!packSet.has(def.pack)) continue;
		if (def.aliases.some(a => a.length >= 3 && lower.includes(a))) {
			return { kind: 'badge', def, label: clean };
		}
	}
	return null;
}

const HEX_RE = HEX_COLOR_RE;

export const FILLABLE_LUCIDE_ICONS = new Set([
	'heart', 'star', 'bookmark', 'flame', 'zap', 'flag', 'pin',
	'bell', 'trophy', 'crown', 'award', 'gem', 'thumbs-up', 'shield', 'circle',
]);

export function resolveActiveBoolBg(iconName: string, validCustom: string | null): string {
	if (validCustom) return validCustom;
	if (iconName === 'heart') return '#e11d48';
	if (iconName === 'star' || iconName === 'bookmark' || iconName === 'crown' || iconName === 'trophy' || iconName === 'award' || iconName === 'flame' || iconName === 'zap') {
		return '#d97706';
	}
	if (iconName === 'check' || iconName === 'check-circle' || iconName === 'check-circle-2') {
		return '#16a34a';
	}
	return '#6366f1';
}

/** Computes readable foreground text (#fff or #141418) for any hex background color. */
export function contrastInkForHex(hex: string): string {
	if (!HEX_RE.test(hex)) return '#ffffff';
	const r = parseInt(hex.slice(1, 3), 16);
	const g = parseInt(hex.slice(3, 5), 16);
	const b = parseInt(hex.slice(5, 7), 16);
	const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
	return lum > 0.64 ? '#141418' : '#ffffff';
}

/** Resolves a brand/value accent color, readable ink & optional uploaded logo / Lucide icon for Shelf spines & boxes. */
export function resolveStripeBrand(
	rawVal: string,
	studio: CoverStudioConfig | undefined,
	spaceIndex: SpaceIndex,
	property?: string,
): { color: string; ink: string; logo: ResolvedCoverLogo | null; short: string } {
	const logo = resolveCoverLogo(rawVal, studio, spaceIndex, property);
	const lower = rawVal.trim().toLowerCase();
	const scoped = getValueStyle(studio, property, rawVal);
	const customColor = scoped?.color ?? studio?.valueColors?.[lower];
	const validCustom = customColor && HEX_RE.test(customColor) ? customColor : null;

	if (logo?.kind === 'badge') {
		const color = validCustom ?? logo.def.color;
		return { color, ink: contrastInkForHex(color), logo, short: logo.def.abbr };
	}
	if (validCustom) {
		return { color: validCustom, ink: contrastInkForHex(validCustom), logo, short: rawVal.slice(0, 4).toUpperCase() };
	}
	const matchedBuiltin = BUILTIN_LOGO_PACKS.find(
		d => d.aliases.includes(lower) || d.aliases.some(a => a.length >= 3 && lower.includes(a)),
	);
	if (matchedBuiltin) {
		const color = matchedBuiltin.color;
		return { color, ink: contrastInkForHex(color), logo, short: matchedBuiltin.abbr };
	}
	// Deterministic muted editorial color fallback from string hash
	const PALETTE = ['#3b5998', '#2c6e49', '#8a3b4f', '#5a4a78', '#8c5a2b', '#2f6670', '#6b4c3b'];
	let h = 0;
	for (let i = 0; i < rawVal.length; i++) h = (h * 31 + rawVal.charCodeAt(i)) | 0;
	const color = PALETTE[Math.abs(h) % PALETTE.length];
	return { color, ink: contrastInkForHex(color), logo, short: rawVal.slice(0, 4).toUpperCase() };
}

export interface ComputedCoverProgress {
	current: number;
	total: number;
	pct: number;
	label: string;
}

/** Computes a zero-hardcoding 0-100% progress bar from two configured numeric properties. */
export function computeCoverProgress(rec: VaultRecord, space: SpaceConfig): ComputedCoverProgress | null {
	const cfg = space.coverStudio?.progress;
	if (!cfg?.enabled || !cfg.currentProperty || !cfg.totalProperty) return null;

	const rawCur = FormulaEngine.getRecordValue(rec, cfg.currentProperty, space.formulas);
	const rawTot = FormulaEngine.getRecordValue(rec, cfg.totalProperty, space.formulas);
	const cur = toFiniteNumber(rawCur);
	const tot = toFiniteNumber(rawTot);
	if (cur === null || tot === null || tot <= 0) return null;

	const pct = Math.max(0, Math.min(100, Math.round((cur / tot) * 100)));
	const curStr = Number.isInteger(cur) ? String(cur) : cur.toFixed(1);
	const totStr = Number.isInteger(tot) ? String(tot) : tot.toFixed(1);
	return { current: cur, total: tot, pct, label: `${curStr} / ${totStr}` };
}

export interface ResolvedCoverSlotValues {
	all: string[];
	visible: string[];
	overflowCount: number;
	isBool: boolean;
}

/**
 * Pure multi-value slot value resolver for Cover Badges:
 * - Filters hidden values (`valueStyles[prop::val].hidden`) before slicing
 * - Deduplicates array values case-insensitively while preserving note order
 * - Computes `visible` and `overflowCount` according to `multiValueStyle` and `multiValueMax`
 */
export function resolveCoverSlotValues(
	raw: unknown,
	slot: CoverSlotConfig,
	studio: CoverStudioConfig | undefined,
	formatScalar: (val: unknown) => string,
): ResolvedCoverSlotValues {
	if (raw === null || raw === undefined) {
		return { all: [], visible: [], overflowCount: 0, isBool: false };
	}

	if (typeof raw === 'boolean') {
		const rawVals = slot.onlyWhenTrue !== false
			? (raw ? ['true'] : [])
			: [raw ? 'true' : 'false'];
		const unhidden = rawVals.filter(v => !getValueStyle(studio, slot.property, v)?.hidden);
		return { all: unhidden, visible: unhidden, overflowCount: 0, isBool: true };
	}

	let all: string[] = [];
	if (Array.isArray(raw)) {
		const seen = new Set<string>();
		for (const item of raw) {
			const clean = stripWikilinkSyntax(safeStr(item)).trim();
			if (!clean) continue;
			const low = clean.toLowerCase();
			if (seen.has(low)) continue;
			if (getValueStyle(studio, slot.property, clean)?.hidden) continue;
			seen.add(low);
			all.push(clean);
		}
	} else {
		const fmt = formatScalar(raw).trim();
		if (fmt && fmt !== '—' && !getValueStyle(studio, slot.property, fmt)?.hidden) {
			all = [fmt];
		}
	}

	if (all.length <= 1) {
		return { all, visible: all, overflowCount: 0, isBool: false };
	}

	const style = normalizeCoverMultiValueStyle(studio?.multiValueStyle);
	if (style === 'counter') {
		return {
			all,
			visible: all.slice(0, 1),
			overflowCount: all.length - 1,
			isBool: false,
		};
	}

	if (style === 'grid') {
		if (all.length <= 4) {
			return { all, visible: all, overflowCount: 0, isBool: false };
		}
		return {
			all,
			visible: all.slice(0, 3),
			overflowCount: all.length - 3,
			isBool: false,
		};
	}

	// 'capsule' mode: respects multiValueMax (0 = show all)
	const max = normalizeCoverMultiValueMax(studio?.multiValueMax);
	if (max === 0 || all.length <= max) {
		return { all, visible: all, overflowCount: 0, isBool: false };
	}
	return {
		all,
		visible: all.slice(0, max),
		overflowCount: all.length - max,
		isBool: false,
	};
}

/** Pure helper: resolves multi-value list slicing for preview overrides (array of strings). */
export function sliceMultiValuesForStudio(
	vals: string[],
	slot: CoverSlotConfig,
	studio: CoverStudioConfig | undefined,
): ResolvedCoverSlotValues {
	return resolveCoverSlotValues(vals, slot, studio, (v) => safeStr(v));
}

export interface CollectedPropertyValue {
	value: string;
	lower: string;
	count: number;
}

/**
 * Collects unique vault values + record counts for a chosen property (zero hardcoding),
 * stripping wikilink syntax and merging any property-scoped `valueStyles` keys.
 */
export function collectCoverPropertyValues(
	records: VaultRecord[],
	propKey: string,
	valueStyles?: Record<string, CoverValueStyle>,
): CollectedPropertyValue[] {
	const counts = new Map<string, { value: string; count: number }>();
	for (const rec of records) {
		const raw = rec.fields[propKey];
		if (raw === null || raw === undefined) continue;
		const items = Array.isArray(raw) ? raw : [raw];
		for (const item of items) {
			let s = '';
			if (typeof item === 'string') s = stripWikilinkSyntax(item);
			else if (typeof item === 'number' || typeof item === 'boolean') s = String(item);
			if (!s) continue;
			const low = s.toLowerCase();
			const hit = counts.get(low);
			if (hit) hit.count++;
			else counts.set(low, { value: s, count: 1 });
		}
	}

	const prefix = `${propKey.trim().toLowerCase()}::`;
	for (const fullKey of Object.keys(valueStyles ?? {})) {
		if (!fullKey.startsWith(prefix)) continue;
		const low = fullKey.slice(prefix.length).trim();
		if (low && !counts.has(low)) {
			counts.set(low, { value: low, count: 0 });
		}
	}

	return Array.from(counts.entries())
		.map(([lower, info]) => ({ value: info.value, lower, count: info.count }))
		.sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
}
