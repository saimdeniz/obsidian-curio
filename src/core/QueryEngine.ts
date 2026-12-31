import { safeStr } from './utils';
import type {
	FilterGroup,
	FilterRule,
	GroupByConfig,
	SortRule,
	TableSummaryType,
	VaultRecord,
} from '../types';
import { FormulaEngine } from './FormulaEngine';
import { extractDate, formatDateUTC, formatNumberCompact, getIsoWeekdayIndex, toNumber } from './DateUtils';
import { uid } from './utils';

const searchHaystackCache = new WeakMap<VaultRecord, string>();
const naturalCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const titleCollator = new Intl.Collator();

export type RelativeDateToken =
	| 'today'
	| 'last_7_days'
	| 'last_30_days'
	| 'this_month'
	| 'this_year'
	| 'next_30_days';

export interface RelativeDateRange {
	startIso: string;
	endIso: string;
	startTime: number;
	endTime: number;
}

export function parseRelativeDateToken(raw: string): RelativeDateToken | null {
	let s = raw.trim().toLowerCase();
	if (s.startsWith('$')) s = s.slice(1);
	switch (s) {
		case 'today':
		case 'last_7_days':
		case 'last_30_days':
		case 'this_month':
		case 'this_year':
		case 'next_30_days':
			return s;
		default:
			return null;
	}
}

export function resolveRelativeDateRange(token: RelativeDateToken, now: Date = new Date()): RelativeDateRange {
	const y = now.getFullYear();
	const m = now.getMonth();
	const d = now.getDate();

	let startDate: Date;
	let endDate: Date;

	switch (token) {
		case 'today':
			startDate = new Date(Date.UTC(y, m, d));
			endDate = startDate;
			break;
		case 'last_7_days':
			startDate = new Date(Date.UTC(y, m, d - 6));
			endDate = new Date(Date.UTC(y, m, d));
			break;
		case 'last_30_days':
			startDate = new Date(Date.UTC(y, m, d - 29));
			endDate = new Date(Date.UTC(y, m, d));
			break;
		case 'this_month':
			startDate = new Date(Date.UTC(y, m, 1));
			endDate = new Date(Date.UTC(y, m + 1, 0));
			break;
		case 'this_year':
			startDate = new Date(Date.UTC(y, 0, 1));
			endDate = new Date(Date.UTC(y, 11, 31));
			break;
		case 'next_30_days':
			startDate = new Date(Date.UTC(y, m, d));
			endDate = new Date(Date.UTC(y, m, d + 30));
			break;
	}

	return {
		startIso: formatDateUTC(startDate),
		endIso: formatDateUTC(endDate),
		startTime: startDate.getTime(),
		endTime: endDate.getTime(),
	};
}

export interface CompiledFilterRule {
	property: string;
	operator: FilterRule['operator'];
	targetLower: string;
	targetList: string[];
	targetIso: string | null;
	targetDateRange?: { startIso: string; endIso: string } | null;
	targetNum: number;
	targetTime: number;
	targetDay: number;
}

export function isMultiValueOperator(op: FilterRule['operator']): boolean {
	return op === 'contains_any'
		|| op === 'contains_all'
		|| op === 'not_contains_any'
		|| op === 'not_contains_all';
}

export function getFilterRuleValues(rule: FilterRule): string[] {
	if (Array.isArray(rule.values)) {
		return rule.values.map(v => String(v ?? '').trim()).filter(Boolean);
	}
	const single = (rule.value ?? '').trim();
	return single ? [single] : [];
}

interface CompiledFilterGroup {
	logic: 'and' | 'or';
	rules: CompiledFilterRule[];
	groups: CompiledFilterGroup[];
}

interface SortKey {
	empty: boolean;
	num: number;
	dateMs: number;
	str: string | null;
	raw: unknown;
}

const EMPTY_SORT_KEY: SortKey = { empty: true, num: NaN, dateMs: NaN, str: '', raw: undefined };

