import type { PropertyDescriptor, PropertyType, SortRule, SpaceConfig, VaultRecord } from '../../types';
import { FormulaEngine } from '../../core/FormulaEngine';
import { daysBetweenInclusive, extractDate, formatDateUTC, toNumber } from '../../core/DateUtils';
import { safeStr } from '../../core/utils';
import { comparePropertyValues, isValueEmpty } from '../../core/QueryEngine';
import { normalizeToFiveStars } from '../../core/RatingUtils';

export type DiaryTimelineMode = 'completed' | 'started' | 'both';
export type DiarySortMode =
	| 'date-desc'
	| 'date-asc'
	| 'rating-desc'
	| 'rating-asc'
	| `col:${string}:asc`
	| `col:${string}:desc`;

const diaryNaturalCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

function parseColumnSortMode(sort: DiarySortMode): { key: string; dir: 'asc' | 'desc' } | null {
	if (!sort.startsWith('col:')) return null;
	const lastColon = sort.lastIndexOf(':');
	if (lastColon <= 4) return null;
	const dir = sort.slice(lastColon + 1);
	if (dir !== 'asc' && dir !== 'desc') return null;
	return { key: sort.slice(4, lastColon), dir };
}

function compareDiaryColumnValues(aRaw: unknown, bRaw: unknown, colType: PropertyType, dir: 'asc' | 'desc'): number {
	const aEmpty = isValueEmpty(aRaw);
	const bEmpty = isValueEmpty(bRaw);
	if (aEmpty && bEmpty) return 0;
	if (aEmpty) return 1;
	if (bEmpty) return -1;

	const mul = dir === 'asc' ? 1 : -1;
	if (colType === 'boolean') {
		const ab = aRaw === true || String(aRaw).trim().toLowerCase() === 'true' ? 1 : 0;
		const bb = bRaw === true || String(bRaw).trim().toLowerCase() === 'true' ? 1 : 0;
		// Standard boolean ascending: true first (matches QueryEngine / Bases convention)
		return (bb - ab) * mul;
	}
	if (colType === 'number') {
		const an = toNumber(aRaw);
		const bn = toNumber(bRaw);
		const aOk = Number.isFinite(an);
		const bOk = Number.isFinite(bn);
		if (!aOk && !bOk) return 0;
		if (!aOk) return 1;
		if (!bOk) return -1;
		return (an - bn) * mul;
	}
	if (colType === 'date') {
		const ad = extractDate(aRaw)?.getTime() ?? NaN;
		const bd = extractDate(bRaw)?.getTime() ?? NaN;
		const aOk = Number.isFinite(ad);
		const bOk = Number.isFinite(bd);
		if (!aOk && !bOk) return 0;
		if (!aOk) return 1;
		if (!bOk) return -1;
		return (ad - bd) * mul;
	}
	const as = Array.isArray(aRaw) ? aRaw.map(v => safeStr(v)).join(', ') : safeStr(aRaw);
	const bs = Array.isArray(bRaw) ? bRaw.map(v => safeStr(v)).join(', ') : safeStr(bRaw);
	return diaryNaturalCollator.compare(as, bs) * mul;
}

export interface DiaryColumnMeta {
	key: string;
	type: PropertyType;
}

export const MAX_DIARY_COLUMNS = 4;

export interface ParsedDiaryRecord {
	rec: VaultRecord;
	start: Date | null;
	end: Date | null;
	durationDays: number | null;
	ratingRaw: number | null;
	ratingStars: number | null;
	haystack: string;
	colRawValues: unknown[];
	isInProgress: boolean;
}

export interface DiaryEventRow {
	rec: VaultRecord;
	anchorDate: Date;
	start: Date | null;
	end: Date | null;
	durationDays: number | null;
	ratingRaw: number | null;
	ratingStars: number | null;
	kind: 'entry' | 'start' | 'end';
	colRawValues: unknown[];
	haystack: string;
}

function readFastValue(rec: VaultRecord, key: string, formulas: Record<string, string>): unknown {
	if (key.startsWith('file.')) return rec.fileFields[key];
	if (key.startsWith('formula.')) return FormulaEngine.getRecordValue(rec, key, formulas);
	return rec.fields[key];
}

function matchesInProgressProperty(raw: unknown, expected: string): boolean {
	if (raw === null || raw === undefined) return false;
	const want = expected.trim().toLowerCase();
	if (!want) {
		if (typeof raw === 'boolean') return raw;
		if (typeof raw === 'number') return raw > 0;
		if (Array.isArray(raw)) return raw.length > 0;
		const s = safeStr(raw).trim().toLowerCase();
		return s.length > 0 && s !== 'false' && s !== '0' && s !== 'no';
	}
	if (Array.isArray(raw)) {
		return raw.some(v => safeStr(v).trim().toLowerCase() === want);
	}
	return safeStr(raw).trim().toLowerCase() === want;
}

