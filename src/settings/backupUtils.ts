import { FormulaEngine } from '../core/FormulaEngine';
import type { SpaceIndex } from '../core/SpaceIndex';
import { sanitizeShelfPropList } from '../core/ShelfLayout';
import {
	CUSTOM_THEME_PREFIX,
	MAX_CUSTOM_THEMES,
	isCustomThemeSeasonId,
	isValidAmbientSeason,
	sanitizeCustomThemeConfig,
} from '../core/themes';
import { setLocale, t } from '../i18n';
import {
	DEFAULT_AMBIENT,
	DEFAULT_BACKGROUND,
	DEFAULT_HEADER_TABS,
	DEFAULT_OVERVIEW_BUILTINS,
	DEFAULT_PROFILE,
	DEFAULT_SETTINGS,
	type AddonUserConfig,
	type AmbientConfig,
	type AtmosphereIntensity,
	type AtmosphereScope,
	type BannerStickerModePlacement,
	type BannerStickerViewMode,
	type CurioSettings,
	type CalendarDimRule,
	type CalendarLayoutMode,
	type CalendarPreset,
	type CoverStudioConfig,
	type CoverValueStyle,
	type CustomThemeConfig,
	type DashboardTabConfig,
	type FilterGroup,
	type IndexMetricConfig,
	type InspectorSectionConfig,
	type InspectorSectionStyle,
	type NotesLayoutMode,
	type NumberFormatConfig,
	type OverviewBuiltinCardConfig,
	type OverviewBuiltinId,
	type PinnedLinkConfig,
	type PosterDisplayConfig,
	type ProfileConfig,
	type SeasonDecorMode,
	type SeasonTheme,
	type SpaceConfig,
	type SpaceFeatures,
	type SpaceFieldRoles,
	type StatsOverviewConfig,
	type StudioViewMode,
	type WidgetConfig,
	type WidgetSpan,
} from '../types';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const HEX_COLOR_RE = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
const SPACE_ICON_RE = /^[a-z0-9-]+$/i;
const VALID_NOTE_COLOR_PRESETS = new Set([
	'coral',
	'amber',
	'sage',
	'sky',
	'lavender',
	'rose',
	'slate',
]);
const VALID_STUDIO_VIEWS = new Set<StudioViewMode>([
	'home',
	'dashboard',
	'profile_stats',
	'records',
	'calendar',
	'diary',
	'notes',
	'tags',
	'collection',
	'ratings',
	'awards',
	'lists',
	'activity',
	'profile',
	'settings',
]);
const VALID_NUMBER_FORMAT_MODES = new Set<NumberFormatConfig['mode']>([
	'raw',
	'duration_min',
	'duration_sec',
	'duration_ms',
	'custom_scale',
]);