function buildSortKey(val: unknown): SortKey {
	if (isValueEmpty(val)) return EMPTY_SORT_KEY;
	const num = toNumber(val, NaN);
	let dateMs = NaN;
	if (isNaN(num)) {
		const d = extractDate(val);
		if (d) dateMs = d.getTime();
	} else if (typeof val === 'number' && val > 100000000000) {
		dateMs = num;
	}
	return { empty: false, num, dateMs, str: null, raw: val };
}

function compareSortKeys(ka: SortKey, kb: SortKey): number {
	if (ka.empty && kb.empty) return 0;
	if (ka.empty) return 1;
	if (kb.empty) return -1;

	if (!isNaN(ka.num) && !isNaN(kb.num)) {
		return ka.num - kb.num;
	}
	if (!isNaN(ka.dateMs) && !isNaN(kb.dateMs)) {
		return ka.dateMs - kb.dateMs;
	}
	const sa = ka.str ?? (ka.str = Array.isArray(ka.raw) ? ka.raw.join(', ') : String(ka.raw));
	const sb = kb.str ?? (kb.str = Array.isArray(kb.raw) ? kb.raw.join(', ') : String(kb.raw));
	return naturalCollator.compare(sa, sb);
}

function matchEquality(val: unknown, targetLower: string, targetIso: string | null): boolean {
	if (safeStr(val).trim().toLowerCase() === targetLower) return true;
	if (targetIso !== null) {
		const d = extractDate(val);
		if (d && formatDateUTC(d) === targetIso) return true;
	}
	return false;
}

function matchDateRange(val: unknown, startIso: string, endIso: string): boolean {
	const d = extractDate(val);
	if (!d) return false;
	const iso = formatDateUTC(d);
	return iso >= startIso && iso <= endIso;
}

/** Builds and memoizes a single lowercase searchable string per VaultRecord (<0.5ms across 3k notes). */
export function getRecordSearchHaystack(record: VaultRecord): string {
	let cached = searchHaystackCache.get(record);
	if (cached !== undefined) return cached;
	const parts: string[] = [record.title, record.basename];
	for (const val of Object.values(record.fields)) {
		if (Array.isArray(val)) {
			for (const v of val) {
				if (v !== null && v !== undefined) parts.push(String(v));
			}
		} else if (val !== null && val !== undefined) {
			parts.push(safeStr(val));
		}
	}
	cached = parts.join('\n').toLowerCase();
	searchHaystackCache.set(record, cached);
	return cached;
}

export function isValueEmpty(val: unknown): boolean {
	if (val === undefined || val === null) return true;
	if (typeof val === 'boolean') return false;
	if (typeof val === 'number') return isNaN(val);
	if (typeof val === 'string') return val.trim() === '';
	if (Array.isArray(val)) return val.length === 0 || val.every(v => isValueEmpty(v));
	return false;
}

/**
 * Recursively deep-clones a `FilterGroup` (both `rules` and nested `groups`).
 * Pass `regenerateIds = true` when duplicating saved views/widgets so cloned rules receive fresh IDs.
 */
/** Counts total active filter rules across a group and its nested sub-groups. */
export function countFilterRules(group?: FilterGroup): number {
	if (!group) return 0;
	let total = group.rules.length;
	if (group.groups) {
		for (const sub of group.groups) total += countFilterRules(sub);
	}
	return total;
}

export function cloneFilterGroup(g: FilterGroup, regenerateIds = false): FilterGroup {
	return {
		logic: g.logic,
		rules: g.rules.map(r => ({
			...r,
			...(regenerateIds ? { id: uid('f') } : {}),
			...(r.values ? { values: [...r.values] } : {}),
		})),
		...(g.groups?.length ? { groups: g.groups.map(sub => cloneFilterGroup(sub, regenerateIds)) } : {}),
	};
}

/**
 * Obsidian Bases-compatible query engine:
 * - Global ("All views") + Local ("This view") filters with nested AND/OR groups
 * - Multi-level sorting
 * - Grouping with direction
 * - Column summaries
 */
/** Compares two raw property values with the same empty-last, typed semantics as QueryEngine.sortRecords. */
export function comparePropertyValues(a: unknown, b: unknown, direction: 'asc' | 'desc'): number {
	const ka = buildSortKey(a);
	const kb = buildSortKey(b);
	if (ka.empty && kb.empty) return 0;
	if (ka.empty) return 1;
	if (kb.empty) return -1;
	const cmp = compareSortKeys(ka, kb);
	return direction === 'desc' ? -cmp : cmp;
}