/** Human-readable transparent summary of which rule populates History's "In Progress" band. */
export function resolveDiaryInProgressRuleLabel(space: SpaceConfig, startKey?: string): string {
	if (space.features.diaryInProgressMode === 'property' && space.features.diaryInProgressField) {
		const val = space.features.diaryInProgressValue?.trim();
		return val ? `${space.features.diaryInProgressField} = ${val}` : space.features.diaryInProgressField;
	}
	return startKey ? `${startKey} → …` : '—';
}

/**
 * Pure, testable single-pass History/Diary parser & event-stream builder (zero DOM).
 * Memoized by caller so search, year, month, sort, and mode switches never re-parse vault dates.
 */
export function parseDiaryRecords(
	space: SpaceConfig,
	records: VaultRecord[],
	schema: PropertyDescriptor[],
	startKey?: string,
	endKey?: string,
): { parsed: ParsedDiaryRecord[]; columns: DiaryColumnMeta[] } {
	const schemaMap = new Map<string, PropertyDescriptor>(schema.map(p => [p.key, p]));
	const ratingKey = space.features.diaryRatingField;
	const ratingScale = space.features.diaryRatingScale ?? 10;
	const hasExplicitCols = Array.isArray(space.features.diaryDisplayFields);
	const userCols = (space.features.diaryDisplayFields ?? [])
		.filter(k => k !== ratingKey)
		.slice(0, MAX_DIARY_COLUMNS);

	const resolvedKeys = hasExplicitCols
		? userCols
		: schema
			.filter(p =>
				p.kind === 'note' &&
				p.key !== startKey &&
				p.key !== endKey &&
				p.key !== ratingKey &&
				p.key !== space.roles.coverImage &&
				p.key !== 'title' &&
				!/title|url|image|source|id$/i.test(p.key) &&
				(p.type === 'number' || p.type === 'boolean'),
			)
			.slice(0, 2)
			.map(p => p.key);

	const columns: DiaryColumnMeta[] = resolvedKeys.map(k => ({
		key: k,
		type: schemaMap.get(k)?.type ?? 'text',
	}));

	const usePropInProg = space.features.diaryInProgressMode === 'property' && Boolean(space.features.diaryInProgressField);
	const inProgField = space.features.diaryInProgressField ?? '';
	const inProgValue = space.features.diaryInProgressValue ?? '';

	const parsed: ParsedDiaryRecord[] = [];
	for (const rec of records) {
		const dStart = startKey ? extractDate(readFastValue(rec, startKey, space.formulas)) : null;
		const dEnd = endKey ? extractDate(readFastValue(rec, endKey, space.formulas)) : null;
		const isInProgress = usePropInProg
			? matchesInProgressProperty(readFastValue(rec, inProgField, space.formulas), inProgValue)
			: Boolean(dStart && !dEnd);
		if (!dStart && !dEnd && !isInProgress) continue;

		const durationDays = dStart && dEnd ? daysBetweenInclusive(dStart, dEnd) : null;
		const rawScoreNum = ratingKey ? toNumber(readFastValue(rec, ratingKey, space.formulas)) : NaN;
		const rawScore = Number.isFinite(rawScoreNum) ? rawScoreNum : null;
		const ratingStars = rawScore !== null ? normalizeToFiveStars(rawScore, ratingScale) : null;

		const colRawValues: unknown[] = [];
		const hayParts: string[] = [rec.title];

		for (const col of columns) {
			const raw = readFastValue(rec, col.key, space.formulas);
			colRawValues.push(raw);
			if (!isValueEmpty(raw)) {
				hayParts.push(Array.isArray(raw) ? raw.join(' ') : String(raw));
			}
		}

		parsed.push({
			rec,
			start: dStart,
			end: dEnd,
			durationDays,
			ratingRaw: rawScore,
			ratingStars,
			haystack: hayParts.join(' ').toLowerCase(),
			colRawValues,
			isInProgress,
		});
	}

	return { parsed, columns };
}

