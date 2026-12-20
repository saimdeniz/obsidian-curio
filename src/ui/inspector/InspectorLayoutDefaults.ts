import type {
	InspectorSectionConfig,
	PropertyDescriptor,
	SpaceConfig,
	VaultRecord,
} from '../../types';
import { safeStr } from '../../core/utils';
import { resolveHiddenFields, resolvePropertyType } from './InspectorFieldOrganizer';
import { t } from '../../i18n';

/** Checks whether a raw YAML field value is visually empty for Hide-Empty reading mode. */
export function isInspectorValueEmpty(val: unknown): boolean {
	if (val === null || val === undefined) return true;
	if (typeof val === 'boolean') return false;
	if (typeof val === 'number') return !Number.isFinite(val);
	if (Array.isArray(val)) return val.every(v => safeStr(v).trim() === '');
	return safeStr(val).trim() === '';
}

/**
 * Generates clean, zero-hardcoded, non-overlapping default Studio View sections
 * purely from the Space's discovered schema, cardinality, roles, and pinned readouts.
 */
export function buildDefaultInspectorSections(
	space: SpaceConfig,
	schema: PropertyDescriptor[],
	valuePool: Map<string, string[]>,
	rec: VaultRecord,
): InspectorSectionConfig[] {
	const schemaMap = new Map<string, PropertyDescriptor>(schema.map(p => [p.key, p]));
	const excludeNotesProp = space.features.notesProperty?.trim();
	const ratingKey = space.features.diaryRatingField;

	const allKeys = new Set<string>([
		...Object.keys(rec.fields),
		...schema.filter(p => p.kind === 'note').map(p => p.key),
	]);
	const hiddenSet = resolveHiddenFields(space, allKeys);

	const visibleKeys: string[] = [];
	const seen = new Set<string>();
	const orderedKeys = [...Object.keys(rec.fields), ...schema.filter(p => p.kind === 'note').map(p => p.key)];

	for (const k of orderedKeys) {
		if (seen.has(k)) continue;
		seen.add(k);
		if (k === 'title' || k === excludeNotesProp || k === space.roles.coverImage || k === ratingKey) continue;
		if (hiddenSet.has(k)) continue;
		visibleKeys.push(k);
	}

	const used = new Set<string>();
	const sections: InspectorSectionConfig[] = [];

	// 1. Status & Access (action_bar): low-cardinality select fields + booleans
	const selectCandidates: string[] = [];
	const boolFields: string[] = [];
	for (const k of visibleKeys) {
		const pType = resolvePropertyType(rec.fields[k], schemaMap.get(k));
		if (pType === 'boolean') {
			boolFields.push(k);
			continue;
		}
		if (pType === 'text' || pType === 'list') {
			const pool = valuePool.get(k) ?? [];
			const isShortLowCard =
				pool.length >= 1 &&
				pool.length <= 12 &&
				pool.every(v => v.length <= 24 && !/^https?:\/\//i.test(v) && !v.startsWith('[['));
			const recVal = rec.fields[k];
			const isSingleVal = !Array.isArray(recVal) || recVal.length <= 1;
			if (isShortLowCard && isSingleVal && selectCandidates.length < 3) {
				selectCandidates.push(k);
			}
		}
	}
	const actionFields = [...selectCandidates, ...boolFields.slice(0, 4)];
	if (actionFields.length > 0) {
		actionFields.forEach(k => used.add(k));
		sections.push({
			id: 'sec-status',
			title: t('insp_sec_status_access'),
			style: 'action_bar',
			fields: actionFields,
		});
	}

	// 2. Time & Scores (stats_strip): seeded from pinned readouts OR formatted/numeric fields (zero duplication!)
	const statsFields: string[] = [];
	const pinnedReadouts = space.inspectorPinnedReadouts ?? [];
	for (const k of pinnedReadouts) {
		if (!k || used.has(k)) continue;
		statsFields.push(k);
		used.add(k);
		if (statsFields.length >= 4) break;
	}
	if (statsFields.length < 4) {
		const numCandidates = visibleKeys.filter(k => {
			if (used.has(k)) return false;
			return resolvePropertyType(rec.fields[k], schemaMap.get(k)) === 'number';
		});
		// Prioritize formatted numeric fields (e.g. duration_min) first
		numCandidates.sort((a, b) => {
			const fa = space.propertyFormats?.[a] ? 0 : 1;
			const fb = space.propertyFormats?.[b] ? 0 : 1;
			return fa - fb;
		});
		for (const k of numCandidates) {
			statsFields.push(k);
			used.add(k);
			if (statsFields.length >= 4) break;
		}
	}
	if (statsFields.length > 0) {
		sections.push({
			id: 'sec-stats',
			title: t('insp_sec_metrics'),
			style: 'stats_strip',
			fields: statsFields,
		});
	}

	// 3. Timeline (dates_strip): all remaining date fields (roles first)
	const roleDates = [
		space.roles.primaryDate,
		space.features.diaryStartDate,
		space.features.diaryEndDate,
		space.roles.rangeStartDate,
	].filter((k): k is string => Boolean(k));
	const dateFields: string[] = [];
	for (const k of [...roleDates, ...visibleKeys]) {
		if (used.has(k) || dateFields.includes(k)) continue;
		if (resolvePropertyType(rec.fields[k], schemaMap.get(k)) === 'date') {
			dateFields.push(k);
			used.add(k);
		}
	}
	if (dateFields.length > 0) {
		sections.push({
			id: 'sec-timeline',
			title: t('insp_st_dates'),
			style: 'dates_strip',
			fields: dateFields,
		});
	}

	// 4. Classification (tag_rows): remaining list fields
	const listFields = visibleKeys.filter(k => {
		if (used.has(k)) return false;
		return resolvePropertyType(rec.fields[k], schemaMap.get(k)) === 'list';
	});
	if (listFields.length > 0) {
		listFields.forEach(k => used.add(k));
		sections.push({
			id: 'sec-tags',
			title: t('insp_sec_classification'),
			style: 'tag_rows',
			fields: listFields,
		});
	}

	// 5. Details (meta_grid): remaining visible text/number/boolean fields
	const detailFields = visibleKeys.filter(k => !used.has(k));
	if (detailFields.length > 0) {
		sections.push({
			id: 'sec-details',
			title: t('insp_details'),
			style: 'meta_grid',
			fields: detailFields,
		});
	}

	return sections;
}

/** Returns user-customized sections when saved on the Space, or auto-seeds clean defaults. */
export function resolveInspectorSections(
	space: SpaceConfig,
	schema: PropertyDescriptor[],
	valuePool: Map<string, string[]>,
	rec: VaultRecord,
): InspectorSectionConfig[] {
	if (Array.isArray(space.inspectorSections) && space.inspectorSections.length > 0) {
		return space.inspectorSections;
	}
	return buildDefaultInspectorSections(space, schema, valuePool, rec);
}