function isPlainObject(val: unknown): val is Record<string, unknown> {
	return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

function safeJsonParse(rawJson: string): unknown {
	return JSON.parse(rawJson, (key, value: unknown): unknown => {
		if (FORBIDDEN_KEYS.has(key)) return undefined;
		return value;
	});
}

function sanitizeHexColor(val: unknown, fallback: string): string {
	if (typeof val === 'string') {
		const trimmed = val.trim();
		if (HEX_COLOR_RE.test(trimmed)) return trimmed;
	}
	return fallback;
}

function sanitizeSpaceIcon(val: unknown): string | undefined {
	if (typeof val !== 'string') return undefined;
	const trimmed = val.trim();
	if (!trimmed || trimmed.length > 48 || !SPACE_ICON_RE.test(trimmed)) return undefined;
	return trimmed;
}

function sanitizeStringArray(val: unknown, maxLen?: number): string[] | undefined {
	if (!Array.isArray(val)) return undefined;
	const out = val.filter((x): x is string => typeof x === 'string' && x.trim().length > 0);
	return maxLen !== undefined ? out.slice(0, maxLen) : out;
}

function sanitizeSourceStringArray(val: unknown): string[] | undefined {
	if (!Array.isArray(val)) return undefined;
	const seen = new Set<string>();
	const out: string[] = [];
	for (const item of val) {
		if (typeof item !== 'string') continue;
		const trimmed = item.trim();
		if (!trimmed) continue;
		const key = trimmed.toLowerCase();
		if (seen.has(key)) continue;
		seen.add(key);
		out.push(trimmed);
	}
	return out.length > 0 ? out : undefined;
}

function sanitizePosterStyle(
	val: unknown,
	minCardSize = 100,
	maxCardSize = 240,
	defaultCardSize = 140,
): PosterDisplayConfig | undefined {
	if (!isPlainObject(val)) return undefined;
	const cardSize =
		typeof val.cardSize === 'number' && Number.isFinite(val.cardSize)
			? Math.min(maxCardSize, Math.max(minCardSize, val.cardSize))
			: defaultCardSize;
	const imageFit: PosterDisplayConfig['imageFit'] = val.imageFit === 'contain' ? 'contain' : 'cover';
	const aspectRatio =
		typeof val.aspectRatio === 'number' && Number.isFinite(val.aspectRatio)
			? Math.min(2.0, Math.max(0.55, val.aspectRatio))
			: 1.5;
	return { cardSize, imageFit, aspectRatio };
}

function sanitizeCalendarLayout(val: unknown): CalendarLayoutMode | undefined {
	return val === 'grid' || val === 'agenda' || val === 'list' ? val : undefined;
}

function sanitizeCalendarDimRule(val: unknown): CalendarDimRule | undefined {
	if (!isPlainObject(val)) return undefined;
	if (typeof val.property !== 'string' || !val.property.trim() || typeof val.value !== 'string') {
		return undefined;
	}
	const mode: CalendarDimRule['mode'] =
		val.mode === 'fade' || val.mode === 'hide' ? val.mode : 'show';
	return {
		property: val.property.trim(),
		value: val.value,
		mode,
	};
}

function sanitizeCalendarPresets(val: unknown): CalendarPreset[] | undefined {
	if (!Array.isArray(val)) return undefined;
	const out: CalendarPreset[] = [];
	for (const item of val) {
		if (!isPlainObject(item)) continue;
		const id = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : '';
		const name = typeof item.name === 'string' && item.name.trim() ? item.name.trim() : '';
		const dateField = typeof item.dateField === 'string' && item.dateField.trim() ? item.dateField.trim() : '';
		if (!id || !name || !dateField) continue;
		out.push({
			id,
			name: name.slice(0, 48),
			dateField,
			secondaryDateField: typeof item.secondaryDateField === 'string' && item.secondaryDateField.trim()
				? item.secondaryDateField.trim()
				: undefined,
			layout: sanitizeCalendarLayout(item.layout),
			showCovers: typeof item.showCovers === 'boolean' ? item.showCovers : undefined,
			hideEmptyDays: typeof item.hideEmptyDays === 'boolean' ? item.hideEmptyDays : undefined,
			dimRule: sanitizeCalendarDimRule(item.dimRule),
		});
		if (out.length >= 16) break;
	}
	return out.length ? out : undefined;
}

function sanitizeFilterGroup(val: unknown): FilterGroup | undefined {
	if (!isPlainObject(val) || !Array.isArray(val.rules)) return undefined;
	const rules = val.rules.filter(isPlainObject) as unknown as FilterGroup['rules'];
	const groups = Array.isArray(val.groups)
		? val.groups.map(sanitizeFilterGroup).filter((g): g is FilterGroup => Boolean(g))
		: undefined;
	return {
		logic: val.logic === 'or' ? 'or' : 'and',
		rules,
		...(groups && groups.length > 0 ? { groups } : {}),
	};
}

function sanitizeFormulas(val: unknown): Record<string, string> {
	const out: Record<string, string> = {};
	if (!isPlainObject(val)) return out;
	for (const [k, v] of Object.entries(val)) {
		if (FORBIDDEN_KEYS.has(k) || !k.trim() || typeof v !== 'string') continue;
		const expr = v.trim();
		if (expr && FormulaEngine.validateSyntax(expr).valid) {
			out[k.trim()] = expr;
		}
	}
	return out;
}

function sanitizePropertyFormats(val: unknown): Record<string, NumberFormatConfig> | undefined {
	if (!isPlainObject(val)) return undefined;
	const out: Record<string, NumberFormatConfig> = {};
	let count = 0;
	for (const [k, rawFmt] of Object.entries(val)) {
		if (FORBIDDEN_KEYS.has(k) || !k.trim() || !isPlainObject(rawFmt)) continue;
		const mode = rawFmt.mode as NumberFormatConfig['mode'];
		if (!VALID_NUMBER_FORMAT_MODES.has(mode)) continue;
		out[k.trim()] = {
			mode,
			display:
				rawFmt.display === 'h' ||
				rawFmt.display === 'hm' ||
				rawFmt.display === 'd' ||
				rawFmt.display === 'm' ||
				rawFmt.display === 's'
					? rawFmt.display
					: undefined,
			divisor:
				typeof rawFmt.divisor === 'number' && Number.isFinite(rawFmt.divisor) && rawFmt.divisor !== 0
					? rawFmt.divisor
					: undefined,
			multiplier:
				typeof rawFmt.multiplier === 'number' && Number.isFinite(rawFmt.multiplier)
					? rawFmt.multiplier
					: undefined,
			decimals:
				typeof rawFmt.decimals === 'number' && Number.isFinite(rawFmt.decimals)
					? Math.min(2, Math.max(0, Math.round(rawFmt.decimals)))
					: undefined,
			unit: typeof rawFmt.unit === 'string' ? rawFmt.unit : undefined,
		};
		count++;
	}
	return count > 0 ? out : undefined;
}

function sanitizeWidgetFormula<T extends { formulaExpr?: unknown }>(item: T): T {
	if (typeof item.formulaExpr === 'string') {
		const trimmed = item.formulaExpr.trim();
		if (trimmed && !FormulaEngine.validateSyntax(trimmed).valid) {
			const copy = { ...item };
			delete copy.formulaExpr;
			return copy;
		}
	}
	return item;
}

function sanitizeWidgets(val: unknown): WidgetConfig[] {
	if (!Array.isArray(val)) return [];
	return val
		.filter(isPlainObject)
		.map(w => sanitizeWidgetFormula(w as unknown as WidgetConfig));
}

function sanitizeIndexStrip(val: unknown): IndexMetricConfig[] {
	if (!Array.isArray(val)) return [];
	return val
		.filter(isPlainObject)
		.map(m => sanitizeWidgetFormula(m as unknown as IndexMetricConfig));
}

function sanitizeDashboardTabs(val: unknown): DashboardTabConfig[] | undefined {
	if (!Array.isArray(val)) return undefined;
	const tabs: DashboardTabConfig[] = [];
	for (const raw of val) {
		if (!isPlainObject(raw) || typeof raw.id !== 'string' || !raw.id.trim()) continue;
		tabs.push({
			id: raw.id.trim(),
			name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : 'Tab',
			widgets: sanitizeWidgets(raw.widgets),
			indexStrip: sanitizeIndexStrip(raw.indexStrip),
			filter: sanitizeFilterGroup(raw.filter),
		});
	}
	return tabs;
}

const VALID_STICKER_VIEW_MODES: readonly BannerStickerViewMode[] = ['profile', 'dashboard', 'slim'];

function sanitizeBannerStickerViews(
	val: unknown,
): Partial<Record<BannerStickerViewMode, BannerStickerModePlacement>> | undefined {
	if (!isPlainObject(val)) return undefined;
	const views: Partial<Record<BannerStickerViewMode, BannerStickerModePlacement>> = {};
	let count = 0;
	for (const mode of VALID_STICKER_VIEW_MODES) {
		const raw = val[mode];
		if (!isPlainObject(raw)) continue;
		const placement: BannerStickerModePlacement = {};
		if (typeof raw.x === 'number' && Number.isFinite(raw.x)) {
			placement.x = Math.min(100, Math.max(0, raw.x));
		}
		if (typeof raw.y === 'number' && Number.isFinite(raw.y)) {
			placement.y = Math.min(120, Math.max(-120, raw.y));
		}
		if (typeof raw.height === 'number' && Number.isFinite(raw.height)) {
			placement.height = Math.min(460, Math.max(48, raw.height));
		}
		if (typeof raw.flipX === 'boolean') {
			placement.flipX = raw.flipX;
		}
		if (Object.keys(placement).length > 0) {
			views[mode] = placement;
			count++;
		}
	}
	return count > 0 ? views : undefined;
}

export const DEFAULT_MEDIA_FOLDER = 'Attachments/curio';

/**
 * Validates and normalizes a Vault-relative media folder path.
 * Rejects path traversal (`..` / `.` segments), backslashes (`\`), colons (`:`),
 * and ASCII control characters, returning `undefined` when invalid or empty.
 */
export function sanitizeMediaFolder(raw: unknown): string | undefined {
	if (typeof raw !== 'string') return undefined;
	const trimmed = raw.trim();
	if (!trimmed) return undefined;
	for (let i = 0; i < trimmed.length; i++) {
		const code = trimmed.charCodeAt(i);
		if (code <= 0x1f || code === 0x7f) return undefined;
	}
	if (trimmed.includes('\\') || trimmed.includes(':')) return undefined;
	const stripped = trimmed.replace(/^\/+|\/+$/g, '');
	if (!stripped) return undefined;
	const parts = stripped.split('/');
	const cleanParts: string[] = [];
	for (const part of parts) {
		const seg = part.trim();
		if (!seg) continue;
		if (seg === '.' || seg === '..') return undefined;
		cleanParts.push(seg);
	}
	return cleanParts.length > 0 ? cleanParts.join('/') : undefined;
}

function sanitizeProfile(val: unknown): ProfileConfig {
	if (!isPlainObject(val)) return { ...DEFAULT_PROFILE };
	let bannerSticker: ProfileConfig['bannerSticker'];
	if (isPlainObject(val.bannerSticker)) {
		const st = val.bannerSticker;
		const views = sanitizeBannerStickerViews(st.views);
		bannerSticker = {
			path: typeof st.path === 'string' ? st.path.trim() : '',
			enabled: Boolean(st.enabled),
			x: typeof st.x === 'number' && Number.isFinite(st.x) ? Math.min(100, Math.max(0, st.x)) : 82,
			y: typeof st.y === 'number' && Number.isFinite(st.y) ? Math.min(120, Math.max(-120, st.y)) : 0,
			height: typeof st.height === 'number' && Number.isFinite(st.height) ? Math.min(460, Math.max(48, st.height)) : 200,
			flipX: typeof st.flipX === 'boolean' ? st.flipX : false,
			...(views ? { views } : {}),
		};
	}
	const avatarShape =
		val.avatarShape === 'square' || val.avatarShape === 'portrait'
			? val.avatarShape
			: undefined;
	const avatarSize =
		typeof val.avatarSize === 'number' && Number.isFinite(val.avatarSize)
			? Math.min(220, Math.max(70, Math.round(val.avatarSize)))
			: undefined;
	const avatarFocusX =
		typeof val.avatarFocusX === 'number' && Number.isFinite(val.avatarFocusX)
			? Math.min(100, Math.max(0, Math.round(val.avatarFocusX)))
			: undefined;
	const avatarFocusY =
		typeof val.avatarFocusY === 'number' && Number.isFinite(val.avatarFocusY)
			? Math.min(100, Math.max(0, Math.round(val.avatarFocusY)))
			: undefined;
	const avatarZoom =
		typeof val.avatarZoom === 'number' && Number.isFinite(val.avatarZoom)
			? Math.min(250, Math.max(100, Math.round(val.avatarZoom)))
			: undefined;
	return {
		displayName: typeof val.displayName === 'string' ? val.displayName : DEFAULT_PROFILE.displayName,
		bio: typeof val.bio === 'string' ? val.bio : DEFAULT_PROFILE.bio,
		avatarPath: typeof val.avatarPath === 'string' ? val.avatarPath : DEFAULT_PROFILE.avatarPath,
		...(avatarShape !== undefined ? { avatarShape } : {}),
		...(avatarSize !== undefined && avatarSize !== 100 ? { avatarSize } : {}),
		...(avatarFocusX !== undefined ? { avatarFocusX } : {}),
		...(avatarFocusY !== undefined ? { avatarFocusY } : {}),
		...(avatarZoom !== undefined ? { avatarZoom } : {}),
		bannerPath: typeof val.bannerPath === 'string' ? val.bannerPath : DEFAULT_PROFILE.bannerPath,
		bannerFocusY:
			typeof val.bannerFocusY === 'number' && Number.isFinite(val.bannerFocusY)
				? Math.min(100, Math.max(0, val.bannerFocusY))
				: DEFAULT_PROFILE.bannerFocusY,
		showBanner: typeof val.showBanner === 'boolean' ? val.showBanner : DEFAULT_PROFILE.showBanner,
		mediaFolder: typeof val.mediaFolder === 'string' && val.mediaFolder.trim()
			? (sanitizeMediaFolder(val.mediaFolder) ?? DEFAULT_MEDIA_FOLDER)
			: undefined,
		bannerSticker,
	};
}

function sanitizeCustomThemes(val: unknown): CustomThemeConfig[] | undefined {
	if (!Array.isArray(val)) return undefined;
	const seenIds = new Set<string>();
	const out: CustomThemeConfig[] = [];
	for (const item of val) {
		const clean = sanitizeCustomThemeConfig(item);
		if (!clean || seenIds.has(clean.id)) continue;
		seenIds.add(clean.id);
		out.push(clean);
		if (out.length >= MAX_CUSTOM_THEMES) break;
	}
	return out.length > 0 ? out : undefined;
}

function sanitizeAmbient(val: unknown): AmbientConfig {
	if (!isPlainObject(val)) return { ...DEFAULT_AMBIENT };
	const customThemes = sanitizeCustomThemes(val.customThemes);
	const rawSeason = typeof val.season === 'string' ? val.season.trim() : '';
	let season: SeasonTheme = 'default';
	if (isCustomThemeSeasonId(rawSeason)) {
		const rawId = rawSeason.slice(CUSTOM_THEME_PREFIX.length);
		if (customThemes?.some((ct) => ct.id === rawId)) {
			season = rawSeason;
		}
	} else if (isValidAmbientSeason(rawSeason)) {
		season = rawSeason;
	}
	const decor: SeasonDecorMode | undefined =
		val.decor === 'particles' ||
		val.decor === 'editorial' ||
		val.decor === 'festive'
			? val.decor
			: undefined;
	const scope: AtmosphereScope | undefined =
		val.scope === 'topbar' || val.scope === 'full' ? val.scope : undefined;
	const intensity: AtmosphereIntensity | undefined =
		val.intensity === 'subtle' ||
		val.intensity === 'balanced' ||
		val.intensity === 'vivid'
			? val.intensity
			: undefined;
	const autoApplyAccent =
		typeof val.autoApplyAccent === 'boolean' ? val.autoApplyAccent : undefined;
	return {
		season,
		animated: typeof val.animated === 'boolean' ? val.animated : DEFAULT_AMBIENT.animated,
		...(decor ? { decor } : {}),
		...(scope ? { scope } : {}),
		...(intensity ? { intensity } : {}),
		...(autoApplyAccent !== undefined ? { autoApplyAccent } : {}),
		...(customThemes ? { customThemes } : {}),
	};
}

function sanitizeHeaderTabs(val: unknown): StudioViewMode[] {
	if (!Array.isArray(val)) return [...DEFAULT_HEADER_TABS];
	const valid = Array.from(
		new Set(
			val.filter(
				(tab): tab is StudioViewMode =>
					typeof tab === 'string' && VALID_STUDIO_VIEWS.has(tab as StudioViewMode),
			),
		),
	);
	return valid.length > 0 ? valid : [...DEFAULT_HEADER_TABS];
}

function sanitizeRoles(val: unknown): SpaceFieldRoles {
	if (!isPlainObject(val)) return {};
	const roles: SpaceFieldRoles = {};
	if (typeof val.primaryDate === 'string') roles.primaryDate = val.primaryDate;
	if (typeof val.rangeStartDate === 'string') roles.rangeStartDate = val.rangeStartDate;
	if (typeof val.coverImage === 'string') roles.coverImage = val.coverImage;
	if (typeof val.bannerImage === 'string' && val.bannerImage.trim()) roles.bannerImage = val.bannerImage.trim();
	if (Array.isArray(val.coverImageFallbacks)) {
		const fbs = Array.from(new Set(
			val.coverImageFallbacks
				.filter((x): x is string => typeof x === 'string')
				.map(x => x.trim())
				.filter(x => Boolean(x) && x !== roles.coverImage),
		)).slice(0, 6);
		if (fbs.length > 0) roles.coverImageFallbacks = fbs;
	}
	if (isPlainObject(val.periodFilter)) {
		roles.periodFilter = { ...val.periodFilter } as unknown as SpaceFieldRoles['periodFilter'];
	}
	return roles;
}

function sanitizeNotesDisplayByLayout(
	val: unknown,
): Partial<Record<NotesLayoutMode, PosterDisplayConfig>> | undefined {
	if (!isPlainObject(val)) return undefined;
	const out: Partial<Record<NotesLayoutMode, PosterDisplayConfig>> = {};
	let count = 0;
	const feedCfg = sanitizePosterStyle(val.feed, 48, 160, 72);
	if (feedCfg) {
		out.feed = feedCfg;
		count++;
	}
	const gridCfg = sanitizePosterStyle(val.grid, 48, 160, 56);
	if (gridCfg) {
		out.grid = gridCfg;
		count++;
	}
	const boardCfg = sanitizePosterStyle(val.board, 160, 360, 236);
	if (boardCfg) {
		out.board = boardCfg;
		count++;
	}
	return count > 0 ? out : undefined;
}

function sanitizeNoteCardColors(val: unknown): Record<string, string> | undefined {
	if (!isPlainObject(val)) return undefined;
	const out: Record<string, string> = {};
	let count = 0;
	for (const [k, v] of Object.entries(val)) {
		if (FORBIDDEN_KEYS.has(k) || !k.trim() || typeof v !== 'string') continue;
		const cleanVal = v.trim();
		if (VALID_NOTE_COLOR_PRESETS.has(cleanVal) || HEX_COLOR_RE.test(cleanVal)) {
			out[k] = cleanVal;
			count++;
		}
	}
	return count > 0 ? out : undefined;
}

function sanitizeFeatures(val: unknown): SpaceFeatures {
	const raw = isPlainObject(val) ? val : {};
	const diaryDisplayFields = Array.isArray(raw.diaryDisplayFields)
		? raw.diaryDisplayFields.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).slice(0, 4)
		: undefined;
	return {
		calendarEnabled: typeof raw.calendarEnabled === 'boolean' ? raw.calendarEnabled : true,
		diaryEnabled: typeof raw.diaryEnabled === 'boolean' ? raw.diaryEnabled : false,
		diaryShowInProgress: typeof raw.diaryShowInProgress === 'boolean' ? raw.diaryShowInProgress : true,
		diaryInProgressMode:
			raw.diaryInProgressMode === 'property' || raw.diaryInProgressMode === 'date_span'
				? raw.diaryInProgressMode
				: undefined,
		diaryInProgressField: typeof raw.diaryInProgressField === 'string' ? raw.diaryInProgressField : undefined,
		diaryInProgressValue: typeof raw.diaryInProgressValue === 'string' ? raw.diaryInProgressValue : undefined,
		diaryStartDate: typeof raw.diaryStartDate === 'string' ? raw.diaryStartDate : undefined,
		diaryEndDate: typeof raw.diaryEndDate === 'string' ? raw.diaryEndDate : undefined,
		diaryDisplayFields,
		diaryLayout:
			raw.diaryLayout === 'ledger' || raw.diaryLayout === 'posters' ? raw.diaryLayout : undefined,
		diaryRatingField: typeof raw.diaryRatingField === 'string' ? raw.diaryRatingField : undefined,
		diaryRatingScale:
			typeof raw.diaryRatingScale === 'number' && Number.isFinite(raw.diaryRatingScale) && raw.diaryRatingScale > 0
				? raw.diaryRatingScale
				: undefined,
		favoriteProperty: typeof raw.favoriteProperty === 'string' ? raw.favoriteProperty : undefined,
		diaryPosterStyle: sanitizePosterStyle(raw.diaryPosterStyle),
		notesEnabled: typeof raw.notesEnabled === 'boolean' ? raw.notesEnabled : undefined,
		notesSourceMode:
			raw.notesSourceMode === 'heading' ||
			raw.notesSourceMode === 'property' ||
			raw.notesSourceMode === 'body'
				? raw.notesSourceMode
				: undefined,
		notesHeading: typeof raw.notesHeading === 'string' ? raw.notesHeading : undefined,
		notesHeadings: sanitizeStringArray(raw.notesHeadings),
		notesProperty: typeof raw.notesProperty === 'string' ? raw.notesProperty : undefined,
		notesLayout:
			raw.notesLayout === 'feed' || raw.notesLayout === 'grid' || raw.notesLayout === 'board'
				? raw.notesLayout
				: undefined,
		notesPosterStyle: sanitizePosterStyle(raw.notesPosterStyle, 48, 220, 78),
		notesDisplayByLayout: sanitizeNotesDisplayByLayout(raw.notesDisplayByLayout),
		notesShowCovers: typeof raw.notesShowCovers === 'boolean' ? raw.notesShowCovers : undefined,
		noteCardColors: sanitizeNoteCardColors(raw.noteCardColors),
		tagsEnabled: typeof raw.tagsEnabled === 'boolean' ? raw.tagsEnabled : undefined,
		tagsProperties: sanitizeStringArray(raw.tagsProperties),
		tagsFieldOrder: sanitizeStringArray(raw.tagsFieldOrder),
		tagsViewMode:
			raw.tagsViewMode === 'dense' || raw.tagsViewMode === 'cards' ? raw.tagsViewMode : undefined,
		ratingsEnabled: typeof raw.ratingsEnabled === 'boolean' ? raw.ratingsEnabled : undefined,
		awardsEnabled: typeof raw.awardsEnabled === 'boolean' ? raw.awardsEnabled : undefined,
		awardsDateField: typeof raw.awardsDateField === 'string' ? raw.awardsDateField : undefined,
		awardsCategories: sanitizeStringArray(raw.awardsCategories),
		listsEnabled: typeof raw.listsEnabled === 'boolean' ? raw.listsEnabled : undefined,
		activityEnabled: typeof raw.activityEnabled === 'boolean' ? raw.activityEnabled : undefined,
	};
}