/** Projects parsed History records into sorted In Progress list + chronological/rating/multi-rule Event Stream. */
export function buildDiaryEventStream(
	parsed: ParsedDiaryRecord[],
	mode: DiaryTimelineMode,
	sort: DiarySortMode = 'date-desc',
	columns: DiaryColumnMeta[] = [],
	sortRules?: SortRule[],
	formulas?: Record<string, string>,
): { inProgress: ParsedDiaryRecord[]; events: DiaryEventRow[]; yearCounts: Map<number, number> } {
	const inProgress: ParsedDiaryRecord[] = [];
	const events: DiaryEventRow[] = [];

	for (const p of parsed) {
		if (p.isInProgress) inProgress.push(p);

		if (mode === 'completed') {
			if (p.end) {
				events.push({
					rec: p.rec,
					anchorDate: p.end,
					start: p.start,
					end: p.end,
					durationDays: p.durationDays,
					ratingRaw: p.ratingRaw,
					ratingStars: p.ratingStars,
					kind: 'entry',
					colRawValues: p.colRawValues,
					haystack: p.haystack,
				});
			}
		} else if (mode === 'started') {
			if (p.start) {
				events.push({
					rec: p.rec,
					anchorDate: p.start,
					start: p.start,
					end: p.end,
					durationDays: p.durationDays,
					ratingRaw: p.ratingRaw,
					ratingStars: p.ratingStars,
					kind: 'start',
					colRawValues: p.colRawValues,
					haystack: p.haystack,
				});
			}
		} else {
			if (p.end) {
				events.push({
					rec: p.rec,
					anchorDate: p.end,
					start: p.start,
					end: p.end,
					durationDays: p.durationDays,
					ratingRaw: p.ratingRaw,
					ratingStars: p.ratingStars,
					kind: 'end',
					colRawValues: p.colRawValues,
					haystack: p.haystack,
				});
			}
			if (p.start && (!p.end || formatDateUTC(p.start) !== formatDateUTC(p.end))) {
				events.push({
					rec: p.rec,
					anchorDate: p.start,
					start: p.start,
					end: p.end,
					durationDays: p.durationDays,
					ratingRaw: p.ratingRaw,
					ratingStars: p.ratingStars,
					kind: 'start',
					colRawValues: p.colRawValues,
					haystack: p.haystack,
				});
			}
		}
	}

	inProgress.sort((a, b) => (b.start?.getTime() ?? 0) - (a.start?.getTime() ?? 0));

	const activeSortRules = (sortRules ?? []).filter(r => Boolean(r.property));
	const colSort = parseColumnSortMode(sort);
	if (activeSortRules.length > 0) {
		events.sort((a, b) => {
			for (const rule of activeSortRules) {
				const av = FormulaEngine.getRecordValue(a.rec, rule.property, formulas);
				const bv = FormulaEngine.getRecordValue(b.rec, rule.property, formulas);
				const cmp = comparePropertyValues(av, bv, rule.direction);
				if (cmp !== 0) return cmp;
			}
			return b.anchorDate.getTime() - a.anchorDate.getTime();
		});
	} else if (colSort) {
		const colIdx = columns.findIndex(c => c.key === colSort.key);
		if (colIdx >= 0) {
			const colType = columns[colIdx].type;
			events.sort((a, b) => {
				const cmp = compareDiaryColumnValues(a.colRawValues[colIdx], b.colRawValues[colIdx], colType, colSort.dir);
				if (cmp !== 0) return cmp;
				return b.anchorDate.getTime() - a.anchorDate.getTime();
			});
		} else {
			events.sort((a, b) => b.anchorDate.getTime() - a.anchorDate.getTime());
		}
	} else if (sort === 'date-asc') {
		events.sort((a, b) => a.anchorDate.getTime() - b.anchorDate.getTime());
	} else if (sort === 'rating-desc') {
		events.sort((a, b) => {
			const av = a.ratingRaw !== null && Number.isFinite(a.ratingRaw) ? a.ratingRaw : -Infinity;
			const bv = b.ratingRaw !== null && Number.isFinite(b.ratingRaw) ? b.ratingRaw : -Infinity;
			if (bv !== av) return bv - av;
			return b.anchorDate.getTime() - a.anchorDate.getTime();
		});
	} else if (sort === 'rating-asc') {
		events.sort((a, b) => {
			const av = a.ratingRaw !== null && Number.isFinite(a.ratingRaw) ? a.ratingRaw : Infinity;
			const bv = b.ratingRaw !== null && Number.isFinite(b.ratingRaw) ? b.ratingRaw : Infinity;
			if (av !== bv) return av - bv;
			return b.anchorDate.getTime() - a.anchorDate.getTime();
		});
	} else {
		events.sort((a, b) => b.anchorDate.getTime() - a.anchorDate.getTime());
	}

	const yearCounts = new Map<number, number>();
	for (const ev of events) {
		const yr = ev.anchorDate.getUTCFullYear();
		yearCounts.set(yr, (yearCounts.get(yr) ?? 0) + 1);
	}

	return { inProgress, events, yearCounts };
}
