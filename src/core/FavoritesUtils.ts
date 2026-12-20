import type { SpaceConfig, VaultRecord } from '../types';

/** Checks whether a raw YAML property value represents a truthy favorite flag. */
export function isTruthyFavoriteValue(raw: unknown): boolean {
	if (raw === true) return true;
	if (typeof raw === 'number') return raw > 0;
	if (typeof raw === 'string') {
		const s = raw.trim().toLowerCase();
		return s === 'true' || s === 'yes' || s === '1' || s === 'favorite' || s === 'fav';
	}
	return false;
}

/** Matches a raw YAML property value against an optional user-chosen `favoriteValue` (supports boolean, scalar, and list). */
export function matchesFavoritePropertyValue(raw: unknown, expectedValue?: string): boolean {
	const exp = expectedValue?.trim();
	if (!exp) return isTruthyFavoriteValue(raw);
	const expLow = exp.toLowerCase();
	if (Array.isArray(raw)) {
		return raw.some(v => String(v ?? '').replace(/^\[\[(?:[^\]|]+\|)?([^\]]+)\]\]$/, '$1').trim().toLowerCase() === expLow);
	}
	if (typeof raw === 'boolean') {
		return (expLow === 'true' && raw === true) || (expLow === 'false' && raw === false);
	}
	if (typeof raw === 'number') {
		return String(raw).toLowerCase() === expLow;
	}
	if (typeof raw === 'string') {
		return raw.replace(/^\[\[(?:[^\]|]+\|)?([^\]]+)\]\]$/, '$1').trim().toLowerCase() === expLow;
	}
	return false;
}

/** True when the note is favorited via the Space's optional YAML `favoriteProperty` (+ optional `favoriteValue`). */
export function isYamlFavorite(space: SpaceConfig, fields: Record<string, unknown>): boolean {
	const prop = space.features.favoriteProperty?.trim();
	if (!prop) return false;
	return matchesFavoritePropertyValue(fields[prop], space.features.favoriteValue);
}

const pinnedFavSetCache = new WeakMap<SpaceConfig, { ref: string[]; len: number; set: Set<string> }>();

function getPinnedFavoritesSet(space: SpaceConfig): Set<string> | null {
	const arr = space.pinnedFavorites;
	if (!arr?.length) return null;
	const cached = pinnedFavSetCache.get(space);
	if (cached && cached.ref === arr && cached.len === arr.length) return cached.set;
	const set = new Set(arr);
	pinnedFavSetCache.set(space, { ref: arr, len: arr.length, set });
	return set;
}

/**
 * True when the record is favorited either via Curio's zero-YAML `pinnedFavorites`
 * OR via the Space's optional YAML `favoriteProperty`.
 */
export function isRecordFavorite(space: SpaceConfig, rec: Pick<VaultRecord, 'filePath' | 'fields'>): boolean {
	return Boolean(getPinnedFavoritesSet(space)?.has(rec.filePath)) || isYamlFavorite(space, rec.fields);
}

/**
 * Returns all favorited records for a Space: Curio-pinned favorites first (preserving pin order),
 * followed by any additional notes matching `space.features.favoriteProperty`.
 */
export function getSpaceFavorites(space: SpaceConfig, records: VaultRecord[]): VaultRecord[] {
	const byPath = new Map(records.map(r => [r.filePath, r]));
	const seen = new Set<string>();
	const out: VaultRecord[] = [];

	for (const fp of space.pinnedFavorites ?? []) {
		const rec = byPath.get(fp);
		if (rec && !seen.has(rec.filePath)) {
			seen.add(rec.filePath);
			out.push(rec);
		}
	}

	const prop = space.features.favoriteProperty?.trim();
	if (prop) {
		const expVal = space.features.favoriteValue;
		for (const rec of records) {
			if (!seen.has(rec.filePath) && matchesFavoritePropertyValue(rec.fields[prop], expVal)) {
				seen.add(rec.filePath);
				out.push(rec);
			}
		}
	}

	return out;
}