function sanitizeStatsOverview(val: unknown): StatsOverviewConfig | undefined {
	if (!isPlainObject(val)) return undefined;
	const validIds = new Set<OverviewBuiltinId>(['archive_mix', 'cross_activity', 'unified_heatmap']);
	const validSpans = new Set<WidgetSpan>([3, 4, 6, 8, 12]);
	const seen = new Set<OverviewBuiltinId>();
	const builtins: OverviewBuiltinCardConfig[] = [];

	if (Array.isArray(val.builtins)) {
		for (const item of val.builtins) {
			if (!isPlainObject(item) || typeof item.id !== 'string') continue;
			const id = item.id as OverviewBuiltinId;
			if (!validIds.has(id) || seen.has(id)) continue;
			seen.add(id);
			const def = DEFAULT_OVERVIEW_BUILTINS.find(d => d.id === id)!;
			const span = typeof item.span === 'number' && validSpans.has(item.span as WidgetSpan)
				? (item.span as WidgetSpan)
				: def.span;
			builtins.push({
				id,
				span,
				...(typeof item.hidden === 'boolean' ? { hidden: item.hidden } : {}),
				...(item.viewMode === 'bar' || item.viewMode === 'donut' ? { viewMode: item.viewMode } : def.viewMode ? { viewMode: def.viewMode } : {}),
			});
		}
	}
	for (const def of DEFAULT_OVERVIEW_BUILTINS) {
		if (!seen.has(def.id)) builtins.push({ ...def });
	}

	let dateSourceBySpace: Record<string, string> | undefined;
	if (isPlainObject(val.dateSourceBySpace)) {
		const map: Record<string, string> = {};
		let count = 0;
		for (const [k, v] of Object.entries(val.dateSourceBySpace)) {
			if (FORBIDDEN_KEYS.has(k) || !k.trim() || typeof v !== 'string') continue;
			map[k.trim()] = v.trim();
			count++;
		}
		if (count > 0) dateSourceBySpace = map;
	}

	return {
		builtins,
		...(dateSourceBySpace ? { dateSourceBySpace } : {}),
	};
}

