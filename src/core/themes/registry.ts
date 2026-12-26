import { t } from '../../i18n';
import type { SeasonTheme } from '../../types';
import { ATMOSPHERE_THEMES } from './atmospheres';
import { SEASON_THEMES } from './seasons';
import type { AtmosphereThemeDefinition, AtmosphereThemeGroup } from './types';

const THEME_REGISTRY = new Map<string, AtmosphereThemeDefinition>();

/**
 * Registers (or replaces) an Atmosphere/Seasonal theme definition in the central registry.
 * Insertion order is preserved so Settings -> Appearance renders deterministically.
 */
export function registerAtmosphereTheme(def: AtmosphereThemeDefinition): void {
	THEME_REGISTRY.set(def.id, def);
}

/** Removes all registered theme definitions matching a group (e.g. `'custom'` before re-syncing). */
export function clearAtmosphereThemesByGroup(group: AtmosphereThemeGroup): void {
	for (const [id, def] of THEME_REGISTRY.entries()) {
		if (def.group === group) {
			THEME_REGISTRY.delete(id);
		}
	}
}

/** Looks up a registered theme definition by ID (returns `undefined` for `'default'`, `'auto'`, or unknown IDs). */
export function getAtmosphereTheme(id: string | undefined): AtmosphereThemeDefinition | undefined {
	if (!id) return undefined;
	return THEME_REGISTRY.get(id);
}

/** Lists all registered theme definitions in registration order, optionally filtered by group (`'season' | 'atmosphere' | 'custom'`). */
export function listAtmosphereThemes(group?: AtmosphereThemeGroup): AtmosphereThemeDefinition[] {
	const all = Array.from(THEME_REGISTRY.values());
	return group ? all.filter((def) => def.group === group) : all;
}

/** Validates whether a serialized setting value is a recognized ambient season (`'default'`, `'auto'`, or any registered theme). */
export function isValidAmbientSeason(val: unknown): val is SeasonTheme {
	if (typeof val !== 'string' || !val) return false;
	return val === 'default' || val === 'auto' || THEME_REGISTRY.has(val);
}

/** Resolves a theme's localized display name, falling back to `label` or `id` for custom themes. */
export function resolveThemeLabel(def: AtmosphereThemeDefinition): string {
	if (def.labelKey) return t(def.labelKey);
	return def.label ?? def.id;
}

/** Resolves a theme's localized subtitle, falling back to `subtitle` for custom themes. */
export function resolveThemeSubtitle(def: AtmosphereThemeDefinition): string {
	if (def.subtitleKey) return t(def.subtitleKey);
	return def.subtitle ?? '';
}

// Auto-register all 4 Seasons followed by all 5 Atmospheres in deterministic order.
for (const def of SEASON_THEMES) {
	registerAtmosphereTheme(def);
}
for (const def of ATMOSPHERE_THEMES) {
	registerAtmosphereTheme(def);
}