export class QueryEngine {
	static compileRule(rule: FilterRule): CompiledFilterRule {
		let targetLower = '';
		let targetList: string[] = [];
		let targetIso: string | null = null;
		let targetDateRange: { startIso: string; endIso: string } | null = null;
		let targetNum = NaN;
		let targetTime = NaN;
		let targetDay = NaN;

		switch (rule.operator) {
			case 'is':
			case 'is_not': {
				targetLower = rule.value.trim().toLowerCase();
				const relToken = parseRelativeDateToken(rule.value);
				if (relToken) {
					const range = resolveRelativeDateRange(relToken);
					if (relToken === 'today') {
						targetIso = range.startIso;
					} else {
						targetDateRange = { startIso: range.startIso, endIso: range.endIso };
					}
				} else {
					const d = extractDate(rule.value);
					if (d) targetIso = formatDateUTC(d);
				}
				break;
			}
			case 'contains':
			case 'not_contains': {
				targetLower = rule.value.trim().toLowerCase();
				break;
			}
			case 'contains_any':
			case 'contains_all':
			case 'not_contains_any':
			case 'not_contains_all': {
				targetList = getFilterRuleValues(rule).map(v => v.toLowerCase());
				break;
			}
			case 'gt':
			case 'gte':
			case 'lt':
			case 'lte': {
				const relToken = parseRelativeDateToken(rule.value);
				if (relToken) {
					const range = resolveRelativeDateRange(relToken);
					targetTime = (rule.operator === 'lte' || rule.operator === 'gt')
						? range.endTime
						: range.startTime;
				} else {
					targetNum = toNumber(rule.value, NaN);
					const d = extractDate(rule.value);
					if (d) targetTime = d.getTime();
				}
				break;
			}
			case 'weekday': {
				targetDay = Number(rule.value);
				break;
			}
		}

		return {
			property: rule.property,
			operator: rule.operator,
			targetLower,
			targetList,
			targetIso,
			targetDateRange,
			targetNum,
			targetTime,
			targetDay,
		};
	}

	private static compileGroup(group: FilterGroup): CompiledFilterGroup {
		const rules: CompiledFilterRule[] = [];
		for (let i = 0; i < group.rules.length; i++) {
			const r = group.rules[i];
			if (!r.property) continue;
			rules.push(this.compileRule(r));
		}
		const groups: CompiledFilterGroup[] = [];
		if (group.groups) {
			for (let i = 0; i < group.groups.length; i++) {
				groups.push(this.compileGroup(group.groups[i]));
			}
		}
		return { logic: group.logic, rules, groups };
	}

