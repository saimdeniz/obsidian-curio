import type { PropertyDescriptor, PropertyType } from '../../types';
import { t } from '../../i18n';

/**
 * Single source of truth for Obsidian Bases-style property type icons across all Curio pickers
 * (Properties, Sort, Group, Filter, Widget Builder, Index Metric Modal, Shelves, Calendar & Inspector).
 */
export function getPropertyTypeIcon(desc?: Pick<PropertyDescriptor, 'type' | 'kind'> | { type?: string; kind?: string } | null): string {
	if (!desc) return 'align-left';
	if (desc.kind === 'formula') return 'sigma';
	if (desc.kind === 'file') return 'file-text';
	switch (desc.type) {
		case 'number':  return 'hash';
		case 'date':    return 'calendar';
		case 'boolean': return 'check-square';
		case 'list':    return 'list';
		default:        return 'align-left';
	}
}

/**
 * Type-aware sort/group direction label matching Obsidian Bases ergonomics:
 * - date:    New to old / Old to new
 * - number:  9 → 0 / 0 → 9
 * - boolean: True → False / False → True
 * - text/list: Z → A / A → Z
 */
export function getSortDirectionLabel(type: PropertyType | undefined, dir: 'asc' | 'desc'): string {
	switch (type) {
		case 'date':
			return dir === 'desc' ? t('sort_date_desc') : t('sort_date_asc');
		case 'number':
			return dir === 'desc' ? '9 → 0' : '0 → 9';
		case 'boolean':
			return dir === 'desc' ? t('sort_bool_desc') : t('sort_bool_asc');
		default:
			return dir === 'desc' ? 'Z → A' : 'A → Z';
	}
}