const VALID_INSP_STYLES = new Set<InspectorSectionStyle>([
	'action_bar',
	'stats_strip',
	'dates_strip',
	'tag_rows',
	'meta_grid',
]);

function sanitizeInspectorSections(val: unknown): InspectorSectionConfig[] | undefined {
	if (!Array.isArray(val)) return undefined;
	const out: InspectorSectionConfig[] = [];
	for (const raw of val) {
		if (!isPlainObject(raw)) continue;
		const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : '';
		const title = typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim().slice(0, 48) : '';
		const style = typeof raw.style === 'string' && VALID_INSP_STYLES.has(raw.style as InspectorSectionStyle)
			? (raw.style as InspectorSectionStyle)
			: null;
		const fields = sanitizeStringArray(raw.fields, 30) ?? [];
		if (!id || !title || !style) continue;
		out.push({
			id,
			title,
			style,
			fields,
			...(typeof raw.collapsed === 'boolean' ? { collapsed: raw.collapsed } : {}),
		});
		if (out.length >= 16) break;
	}
	return out.length ? out : undefined;
}

function sanitizeCoverStudio(val: unknown): CoverStudioConfig | undefined {
	if (!isPlainObject(val)) return undefined;
	const out: CoverStudioConfig = { ...(val as CoverStudioConfig) };
	if (isPlainObject(val.valueStyles)) {
		const cleanStyles: Record<string, CoverValueStyle> = {};
		for (const [k, rawStyle] of Object.entries(val.valueStyles)) {
			if (FORBIDDEN_KEYS.has(k) || !k.trim() || !isPlainObject(rawStyle)) continue;
			const nextStyle: CoverValueStyle = {};
			if (typeof rawStyle.icon === 'string' && rawStyle.icon.trim()) {
				nextStyle.icon = rawStyle.icon.trim();
			}
			if (typeof rawStyle.image === 'string' && rawStyle.image.trim()) {
				nextStyle.image = rawStyle.image.trim();
			}
			if (typeof rawStyle.color === 'string') {
				const trimmedColor = rawStyle.color.trim();
				if (trimmedColor.toLowerCase() === 'transparent') {
					nextStyle.color = 'transparent';
				} else if (HEX_COLOR_RE.test(trimmedColor)) {
					nextStyle.color = trimmedColor;
				}
			}
			if (typeof rawStyle.hidden === 'boolean') {
				nextStyle.hidden = rawStyle.hidden;
			}
			cleanStyles[k] = nextStyle;
		}
		out.valueStyles = cleanStyles;
	}
	if (isPlainObject(out.shelf) && Array.isArray((out.shelf as Record<string, unknown>).props)) {
		const cleanProps = sanitizeShelfPropList((out.shelf as Record<string, unknown>).props);
		out.shelf = {
			...out.shelf,
			...(cleanProps ? { props: cleanProps } : { props: undefined }),
		};
	}
	return out;
}