	static matchesCompiledRule(
		record: VaultRecord,
		rule: CompiledFilterRule,
		formulas?: Record<string, string>,
	): boolean {
		if (!rule.property) return true;
		const raw = FormulaEngine.getRecordValue(record, rule.property, formulas);

		switch (rule.operator) {
			case 'empty':
				return isValueEmpty(raw);
			case 'not_empty':
				return !isValueEmpty(raw);
			case 'is': {
				const range = rule.targetDateRange;
				if (range) {
					if (Array.isArray(raw)) {
						for (let i = 0; i < raw.length; i++) {
							if (matchDateRange(raw[i], range.startIso, range.endIso)) return true;
						}
						return false;
					}
					return matchDateRange(raw, range.startIso, range.endIso);
				}
				if (Array.isArray(raw)) {
					for (let i = 0; i < raw.length; i++) {
						if (matchEquality(raw[i], rule.targetLower, rule.targetIso)) return true;
					}
					return false;
				}
				return matchEquality(raw, rule.targetLower, rule.targetIso);
			}
			case 'is_not': {
				const range = rule.targetDateRange;
				if (range) {
					if (Array.isArray(raw)) {
						for (let i = 0; i < raw.length; i++) {
							if (matchDateRange(raw[i], range.startIso, range.endIso)) return false;
						}
						return true;
					}
					return !matchDateRange(raw, range.startIso, range.endIso);
				}
				if (Array.isArray(raw)) {
					for (let i = 0; i < raw.length; i++) {
						if (matchEquality(raw[i], rule.targetLower, rule.targetIso)) return false;
					}
					return true;
				}
				return !matchEquality(raw, rule.targetLower, rule.targetIso);
			}
			case 'contains': {
				if (!rule.targetLower) return true;
				if (Array.isArray(raw)) {
					for (let i = 0; i < raw.length; i++) {
						if (String(raw[i] ?? '').toLowerCase().includes(rule.targetLower)) return true;
					}
					return false;
				}
				return safeStr(raw).toLowerCase().includes(rule.targetLower);
			}
			case 'not_contains': {
				if (!rule.targetLower) return true;
				if (Array.isArray(raw)) {
					for (let i = 0; i < raw.length; i++) {
						if (String(raw[i] ?? '').toLowerCase().includes(rule.targetLower)) return false;
					}
					return true;
				}
				return !safeStr(raw).toLowerCase().includes(rule.targetLower);
			}
			case 'contains_any':
			case 'contains_all':
			case 'not_contains_any':
			case 'not_contains_all': {
				const targets = rule.targetList;
				if (targets.length === 0) return true;
				if (isValueEmpty(raw)) {
					return rule.operator === 'not_contains_any' || rule.operator === 'not_contains_all';
				}
				const isArr = Array.isArray(raw);
				const arrItems = isArr
					? raw.map(v => String(v ?? '').trim().toLowerCase()).filter(Boolean)
					: [];
				const scalarLower = isArr ? '' : safeStr(raw).trim().toLowerCase();
				const matchesOne = (target: string): boolean =>
					isArr
						? arrItems.some(it => it === target)
						: scalarLower === target || scalarLower.includes(target);

				if (rule.operator === 'contains_any') return targets.some(matchesOne);
				if (rule.operator === 'contains_all') return targets.every(matchesOne);
				if (rule.operator === 'not_contains_any') return !targets.some(matchesOne);
				return !targets.every(matchesOne);
			}
			case 'gt':
			case 'gte':
			case 'lt':
			case 'lte': {
				if (!isNaN(rule.targetNum)) {
					const numA = toNumber(raw, NaN);
					if (!isNaN(numA)) {
						if (rule.operator === 'gt') return numA > rule.targetNum;
						if (rule.operator === 'gte') return numA >= rule.targetNum;
						if (rule.operator === 'lt') return numA < rule.targetNum;
						return numA <= rule.targetNum;
					}
				}
				if (!isNaN(rule.targetTime)) {
					const dA = extractDate(raw);
					if (dA) {
						const tA = dA.getTime();
						if (rule.operator === 'gt') return tA > rule.targetTime;
						if (rule.operator === 'gte') return tA >= rule.targetTime;
						if (rule.operator === 'lt') return tA < rule.targetTime;
						return tA <= rule.targetTime;
					}
				}
				return false;
			}
			case 'weekday': {
				if (isNaN(rule.targetDay)) return true;
				const d = extractDate(raw);
				return d ? getIsoWeekdayIndex(d) === rule.targetDay : false;
			}
			default:
				return true;
		}
	}

	private static matchesCompiledGroup(
		record: VaultRecord,
		group: CompiledFilterGroup,
		formulas?: Record<string, string>,
	): boolean {
		const rLen = group.rules.length;
		const gLen = group.groups.length;
		if (rLen === 0 && gLen === 0) return true;

		if (group.logic === 'and') {
			for (let i = 0; i < rLen; i++) {
				if (!this.matchesCompiledRule(record, group.rules[i], formulas)) return false;
			}
			for (let i = 0; i < gLen; i++) {
				if (!this.matchesCompiledGroup(record, group.groups[i], formulas)) return false;
			}
			return true;
		}

		for (let i = 0; i < rLen; i++) {
			if (this.matchesCompiledRule(record, group.rules[i], formulas)) return true;
		}
		for (let i = 0; i < gLen; i++) {
			if (this.matchesCompiledGroup(record, group.groups[i], formulas)) return true;
		}
		return false;
	}

