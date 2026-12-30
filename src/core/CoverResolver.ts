import type { ProfileAvatarShape, ProfileConfig, SpaceConfig, VaultRecord } from '../types';
import { FormulaEngine } from './FormulaEngine';

export interface AvatarCropValues {
	x: number;
	y: number;
	zoom: number;
}

/** Normalizes Profile Hero avatar shape ('circle' default, 'square' Steam, 'portrait' AniList). */
export function normalizeAvatarShape(raw?: string | null): ProfileAvatarShape {
	if (raw === 'square' || raw === 'portrait') return raw;
	return 'circle';
}

/** Clamps and resolves Profile Hero avatar display size % (70..220, default 100). */
export function resolveAvatarSize(profile?: Partial<ProfileConfig> | null): number {
	const raw = profile?.avatarSize;
	if (typeof raw !== 'number' || !Number.isFinite(raw)) return 100;
	return Math.min(220, Math.max(70, Math.round(raw)));
}

/** Applies CSS-variable `--bc-av-scale` to a banner/preview container for dynamic avatar sizing. */
export function applyAvatarSizeVar(containerEl: HTMLElement, profile?: Partial<ProfileConfig> | null): void {
	const sizePct = resolveAvatarSize(profile);
	containerEl.setCssProps({ '--bc-av-scale': String(sizePct / 100) });
}

/** Clamps and resolves avatar crop/position values from profile settings. */
export function resolveAvatarCrop(profile?: Partial<ProfileConfig> | null): AvatarCropValues {
	const rawX = profile?.avatarFocusX;
	const rawY = profile?.avatarFocusY;
	const rawZoom = profile?.avatarZoom;
	const x = typeof rawX === 'number' && Number.isFinite(rawX) ? Math.min(100, Math.max(0, Math.round(rawX))) : 50;
	const y = typeof rawY === 'number' && Number.isFinite(rawY) ? Math.min(100, Math.max(0, Math.round(rawY))) : 50;
	const zoom = typeof rawZoom === 'number' && Number.isFinite(rawZoom) ? Math.min(250, Math.max(100, Math.round(rawZoom))) : 100;
	return { x, y, zoom };
}

/** Applies CSS-variable driven object-position and focal zoom to any Curio avatar `<img>`. */
export function applyAvatarCropVars(imgEl: HTMLElement, profile?: Partial<ProfileConfig> | null): void {
	const { x, y, zoom } = resolveAvatarCrop(profile);
	imgEl.classList.add('bc-avatar-crop-img');
	imgEl.setCssProps({
		'--bc-av-x': `${x}%`,
		'--bc-av-y': `${y}%`,
		'--bc-av-zoom': String(zoom / 100),
	});
}

export interface ImageSrcResolver {
	resolveImageSrc(raw: unknown): string | null;
}

/**
 * Returns the ordered, deduplicated list of cover image property keys configured on a Space
 * (`roles.coverImage` first, followed by any `roles.coverImageFallbacks`).
 */
export function getSpaceCoverKeys(space: SpaceConfig): string[] {
	const out: string[] = [];
	const push = (raw?: string) => {
		const k = typeof raw === 'string' ? raw.trim() : '';
		if (k && !out.includes(k)) out.push(k);
	};
	push(space.roles.coverImage);
	if (Array.isArray(space.roles.coverImageFallbacks)) {
		for (const fb of space.roles.coverImageFallbacks) push(fb);
	}
	return out;
}

/** True when a Space has a primary cover image role OR at least one fallback cover property. */
export function hasSpaceCoverRole(space: SpaceConfig): boolean {
	return getSpaceCoverKeys(space).length > 0;
}

/**
 * Resolves the effective cover property chain for a record lookup:
 * - `overrideKey === ''`: explicit "None" override (e.g. Library view -> Image property: None) -> `[]`
 * - `overrideKey === undefined`: uses Space primary cover + fallbacks
 * - `overrideKey` matches `space.roles.coverImage` (or no primary set): uses `overrideKey` + Space fallbacks
 * - `overrideKey` differs from `space.roles.coverImage`: uses `[overrideKey]` only
 */
export function getEffectiveCoverKeys(space: SpaceConfig, overrideKey?: string): string[] {
	if (overrideKey !== undefined) {
		const trimmed = overrideKey.trim();
		if (!trimmed) return [];
		const primary = space.roles.coverImage?.trim() || '';
		if (!primary || trimmed === primary) {
			const out = [trimmed];
			if (Array.isArray(space.roles.coverImageFallbacks)) {
				for (const fb of space.roles.coverImageFallbacks) {
					const k = typeof fb === 'string' ? fb.trim() : '';
					if (k && !out.includes(k)) out.push(k);
				}
			}
			return out;
		}
		return [trimmed];
	}
	return getSpaceCoverKeys(space);
}

/**
 * Resolves the first renderable cover image src for a record across the Space's
 * primary cover property and ordered `coverImageFallbacks`.
 * Supports YAML properties, virtual `file.cover`, and `formula.*` fields.
 */
export function resolveRecordCoverSrc(
	space: SpaceConfig,
	rec: VaultRecord,
	resolver: ImageSrcResolver,
	overrideKey?: string,
): string | null {
	const keys = getEffectiveCoverKeys(space, overrideKey);
	for (let i = 0; i < keys.length; i++) {
		const raw = FormulaEngine.getRecordValue(rec, keys[i], space.formulas);
		if (raw === undefined || raw === null || raw === '') continue;
		const src = resolver.resolveImageSrc(raw);
		if (src) return src;
	}
	return null;
}

/** Resolves the optional Space `roles.bannerImage` backdrop src for a record (supports YAML, `file.*`, `formula.*`). */
export function resolveRecordBannerSrc(
	space: SpaceConfig,
	rec: VaultRecord,
	resolver: ImageSrcResolver,
): string | null {
	const key = space.roles.bannerImage?.trim();
	if (!key) return null;
	const raw = FormulaEngine.getRecordValue(rec, key, space.formulas);
	if (raw === undefined || raw === null || raw === '') return null;
	return resolver.resolveImageSrc(raw);
}

export interface InspectorBackdropInfo {
	src: string | null;
	isCustomBanner: boolean;
	blurPct: number;
	blurPx: number;
}

/**
 * Resolves Side Inspector backdrop image + blur intensity:
 * - Uses `roles.bannerImage` when present on the note (Auto blur = 0% crisp banner)
 * - Falls back to `resolveRecordCoverSrc` when absent (Auto blur = 100% / 28px soft glow)
 * - Explicit `space.inspectorBackdropBlur` (0..100) overrides the automatic blur percentage
 */
export function resolveInspectorBackdrop(
	space: SpaceConfig,
	rec: VaultRecord,
	resolver: ImageSrcResolver,
	preResolvedCoverSrc?: string | null,
): InspectorBackdropInfo {
	const bannerSrc = resolveRecordBannerSrc(space, rec, resolver);
	const isCustomBanner = Boolean(bannerSrc);
	const src = bannerSrc ?? (preResolvedCoverSrc !== undefined ? preResolvedCoverSrc : resolveRecordCoverSrc(space, rec, resolver));
	const explicitBlur = space.inspectorBackdropBlur;
	const blurPct = typeof explicitBlur === 'number' && Number.isFinite(explicitBlur)
		? Math.min(100, Math.max(0, Math.round(explicitBlur)))
		: (isCustomBanner ? 0 : 100);
	const blurPx = Math.round((blurPct / 100) * 28 * 10) / 10;
	return { src, isCustomBanner, blurPct, blurPx };
}