function sanitizeAddonConfig(val: unknown): Record<string, AddonUserConfig> | undefined {
	if (!isPlainObject(val)) return undefined;
	const out: Record<string, AddonUserConfig> = {};
	let count = 0;
	for (const [addonId, raw] of Object.entries(val)) {
		if (FORBIDDEN_KEYS.has(addonId) || !addonId.trim() || !isPlainObject(raw)) continue;
		const cfg: AddonUserConfig = {
			enabled: typeof raw.enabled === 'boolean' ? raw.enabled : true,
		};
		if (Array.isArray(raw.linkedSpaceIds)) {
			cfg.linkedSpaceIds = raw.linkedSpaceIds.filter(
				(id): id is string => typeof id === 'string' && id.trim().length > 0,
			);
		}
		if (typeof raw.pinToArchiveBar === 'boolean') {
			cfg.pinToArchiveBar = raw.pinToArchiveBar;
		}
		out[addonId.trim()] = cfg;
		count++;
	}
	return count > 0 ? out : undefined;
}

function sanitizePinnedLinkProperties(val: unknown): PinnedLinkConfig[] | undefined {
	if (!Array.isArray(val)) return undefined;
	return val
		.map((x) => {
			if (typeof x === 'string' && x.trim()) return { property: x.trim() };
			if (isPlainObject(x) && typeof x.property === 'string') {
				return {
					property: x.property.trim(),
					label: typeof x.label === 'string' ? x.label.trim() || undefined : undefined,
				};
			}
			return null;
		})
		.filter((x): x is PinnedLinkConfig => Boolean(x && x.property))
		.slice(0, 6);
}

