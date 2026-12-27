import type { GroupByConfig, SpaceConfig, VaultRecord } from '../../types';
import { FormulaEngine } from '../../core/FormulaEngine';
import { isValueEmpty } from '../../core/QueryEngine';
import { toNumber } from '../../core/DateUtils';
import { safeStr, stripWikilinkSyntax } from '../../core/utils';
import { t } from '../../i18n';

const naturalCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export interface SubGroupedRecordsBucket {
	/** Parent primary group key. */
	key: string;
	/** Secondary sub-group key. */
	subKey: string;
	records: VaultRecord[];
	totalInSubGroup?: number;
}

export interface GroupedRecordsBucket {
	key: string;
	records: VaultRecord[];
	totalInGroup?: number;
	subGroups?: SubGroupedRecordsBucket[];
}

export function makePrimaryGroupKey(viewId: string, property: string, groupKey: string): string {
	return `${viewId}|${property}|${groupKey}`;
}

export function makeSubGroupKey(
	viewId: string,
	property: string,
	groupKey: string,
	subProperty: string,
	subKey: string,
): string {
	return `${viewId}|${property}|${groupKey}::${subProperty}|${subKey}`;
}

function normalizeGroupToken(raw: unknown, stripWikilink: boolean): string {
	const rawStr = stripWikilink ? stripWikilinkSyntax(safeStr(raw)) : safeStr(raw);
	return rawStr.normalize('NFC').replace(/\s+/g, ' ').trim();
}

function extractRecordGroupKeys(
	record: VaultRecord,
	property: string,
	splitList: boolean,
	emptyLabel: string,
	formulas?: Record<string, string>,
): string[] {
	const raw = FormulaEngine.getRecordValue(record, property, formulas);

	if (splitList && Array.isArray(raw)) {
		const seen = new Set<string>();
		const keys: string[] = [];
		for (let i = 0; i < raw.length; i++) {
			const el: unknown = raw[i];
			if (isValueEmpty(el)) continue;
			const token = normalizeGroupToken(el, true);
			if (!token || seen.has(token)) continue;
			seen.add(token);
			keys.push(token);
		}
		return keys.length > 0 ? keys : [emptyLabel];
	}

	if (isValueEmpty(raw)) return [emptyLabel];
	const single: unknown = Array.isArray(raw) ? raw[0] : raw;
	const normalized = normalizeGroupToken(single, false);
	return [normalized || emptyLabel];
}

function compareGroupKeys(
	a: string,
	b: string,
	direction: 'asc' | 'desc',
	emptyLabel: string,
): number {
	if (a === emptyLabel && b === emptyLabel) return 0;
	if (a === emptyLabel) return 1;
	if (b === emptyLabel) return -1;
	const na = toNumber(a, NaN);
	const nb = toNumber(b, NaN);
	const cmp = !isNaN(na) && !isNaN(nb)
		? na - nb
		: naturalCollator.compare(a, b);
	return direction === 'desc' ? -cmp : cmp;
}

function partitionByProperty(
	records: VaultRecord[],
	property: string,
	direction: 'asc' | 'desc',
	splitList: boolean,
	emptyLabel: string,
	formulas?: Record<string, string>,
): [string, VaultRecord[]][] {
	const map = new Map<string, VaultRecord[]>();
	for (let i = 0; i < records.length; i++) {
		const rec = records[i];
		const keys = extractRecordGroupKeys(rec, property, splitList, emptyLabel, formulas);
		for (let k = 0; k < keys.length; k++) {
			const grpKey = keys[k];
			let bucket = map.get(grpKey);
			if (!bucket) {
				bucket = [];
				map.set(grpKey, bucket);
			}
			bucket.push(rec);
		}
	}

	return [...map.entries()].sort(([a], [b]) => compareGroupKeys(a, b, direction, emptyLabel));
}

/**
 * Partitions a primary group's records into sorted secondary sub-groups when `subProperty` is active.
 */
export function buildSubGroupsForBucket(
	records: VaultRecord[],
	primaryKey: string,
	groupBy: GroupByConfig,
	space?: Pick<SpaceConfig, 'formulas'> | null,
	emptyLabel: string = t('base_empty_group'),
): SubGroupedRecordsBucket[] | undefined {
	const subProp = groupBy.subProperty?.trim();
	if (!subProp || subProp === groupBy.property) return undefined;
	const subDir: 'asc' | 'desc' = groupBy.subDirection ?? 'asc';
	const splitList = Boolean(groupBy.splitList);
	const subEntries = partitionByProperty(records, subProp, subDir, splitList, emptyLabel, space?.formulas);
	return subEntries.map(([subKey, subRecs]) => ({
		key: primaryKey,
		subKey,
		records: subRecs,
	}));
}