	static matchesRule(
		record: VaultRecord,
		rule: FilterRule,
		formulas?: Record<string, string>,
	): boolean {
		if (!rule.property) return true;
		return this.matchesCompiledRule(record, this.compileRule(rule), formulas);
	}

	static matchesGroup(
		record: VaultRecord,
		group?: FilterGroup,
		formulas?: Record<string, string>,
	): boolean {
		if (!group) return true;
		return this.matchesCompiledGroup(record, this.compileGroup(group), formulas);
	}

	static filterRecords(
		records: VaultRecord[],
		params: {
			globalFilters?: FilterGroup;
			viewFilters?: FilterGroup;
			search?: string;
			formulas?: Record<string, string>;
		},
	): VaultRecord[] {
		const { globalFilters, viewFilters, search, formulas } = params;
		const q = (search ?? '').trim().toLowerCase();
		const compiledGlobal = globalFilters ? this.compileGroup(globalFilters) : undefined;
		const compiledView = viewFilters ? this.compileGroup(viewFilters) : undefined;

		if (!compiledGlobal && !compiledView && !q) {
			return [...records];
		}

		const out: VaultRecord[] = [];
		for (let i = 0; i < records.length; i++) {
			const r = records[i];
			if (compiledGlobal && !this.matchesCompiledGroup(r, compiledGlobal, formulas)) continue;
			if (compiledView && !this.matchesCompiledGroup(r, compiledView, formulas)) continue;
			if (q && !getRecordSearchHaystack(r).includes(q)) continue;
			out.push(r);
		}
		return out;
	}

	static sortRecords(
		records: VaultRecord[],
		sorts: SortRule[],
		formulas?: Record<string, string>,
	): VaultRecord[] {
		if (!sorts.length) return [...records];

		const activeSorts = sorts.filter(r => Boolean(r.property));
		if (activeSorts.length === 0) {
			return [...records].sort((a, b) =>
				naturalCollator.compare(a.title, b.title) || naturalCollator.compare(a.filePath, b.filePath),
			);
		}

		// Fast path for single-level sort (most common): avoid per-record key array allocation
		if (activeSorts.length === 1) {
			const rule = activeSorts[0];
			const dir = rule.direction === 'desc' ? -1 : 1;
			const prop = rule.property;
			const decorated = new Array<{ rec: VaultRecord; key: SortKey }>(records.length);
			for (let i = 0; i < records.length; i++) {
				const rec = records[i];
				decorated[i] = { rec, key: buildSortKey(FormulaEngine.getRecordValue(rec, prop, formulas)) };
			}
			decorated.sort((a, b) => {
				if (a.key.empty && b.key.empty) return titleCollator.compare(a.rec.title, b.rec.title);
				if (a.key.empty) return 1;
				if (b.key.empty) return -1;
				const cmp = compareSortKeys(a.key, b.key);
				if (cmp !== 0) return dir * cmp;
				return titleCollator.compare(a.rec.title, b.rec.title);
			});
			const out = new Array<VaultRecord>(decorated.length);
			for (let i = 0; i < decorated.length; i++) out[i] = decorated[i].rec;
			return out;
		}

		// Multi-level Schwartzian transform: compute sort keys once per record O(N * K)
		const kCount = activeSorts.length;
		const dirs = activeSorts.map(r => (r.direction === 'desc' ? -1 : 1));
		const decorated = new Array<{ rec: VaultRecord; keys: SortKey[] }>(records.length);
		for (let i = 0; i < records.length; i++) {
			const rec = records[i];
			const keys = new Array<SortKey>(kCount);
			for (let k = 0; k < kCount; k++) {
				keys[k] = buildSortKey(FormulaEngine.getRecordValue(rec, activeSorts[k].property, formulas));
			}
			decorated[i] = { rec, keys };
		}

		decorated.sort((a, b) => {
			for (let k = 0; k < kCount; k++) {
				const ka = a.keys[k];
				const kb = b.keys[k];
				if (ka.empty && kb.empty) continue;
				if (ka.empty) return 1;
				if (kb.empty) return -1;
				const cmp = compareSortKeys(ka, kb);
				if (cmp !== 0) return dirs[k] * cmp;
			}
			return titleCollator.compare(a.rec.title, b.rec.title);
		});

		const out = new Array<VaultRecord>(decorated.length);
		for (let i = 0; i < decorated.length; i++) out[i] = decorated[i].rec;
		return out;
	}