/**
 * Validates and sanitizes an imported JSON configuration string before applying it.
 * Protects against malformed payloads, missing nested objects, prototype pollution,
 * invalid colors, and unsafe formulas while preserving all v2 settings fields.
 */
export function sanitizeImportedSettings(rawJson: string): CurioSettings {
	const parsedRaw = safeJsonParse(rawJson);
	if (!isPlainObject(parsedRaw) || !Array.isArray(parsedRaw.spaces)) {
		throw new Error('Invalid Curio settings JSON');
	}
	const parsed = parsedRaw;
	const rawSpaces = parsedRaw.spaces;

	const validSpaces: SpaceConfig[] = [];
	for (const item of rawSpaces) {
		if (!isPlainObject(item)) continue;
		const sp = item as Partial<SpaceConfig>;
		if (typeof sp.id !== 'string' || !sp.id.trim() || typeof sp.name !== 'string') continue;
		if (!isPlainObject(sp.source)) continue;

		const homeHeroMetrics = Array.isArray(sp.homeHeroMetrics)
			? sp.homeHeroMetrics.filter(isPlainObject).map(m =>
					m.metric ? { ...m, metric: sanitizeWidgetFormula(m.metric) } : m,
				)
			: undefined;

		const profileBentoItems = Array.isArray(sp.profileBentoItems)
			? sp.profileBentoItems.filter(isPlainObject).map(m =>
					m.metric ? { ...m, metric: sanitizeWidgetFormula(m.metric) } : m,
				)
			: undefined;

		const sourceValues = sanitizeSourceStringArray(sp.source.values);
		const excludeFolders = sanitizeSourceStringArray(sp.source.excludeFolders);

		validSpaces.push({
			id: sp.id.trim(),
			name: sp.name.trim() || 'Space',
			icon: sanitizeSpaceIcon(sp.icon),
			source: {
				mode: sp.source.mode === 'tag' || sp.source.mode === 'property' ? sp.source.mode : 'folder',
				value: typeof sp.source.value === 'string' ? sp.source.value : '',
				...(sourceValues ? { values: sourceValues } : {}),
				...(excludeFolders ? { excludeFolders } : {}),
				propertyKey: typeof sp.source.propertyKey === 'string' ? sp.source.propertyKey : undefined,
				propertyValue: typeof sp.source.propertyValue === 'string' ? sp.source.propertyValue : undefined,
				extraFilters: sanitizeFilterGroup(sp.source.extraFilters),
			},
			roles: sanitizeRoles(sp.roles),
			features: sanitizeFeatures(sp.features),
			globalFilters: sanitizeFilterGroup(sp.globalFilters) ?? { logic: 'and', rules: [] },
			formulas: sanitizeFormulas(sp.formulas),
			propertyFormats: sanitizePropertyFormats(sp.propertyFormats),
			indexStrip: sanitizeIndexStrip(sp.indexStrip),
			widgets: sanitizeWidgets(sp.widgets),
			dashboardTabs: sanitizeDashboardTabs(sp.dashboardTabs),
			activeDashboardTabId: typeof sp.activeDashboardTabId === 'string' ? sp.activeDashboardTabId : undefined,
			baseViews: Array.isArray(sp.baseViews) ? sp.baseViews.filter(isPlainObject) : [],
			activeBaseViewId: typeof sp.activeBaseViewId === 'string' ? sp.activeBaseViewId : undefined,
			calendarDateField: typeof sp.calendarDateField === 'string' ? sp.calendarDateField : undefined,
			calendarShowCovers: typeof sp.calendarShowCovers === 'boolean' ? sp.calendarShowCovers : undefined,
			calendarLayout: sanitizeCalendarLayout(sp.calendarLayout),
			calendarHideEmptyDays: typeof sp.calendarHideEmptyDays === 'boolean' ? sp.calendarHideEmptyDays : undefined,
			calendarSidebarCollapsed: typeof sp.calendarSidebarCollapsed === 'boolean' ? sp.calendarSidebarCollapsed : undefined,
			calendarMetaFields: sanitizeStringArray(sp.calendarMetaFields, 2),
			calendarDimRule: sanitizeCalendarDimRule(sp.calendarDimRule),
			calendarPresets: sanitizeCalendarPresets(sp.calendarPresets),
			calendarPosterStyle: sanitizePosterStyle(sp.calendarPosterStyle),
			pinnedFavorites: sanitizeStringArray(sp.pinnedFavorites),
			homePinnedViewIds: sanitizeStringArray(sp.homePinnedViewIds),
			homeShowYtd: typeof sp.homeShowYtd === 'boolean' ? sp.homeShowYtd : undefined,
			homeYtdDateField: typeof sp.homeYtdDateField === 'string' ? sp.homeYtdDateField : undefined,
			homeBlocks: Array.isArray(sp.homeBlocks)
				? sp.homeBlocks.filter(isPlainObject)
				: undefined,
			homeHeroMetrics,
			homeWidgets: Array.isArray(sp.homeWidgets) ? sanitizeWidgets(sp.homeWidgets) : undefined,
			homePosterStyle: sanitizePosterStyle(sp.homePosterStyle),
			profileWidgets: Array.isArray(sp.profileWidgets) ? sanitizeWidgets(sp.profileWidgets) : undefined,
			profileBentoItems,
			profileShowBento: typeof sp.profileShowBento === 'boolean' ? sp.profileShowBento : undefined,
			profileShowInProgress: typeof sp.profileShowInProgress === 'boolean' ? sp.profileShowInProgress : undefined,
			profileShowFavorites: typeof sp.profileShowFavorites === 'boolean' ? sp.profileShowFavorites : undefined,
			profileShelves: Array.isArray(sp.profileShelves)
				? sp.profileShelves.filter(isPlainObject).map(sh => ({
					id: typeof sh.id === 'string' && sh.id.trim() ? sh.id.trim() : `pshelf-${Math.random().toString(36).slice(2, 7)}`,
					title: typeof sh.title === 'string' && sh.title.trim() ? sh.title.trim() : undefined,
					source: sh.source === 'diary_in_progress' || sh.source === 'favorites' || sh.source === 'property' || sh.source === 'list' || sh.source === 'recent_logged'
						? sh.source
						: 'favorites',
					property: typeof sh.property === 'string' ? sh.property : undefined,
					value: typeof sh.value === 'string' ? sh.value : undefined,
					listId: typeof sh.listId === 'string' ? sh.listId : undefined,
					sort: sh.sort === 'default' || sh.sort === 'date_desc' || sh.sort === 'rating_desc' || sh.sort === 'title_asc'
						? sh.sort
						: undefined,
					accentHue: sh.accentHue === 1 || sh.accentHue === 2 || sh.accentHue === 3 || sh.accentHue === 4 || sh.accentHue === 5
						? sh.accentHue
						: undefined,
				}))
				: undefined,
			profileCategoryField: typeof sp.profileCategoryField === 'string' ? sp.profileCategoryField : undefined,
			pinnedLinkProperties: sanitizePinnedLinkProperties(sp.pinnedLinkProperties),
			inspectorQuickFields: sanitizeStringArray(sp.inspectorQuickFields),
			inspectorHiddenFields: sanitizeStringArray(sp.inspectorHiddenFields),
			inspectorSections: sanitizeInspectorSections(sp.inspectorSections),
			inspectorHideEmpty: typeof sp.inspectorHideEmpty === 'boolean' ? sp.inspectorHideEmpty : undefined,
			inspectorYamlGrouped: typeof sp.inspectorYamlGrouped === 'boolean' ? sp.inspectorYamlGrouped : undefined,
			inspectorBackdropBlur:
				typeof sp.inspectorBackdropBlur === 'number' && Number.isFinite(sp.inspectorBackdropBlur)
					? Math.min(100, Math.max(0, Math.round(sp.inspectorBackdropBlur)))
					: undefined,
			wikilinkDefaultAction:
				sp.wikilinkDefaultAction === 'filter' || sp.wikilinkDefaultAction === 'open'
					? sp.wikilinkDefaultAction
					: undefined,
			wikilinkModifierKey:
				sp.wikilinkModifierKey === 'ctrl' || sp.wikilinkModifierKey === 'alt' || sp.wikilinkModifierKey === 'shift'
					? sp.wikilinkModifierKey
					: undefined,
			coverStudio: sanitizeCoverStudio(sp.coverStudio),
			awardsByYear: isPlainObject(sp.awardsByYear) ? sp.awardsByYear : undefined,
			lists: Array.isArray(sp.lists) ? sp.lists.filter(isPlainObject) : undefined,
		});
	}

	const bgRaw = isPlainObject(parsed.background)
		? (parsed.background as Partial<typeof DEFAULT_BACKGROUND>)
		: {};

	const activeView: StudioViewMode =
		typeof parsed.activeView === 'string' && VALID_STUDIO_VIEWS.has(parsed.activeView as StudioViewMode)
			? (parsed.activeView as StudioViewMode)
			: DEFAULT_SETTINGS.activeView;

	return {
		...DEFAULT_SETTINGS,
		schemaVersion:
			typeof parsed.schemaVersion === 'number' && Number.isFinite(parsed.schemaVersion)
				? parsed.schemaVersion
				: DEFAULT_SETTINGS.schemaVersion,
		themeMode: parsed.themeMode === 'light' || parsed.themeMode === 'system' ? parsed.themeMode : 'dark',
		locale: parsed.locale === 'tr' ? 'tr' : 'en',
		accentHex: sanitizeHexColor(parsed.accentHex, DEFAULT_SETTINGS.accentHex),
		background: {
			mode: bgRaw.mode === 'solid' || bgRaw.mode === 'gradient' ? bgRaw.mode : DEFAULT_BACKGROUND.mode,
			colorA: sanitizeHexColor(bgRaw.colorA, DEFAULT_BACKGROUND.colorA),
			colorB: sanitizeHexColor(bgRaw.colorB, DEFAULT_BACKGROUND.colorB),
			style:
				bgRaw.style === 'diagonal' || bgRaw.style === 'radial'
					? bgRaw.style
					: DEFAULT_BACKGROUND.style,
			intensity:
				typeof bgRaw.intensity === 'number' && Number.isFinite(bgRaw.intensity)
					? Math.min(0.75, Math.max(0.1, bgRaw.intensity))
					: DEFAULT_BACKGROUND.intensity,
		},
		hideViewHeader:
			typeof parsed.hideViewHeader === 'boolean' ? parsed.hideViewHeader : DEFAULT_SETTINGS.hideViewHeader,
		pageWidth:
			parsed.pageWidth === 'centered' || parsed.pageWidth === 'full'
				? parsed.pageWidth
				: DEFAULT_SETTINGS.pageWidth,
		archiveBannerMode:
			parsed.archiveBannerMode === 'profile_only' ||
			parsed.archiveBannerMode === 'hidden' ||
			parsed.archiveBannerMode === 'default'
				? parsed.archiveBannerMode
				: DEFAULT_SETTINGS.archiveBannerMode,
		inspectorSortMode:
			parsed.inspectorSortMode === 'type' || parsed.inspectorSortMode === 'alpha'
				? parsed.inspectorSortMode
				: 'note',
		inspectorViewMode:
			parsed.inspectorViewMode === 'yaml' || parsed.inspectorViewMode === 'studio'
				? parsed.inspectorViewMode
				: 'studio',
		listNavigationMode:
			parsed.listNavigationMode === 'pagination' || parsed.listNavigationMode === 'scroll'
				? parsed.listNavigationMode
				: DEFAULT_SETTINGS.listNavigationMode,
		listPageSize:
			typeof parsed.listPageSize === 'number' &&
			Number.isFinite(parsed.listPageSize) &&
			parsed.listPageSize >= 12 &&
			parsed.listPageSize <= 500
				? Math.round(parsed.listPageSize)
				: DEFAULT_SETTINGS.listPageSize,
		spaces: validSpaces,
		activeSpaceId:
			typeof parsed.activeSpaceId === 'string' &&
			parsed.activeSpaceId !== 'overview' &&
			validSpaces.some(s => s.id === parsed.activeSpaceId)
				? parsed.activeSpaceId
				: (validSpaces[0]?.id ?? ''),
		addonConfig: sanitizeAddonConfig(parsed.addonConfig),
		activeView,
		activeTimeScope:
			parsed.activeTimeScope === 'library' || parsed.activeTimeScope === 'month'
				? parsed.activeTimeScope
				: 'year',
		activeYear:
			typeof parsed.activeYear === 'number' && Number.isFinite(parsed.activeYear)
				? parsed.activeYear
				: DEFAULT_SETTINGS.activeYear,
		activeMonth:
			typeof parsed.activeMonth === 'number' &&
			Number.isFinite(parsed.activeMonth) &&
			parsed.activeMonth >= 1 &&
			parsed.activeMonth <= 12
				? parsed.activeMonth
				: DEFAULT_SETTINGS.activeMonth,
		overviewPins: Array.isArray(parsed.overviewPins)
			? (parsed.overviewPins.filter(isPlainObject) as unknown as CurioSettings['overviewPins'])
			: [],
		statsOverview: sanitizeStatsOverview(parsed.statsOverview),
		customTemplates: Array.isArray(parsed.customTemplates)
			? parsed.customTemplates
					.filter(isPlainObject)
					.filter(tpl => typeof tpl.id === 'string' && tpl.id.trim().length > 0)
					.map(tpl => ({
						id: (tpl.id as string).trim(),
						name: typeof tpl.name === 'string' && tpl.name.trim() ? tpl.name.trim() : 'Template',
						widgets: sanitizeWidgets(tpl.widgets),
						indexStrip: sanitizeIndexStrip(tpl.indexStrip),
					}))
			: [],
		headerTabs: sanitizeHeaderTabs(parsed.headerTabs),
		profileTabOrder: Array.isArray(parsed.profileTabOrder)
			? parsed.profileTabOrder.filter((v): v is StudioViewMode => typeof v === 'string' && VALID_STUDIO_VIEWS.has(v as StudioViewMode))
			: undefined,
		profile: sanitizeProfile(parsed.profile),
		ambient: sanitizeAmbient(parsed.ambient),
	};
}