/**
 * Shared single-source-of-truth Library grouping engine supporting:
 * - Standard single-bucket grouping (100% backward compatible with QueryEngine.groupRecords)
 * - Exploded multi-value list grouping (`splitList: true`) with per-record deduplication
 * - 2-level nested secondary sub-grouping (`subProperty`, `subDirection`)
 */
export function buildGroupedRecords(
	records: VaultRecord[],
	groupBy: GroupByConfig | undefined,
	space?: Pick<SpaceConfig, 'formulas'> | null,
	emptyLabel: string = t('base_empty_group'),
): GroupedRecordsBucket[] {
	if (!groupBy || !groupBy.property) {
		return [{ key: '', records }];
	}

	const splitList = Boolean(groupBy.splitList);
	const formulas = space?.formulas;
	const primaryEntries = partitionByProperty(
		records,
		groupBy.property,
		groupBy.direction ?? 'asc',
		splitList,
		emptyLabel,
		formulas,
	);

	const subProp = groupBy.subProperty?.trim();
	const hasSubGroup = Boolean(subProp && subProp !== groupBy.property);
	const subDir: 'asc' | 'desc' = groupBy.subDirection ?? 'asc';

	return primaryEntries.map(([key, recs]) => {
		if (!hasSubGroup || !subProp) {
			return { key, records: recs };
		}
		const subEntries = partitionByProperty(recs, subProp, subDir, splitList, emptyLabel, formulas);
		const subGroups: SubGroupedRecordsBucket[] = subEntries.map(([subKey, subRecs]) => ({
			key,
			subKey,
			records: subRecs,
		}));
		return { key, records: recs, subGroups };
	});
}

/**
 * Paginates structured 1-level or 2-level grouped records in display order while preserving
 * `totalInGroup` and `subGroups` (with `totalInSubGroup`) across page boundaries.
 */
export function paginateGroupedRecordsBuckets(
	groups: GroupedRecordsBucket[],
	page: number,
	pageSize: number,
): {
	groups: GroupedRecordsBucket[];
	totalItems: number;
	totalPages: number;
	clampedPage: number;
} {
	const safeSize = Math.max(1, Math.floor(pageSize));
	const groupVisualCount = (g: GroupedRecordsBucket): number => {
		if (!g.subGroups?.length) return g.records.length;
		let sum = 0;
		for (let i = 0; i < g.subGroups.length; i++) sum += g.subGroups[i].records.length;
		return sum;
	};

	let totalItems = 0;
	for (let i = 0; i < groups.length; i++) totalItems += groupVisualCount(groups[i]);

	const totalPages = Math.max(1, Math.ceil(totalItems / safeSize));
	const clampedPage = Math.max(1, Math.min(Math.floor(page), totalPages));
	const rangeStart = (clampedPage - 1) * safeSize;
	const rangeEnd = rangeStart + safeSize;

	const out: GroupedRecordsBucket[] = [];
	let cursor = 0;

	for (let i = 0; i < groups.length; i++) {
		const g = groups[i];
		if (!g.subGroups?.length) {
			const gLen = g.records.length;
			const gStart = cursor;
			const gEnd = cursor + gLen;
			cursor = gEnd;
			if (gEnd <= rangeStart) continue;
			if (gStart >= rangeEnd) break;
			const sliceFrom = Math.max(0, rangeStart - gStart);
			const sliceTo = Math.min(gLen, rangeEnd - gStart);
			if (sliceTo > sliceFrom) {
				out.push({
					key: g.key,
					records: g.records.slice(sliceFrom, sliceTo),
					totalInGroup: gLen,
				});
			}
			continue;
		}

		const gVisualLen = groupVisualCount(g);
		const gStart = cursor;
		const gEnd = cursor + gVisualLen;
		if (gEnd <= rangeStart) {
			cursor = gEnd;
			continue;
		}
		if (gStart >= rangeEnd) break;

		const slicedSubs: SubGroupedRecordsBucket[] = [];
		const slicedRecs: VaultRecord[] = [];
		for (let s = 0; s < g.subGroups.length; s++) {
			const sub = g.subGroups[s];
			const sLen = sub.records.length;
			const sStart = cursor;
			const sEnd = cursor + sLen;
			cursor = sEnd;
			if (sEnd <= rangeStart) continue;
			if (sStart >= rangeEnd) break;
			const sFrom = Math.max(0, rangeStart - sStart);
			const sTo = Math.min(sLen, rangeEnd - sStart);
			if (sTo > sFrom) {
				const slice = sub.records.slice(sFrom, sTo);
				slicedSubs.push({
					key: g.key,
					subKey: sub.subKey,
					records: slice,
					totalInSubGroup: sLen,
				});
				for (let k = 0; k < slice.length; k++) slicedRecs.push(slice[k]);
			}
		}

		if (slicedSubs.length > 0) {
			out.push({
				key: g.key,
				records: slicedRecs,
				totalInGroup: gVisualLen,
				subGroups: slicedSubs,
			});
		}
	}

	return { groups: out, totalItems, totalPages, clampedPage };
}