	static groupRecords(
		records: VaultRecord[],
		groupBy: GroupByConfig | undefined,
		emptyLabel: string,
		formulas?: Record<string, string>,
	): { key: string; records: VaultRecord[] }[] {
		if (!groupBy || !groupBy.property) {
			return [{ key: '', records }];
		}

		const map = new Map<string, VaultRecord[]>();
		for (const r of records) {
			const raw = FormulaEngine.getRecordValue(r, groupBy.property, formulas);
			let groupKey = emptyLabel;
			if (!isValueEmpty(raw)) {
				const rawStr = Array.isArray(raw) ? String(raw[0] ?? '') : String(raw);
				const normalized = rawStr.normalize('NFC').replace(/\s+/g, ' ').trim();
				groupKey = normalized || emptyLabel;
			}
			const list = map.get(groupKey) ?? [];
			list.push(r);
			map.set(groupKey, list);
		}

		const entries = [...map.entries()].sort(([a], [b]) => {
			if (a === emptyLabel) return 1;
			if (b === emptyLabel) return -1;
			const na = toNumber(a, NaN);
			const nb = toNumber(b, NaN);
			const cmp = !isNaN(na) && !isNaN(nb)
				? na - nb
				: naturalCollator.compare(a, b);
			return groupBy.direction === 'desc' ? -cmp : cmp;
		});

		return entries.map(([key, recs]) => ({ key, records: recs }));
	}

	/**
	 * Paginates already-grouped records strictly in group order so a group's items remain contiguous
	 * across pages instead of scattering randomly when the base sort order differs from the group key.
	 */
	static paginateGroupedRecords(
		groups: { key: string; records: VaultRecord[] }[],
		page: number,
		pageSize: number,
	): {
		groups: { key: string; records: VaultRecord[]; totalInGroup: number }[];
		totalItems: number;
		totalPages: number;
		clampedPage: number;
	} {
		const safeSize = Math.max(1, Math.floor(pageSize));
		let totalItems = 0;
		for (const g of groups) totalItems += g.records.length;
		const totalPages = Math.max(1, Math.ceil(totalItems / safeSize));
		const clampedPage = Math.max(1, Math.min(Math.floor(page), totalPages));
		const rangeStart = (clampedPage - 1) * safeSize;
		const rangeEnd = rangeStart + safeSize;

		const out: { key: string; records: VaultRecord[]; totalInGroup: number }[] = [];
		let cursor = 0;
		for (const g of groups) {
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
		}
		return { groups: out, totalItems, totalPages, clampedPage };
	}

	static computeSummary(
		records: VaultRecord[],
		property: string,
		summaryType: TableSummaryType,
		formulas?: Record<string, string>,
	): string {
		if (summaryType === 'none') return '';
		if (summaryType === 'count') return String(records.length);

		if (summaryType === 'filled' || summaryType === 'empty') {
			let count = 0;
			for (let i = 0; i < records.length; i++) {
				const empty = isValueEmpty(FormulaEngine.getRecordValue(records[i], property, formulas));
				if (summaryType === 'empty' ? empty : !empty) count++;
			}
			return String(count);
		}

		let count = 0;
		let sum = 0;
		let min = Infinity;
		let max = -Infinity;
		for (let i = 0; i < records.length; i++) {
			const n = toNumber(FormulaEngine.getRecordValue(records[i], property, formulas), NaN);
			if (isNaN(n)) continue;
			count++;
			sum += n;
			if (n < min) min = n;
			if (n > max) max = n;
		}
		if (count === 0) return '—';
		switch (summaryType) {
			case 'sum': return formatNumberCompact(sum, 1);
			case 'avg': return formatNumberCompact(sum / count, 2);
			case 'min': return formatNumberCompact(min, 1);
			case 'max': return formatNumberCompact(max, 1);
			default: return '';
		}
	}
}