export type ClipboardExportResult =
	| { ok: true }
	| { ok: false; reason: 'clipboard'; error: unknown };

export type ClipboardImportResult =
	| { ok: true; settings: CurioSettings }
	| { ok: false; reason: 'clipboard' | 'parse'; error: unknown };

export interface ImportSettingsFromClipboardParams {
	settings: CurioSettings;
	spaceIndex: SpaceIndex;
	onSave: (fullRefresh?: boolean) => Promise<void>;
	onImported?: () => void;
	onNotice?: (message: string) => void;
}

function formatClipboardError(error: unknown): string {
	const detail = error instanceof Error && error.message ? `: ${error.message}` : '';
	return `Clipboard error${detail}`;
}

export async function exportSettingsToClipboard(
	settings: CurioSettings,
	onNotice?: (message: string) => void,
): Promise<ClipboardExportResult> {
	try {
		await navigator.clipboard.writeText(JSON.stringify(settings, null, 2));
		onNotice?.(t('set_exported'));
		return { ok: true };
	} catch (error) {
		onNotice?.(formatClipboardError(error));
		return { ok: false, reason: 'clipboard', error };
	}
}

export async function importSettingsFromClipboard(
	params: ImportSettingsFromClipboardParams,
): Promise<ClipboardImportResult> {
	const { settings, spaceIndex, onSave, onImported, onNotice } = params;

	let raw: string;
	try {
		raw = await navigator.clipboard.readText();
	} catch (error) {
		onNotice?.(formatClipboardError(error));
		return { ok: false, reason: 'clipboard', error };
	}

	let clean: CurioSettings;
	try {
		clean = sanitizeImportedSettings(raw);
	} catch (error) {
		onNotice?.(t('set_import_error'));
		return { ok: false, reason: 'parse', error };
	}

	Object.assign(settings, clean);
	setLocale(settings.locale);
	spaceIndex.invalidate();
	await onSave(true);
	onNotice?.(t('set_imported'));
	onImported?.();
	return { ok: true, settings: clean };
}
