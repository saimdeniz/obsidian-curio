import { describe, expect, it } from 'vitest';
import {
	daysBetweenInclusive,
	extractDate,
	formatDateUTC,
	getISOWeek,
	getIsoWeekdayIndex,
	isStrictDateString,
	toFiniteNumber,
	toNumber,
} from '../src/core/DateUtils';
import {
	extractRecordRating,
	getSpaceRatingConfig,
	normalizeToFiveStars,
} from '../src/core/RatingUtils';
import { QueryEngine, isValueEmpty } from '../src/core/QueryEngine';
import { FormulaEngine, evaluateFormula } from '../src/core/FormulaEngine';
import {
	buildPrefixOffsets,
	computeCardGridColumns,
	computeVirtualRange,
	estimateCardRowHeight,
} from '../src/ui/primitives/VirtualList';
import type { SpaceConfig, VaultRecord } from '../src/types';

function makeRecord(id: string, fields: Record<string, unknown>, folder = 'Vault'): VaultRecord {
	return {
		filePath: `${folder}/${id}.md`,
		basename: id,
		title: id,
		fields,
		fileFields: {
			'file.name': id,
			'file.folder': folder,
			'file.mtime': '2026-04-15',
		},
	};
}

function makeSpace(overrides: Partial<SpaceConfig> = {}): SpaceConfig {
	return {
		id: 'sp-pkm',
		name: 'PKM Notes',
		source: { mode: 'folder', value: 'Vault' },
		roles: {},
		features: {
			calendarEnabled: true,
			diaryEnabled: true,
			diaryRatingField: 'score',
			diaryRatingScale: 5,
		},
		globalFilters: { logic: 'and', rules: [] },
		formulas: {},
		indexStrip: [],
		widgets: [],
		baseViews: [],
		...overrides,
	};
}

describe('DateUtils: varied non-Media-DB YAML date inputs', () => {
	it('parses YYYY-MM-DD, ISO timestamps with offsets, slash/dot dates, EU dates, partial YYYY-MM, and natural dates', () => {
		expect(formatDateUTC(extractDate('2026-04-15')!)).toBe('2026-04-15');
		expect(formatDateUTC(extractDate('2026-04-15T23:45:12Z')!)).toBe('2026-04-15');
		expect(formatDateUTC(extractDate('2026-04-15T09:30:00+03:00')!)).toBe('2026-04-15');
		expect(formatDateUTC(extractDate('2026/4/5')!)).toBe('2026-04-05');
		expect(formatDateUTC(extractDate('2026.04.05')!)).toBe('2026-04-05');
		expect(formatDateUTC(extractDate('15-04-2026')!)).toBe('2026-04-15');
		expect(formatDateUTC(extractDate('05.04.2026')!)).toBe('2026-04-05');
		expect(formatDateUTC(extractDate('2026-07')!)).toBe('2026-07-01');
		expect(formatDateUTC(extractDate('2026/02')!)).toBe('2026-02-01');
		expect(formatDateUTC(extractDate('March 3, 2025')!)).toBe('2025-03-03');
		expect(formatDateUTC(extractDate('Oct 15 2024')!)).toBe('2024-10-15');

		// Epoch ms & native Date instances (common in Obsidian frontmatter parsed by js-yaml)
		const ts = Date.UTC(2026, 3, 15, 12, 0, 0);
		expect(formatDateUTC(extractDate(ts)!)).toBe('2026-04-15');
		expect(formatDateUTC(extractDate(new Date(ts))!)).toBe('2026-04-15');
	});

	it('returns null safely for invalid calendar dates, partial bare years, small numbers, and empty/non-date types', () => {
		expect(extractDate('2025-02-29')).toBeNull();
		expect(extractDate('2026-04-31')).toBeNull();
		expect(extractDate('2026-00-10')).toBeNull();
		expect(extractDate('2026-13')).toBeNull();
		expect(extractDate('32.01.2026')).toBeNull();
		expect(extractDate('2024')).toBeNull(); // bare year string is not a calendar date
		expect(extractDate(2024)).toBeNull(); // bare year number is below epoch-ms threshold
		expect(extractDate(new Date('invalid'))).toBeNull();
		expect(extractDate('')).toBeNull();
		expect(extractDate('   ')).toBeNull();
		expect(extractDate('TBD')).toBeNull();
		expect(extractDate(null)).toBeNull();
		expect(extractDate(undefined)).toBeNull();
		expect(extractDate(true)).toBeNull();
		expect(extractDate(['2026-04-15'])).toBeNull();
		expect(extractDate({ date: '2026-04-15' })).toBeNull();
	});

	it('validates strict date strings, inclusive day spans, ISO weekday, and ISO week numbers', () => {
		expect(isStrictDateString('2026-04-15')).toBe(true);
		expect(isStrictDateString('2026-04')).toBe(true);
		expect(isStrictDateString('15.04.2026')).toBe(true);
		expect(isStrictDateString('Oct 15, 2024')).toBe(true);
		expect(isStrictDateString('not-a-date')).toBe(false);
		expect(isStrictDateString('2024')).toBe(false);

		const d1 = extractDate('2026-04-10')!;
		const d2 = extractDate('2026-04-15')!;
		expect(daysBetweenInclusive(d1, d1)).toBe(1);
		expect(daysBetweenInclusive(d1, d2)).toBe(6);
		expect(daysBetweenInclusive(d2, d1)).toBe(6); // order-independent

		// 2026-04-13 is Monday (0), 2026-04-19 is Sunday (6)
		expect(getIsoWeekdayIndex(extractDate('2026-04-13')!)).toBe(0);
		expect(getIsoWeekdayIndex(extractDate('2026-04-19')!)).toBe(6);
		expect(getISOWeek(extractDate('2026-01-01')!)).toBe(1);

		expect(toNumber(' 4.5 ')).toBe(4.5);
		expect(toFiniteNumber('4.5')).toBe(4.5);
		expect(toFiniteNumber(null)).toBeNull();
	});
});

describe('RatingUtils: varied numeric, string, zero, out-of-range, and nullish ratings', () => {
	it('normalizes numbers, numeric strings, zero, negative, and out-of-range scores onto 0..5 half-stars', () => {
		expect(normalizeToFiveStars(4.5, 5)).toBe(4.5);
		expect(normalizeToFiveStars('4.5', 5)).toBe(4.5);
		expect(normalizeToFiveStars(' 8 ', 10)).toBe(4);
		expect(normalizeToFiveStars(9, 10)).toBe(4.5);
		expect(normalizeToFiveStars(85, 100)).toBe(4.5); // 4.25 rounds to 4.5
		expect(normalizeToFiveStars(74, 100)).toBe(3.5); // 3.7 rounds to 3.5

		// Zero is a valid rated score (0 stars), never dropped as unrated
		expect(normalizeToFiveStars(0, 10)).toBe(0);
		expect(normalizeToFiveStars('0', 5)).toBe(0);

		// Out-of-range values clamp cleanly to [0, 5]
		expect(normalizeToFiveStars(-3, 10)).toBe(0);
		expect(normalizeToFiveStars(15, 10)).toBe(5);
		expect(normalizeToFiveStars('999', 100)).toBe(5);
	});

	it('returns null for null, undefined, blank strings, non-numeric text, non-finite numbers, and invalid scales', () => {
		expect(normalizeToFiveStars(null, 10)).toBeNull();
		expect(normalizeToFiveStars(undefined, 10)).toBeNull();
		expect(normalizeToFiveStars('', 10)).toBeNull();
		expect(normalizeToFiveStars('   ', 10)).toBeNull();
		expect(normalizeToFiveStars('4/5', 5)).toBeNull();
		expect(normalizeToFiveStars('N/A', 10)).toBeNull();
		expect(normalizeToFiveStars(Number.NaN, 10)).toBeNull();
		expect(normalizeToFiveStars(Number.POSITIVE_INFINITY, 10)).toBeNull();
		expect(normalizeToFiveStars(true, 10)).toBeNull();
		expect(normalizeToFiveStars([5], 5)).toBeNull();
		expect(normalizeToFiveStars(5, 0)).toBeNull();
		expect(normalizeToFiveStars(5, -10)).toBeNull();
	});

	it('extracts record ratings across custom YAML fields, numeric strings, and formula-backed ratings', () => {
		const space5 = makeSpace({
			features: { calendarEnabled: true, diaryEnabled: true, diaryRatingField: 'score', diaryRatingScale: 5 },
		});
		expect(getSpaceRatingConfig(space5)).toEqual({ field: 'score', scale: 5 });

		expect(extractRecordRating(makeRecord('R1', { score: '4.5' }), space5)).toEqual({
			raw: 4.5,
			stars: 4.5,
			scale: 5,
		});
		expect(extractRecordRating(makeRecord('R2', { score: 0 }), space5)).toEqual({
			raw: 0,
			stars: 0,
			scale: 5,
		});
		expect(extractRecordRating(makeRecord('R3', { score: null }), space5)).toBeNull();
		expect(extractRecordRating(makeRecord('R4', {}), space5)).toBeNull();

		// Invalid/missing diaryRatingScale defaults safely to 10
		const spaceFormula = makeSpace({
			features: {
				calendarEnabled: true,
				diaryEnabled: true,
				diaryRatingField: 'formula.weighted',
				diaryRatingScale: 0,
			},
			formulas: {
				weighted: '(story + pacing) / 2',
			},
		});
		expect(getSpaceRatingConfig(spaceFormula)).toEqual({ field: 'formula.weighted', scale: 10 });
		expect(extractRecordRating(makeRecord('R5', { story: 8, pacing: 10 }), spaceFormula)).toEqual({
			raw: 9,
			stars: 4.5,
			scale: 10,
		});
	});
});

describe('QueryEngine: arbitrary PKM YAML schemas (nested tags, booleans, lists, empties)', () => {
	const pkmRecords: VaultRecord[] = [
		makeRecord('CyberpunkNotes', {
			tags: ['#books/sci-fi', 'books/sci-fi/cyberpunk', 'status/reading'],
			priority: '4.5',
			archived: false,
			read: true,
			review: '',
			loggedAt: '2026-04-15T18:20:00Z',
		}),
		makeRecord('WorkSprint', {
			tags: ['work/urgent', 'work/q2'],
			priority: 10,
			archived: true,
			read: false,
			review: 'Sprint retro complete',
			loggedAt: '15.03.2026',
		}),
		makeRecord('RecipePasta', {
			tags: ['cooking/italian', 'quick'],
			priority: 0,
			archived: false,
			read: null,
			review: null,
			loggedAt: '2026-02',
		}),
		makeRecord('Scratchpad', {
			tags: [],
			archived: false,
			review: '   ',
		}),
		makeRecord('BlankArray', {
			tags: ['', null, undefined],
			priority: 'N/A',
		}),
	];

	it('handles nested hierarchical tags across contains, is, contains_any, contains_all, and negations', () => {
		const byRule = (property: string, operator: 'contains' | 'not_contains' | 'is' | 'contains_any' | 'contains_all' | 'not_contains_any', value: string, values?: string[]) =>
			QueryEngine.filterRecords(pkmRecords, {
				viewFilters: {
					logic: 'and',
					rules: [{ id: 'r1', property, operator, value, ...(values ? { values } : {}) }],
				},
			}).map(r => r.title);

		// Substring match catches nested tag hierarchies regardless of leading '#'
		expect(byRule('tags', 'contains', 'books/sci-fi')).toEqual(['CyberpunkNotes']);
		expect(byRule('tags', 'contains', 'work/')).toEqual(['WorkSprint']);
		expect(byRule('tags', 'is', '#books/sci-fi')).toEqual(['CyberpunkNotes']);
		expect(byRule('tags', 'is', 'work/urgent')).toEqual(['WorkSprint']);
		expect(byRule('tags', 'contains_any', '', ['work/urgent', 'cooking/italian'])).toEqual([
			'WorkSprint',
			'RecipePasta',
		]);
		expect(byRule('tags', 'contains_all', '', ['work/urgent', 'work/q2'])).toEqual(['WorkSprint']);
		expect(byRule('tags', 'not_contains_any', '', ['work/urgent', 'cooking/italian'])).toEqual([
			'CyberpunkNotes',
			'Scratchpad',
			'BlankArray',
		]);
	});

	it('distinguishes false and 0 from empty values across isValueEmpty and empty/not_empty filters', () => {
		expect(isValueEmpty(false)).toBe(false);
		expect(isValueEmpty(0)).toBe(false);
		expect(isValueEmpty('')).toBe(true);
		expect(isValueEmpty('   ')).toBe(true);
		expect(isValueEmpty([])).toBe(true);
		expect(isValueEmpty(['', null, undefined])).toBe(true);
		expect(isValueEmpty(Number.NaN)).toBe(true);

		// archived: false is NOT empty
		const archivedFalse = QueryEngine.filterRecords(pkmRecords, {
			viewFilters: {
				logic: 'and',
				rules: [{ id: 'b1', property: 'archived', operator: 'is', value: 'false' }],
			},
		});
		expect(archivedFalse.map(r => r.title)).toEqual(['CyberpunkNotes', 'RecipePasta', 'Scratchpad']);

		const archivedEmpty = QueryEngine.filterRecords(pkmRecords, {
			viewFilters: {
				logic: 'and',
				rules: [{ id: 'b2', property: 'archived', operator: 'empty', value: '' }],
			},
		});
		expect(archivedEmpty.map(r => r.title)).toEqual(['BlankArray']);

		// priority: 0 is NOT empty; numeric string "4.5" compares numerically against gt/lte
		const priorityNotEmpty = QueryEngine.filterRecords(pkmRecords, {
			viewFilters: {
				logic: 'and',
				rules: [{ id: 'p1', property: 'priority', operator: 'not_empty', value: '' }],
			},
		});
		expect(priorityNotEmpty.map(r => r.title)).toEqual([
			'CyberpunkNotes',
			'WorkSprint',
			'RecipePasta',
			'BlankArray',
		]);

		const priorityGtZero = QueryEngine.filterRecords(pkmRecords, {
			viewFilters: {
				logic: 'and',
				rules: [{ id: 'p2', property: 'priority', operator: 'gt', value: '0' }],
			},
		});
		expect(priorityGtZero.map(r => r.title)).toEqual(['CyberpunkNotes', 'WorkSprint']);

		// Empty tags array & array of blank/null items both satisfy 'empty'
		const emptyTags = QueryEngine.filterRecords(pkmRecords, {
			viewFilters: {
				logic: 'and',
				rules: [{ id: 't1', property: 'tags', operator: 'empty', value: '' }],
			},
		});
		expect(emptyTags.map(r => r.title)).toEqual(['Scratchpad', 'BlankArray']);

		// Mixed date formats filter cleanly via gte
		const recent = QueryEngine.filterRecords(pkmRecords, {
			viewFilters: {
				logic: 'and',
				rules: [{ id: 'd1', property: 'loggedAt', operator: 'gte', value: '2026-03-01' }],
			},
		});
		expect(recent.map(r => r.title)).toEqual(['CyberpunkNotes', 'WorkSprint']);
	});

	it('sorts mixed numeric/string/date fields keeping empties last and paginates grouped records contiguously', () => {
		const byDateDesc = QueryEngine.sortRecords(pkmRecords, [
			{ id: 's1', property: 'loggedAt', direction: 'desc' },
		]);
		expect(byDateDesc.slice(0, 3).map(r => r.title)).toEqual([
			'CyberpunkNotes',
			'WorkSprint',
			'RecipePasta',
		]);

		const grouped = QueryEngine.groupRecords(
			pkmRecords,
			{ property: 'archived', direction: 'asc' },
			'Unset',
		);
		expect(grouped.map(g => `${g.key}:${g.records.length}`)).toEqual(['false:3', 'true:1', 'Unset:1']);

		const page1 = QueryEngine.paginateGroupedRecords(grouped, 1, 2);
		expect(page1.totalItems).toBe(5);
		expect(page1.totalPages).toBe(3);
		expect(page1.groups).toHaveLength(1);
		expect(page1.groups[0].records).toHaveLength(2);
		expect(page1.groups[0].totalInGroup).toBe(3);

		const page2 = QueryEngine.paginateGroupedRecords(grouped, 2, 2);
		expect(page2.groups.map(g => `${g.key}:${g.records.length}/${g.totalInGroup}`)).toEqual([
			'false:1/3',
			'true:1/1',
		]);
	});
});

describe('FormulaEngine: hyphenated YAML keys, numeric strings, and diverse dates', () => {
	it('resolves tight hyphenated YAML keys while preserving subtraction when keys are absent', () => {
		const workout = makeRecord('Run1', {
			'distance-km': '12.5',
			'duration-min': 60,
			'start-date': '2026-04-01T08:00:00Z',
			'end-date': '05.04.2026',
			'work-tags': ['cardio/outdoor', 'morning'],
		});

		expect(FormulaEngine.evaluateSafe('distance-km / (duration-min / 60)', workout)).toBe(12.5);
		expect(FormulaEngine.evaluateSafe('days(start-date, end-date)', workout)).toBe(5);
		expect(FormulaEngine.evaluateSafe('len(work-tags)', workout)).toBe(2);

		// When `a-b` does NOT exist on the record, `a-b` still evaluates as `a - b`
		const mathRec = makeRecord('Diff', { a: 20, b: 7 });
		expect(FormulaEngine.evaluateSafe('a-b', mathRec)).toBe(13);
	});

	it('handles string numbers, missing fields, partial/invalid dates, and coalesce/if on messy YAML', () => {
		const messy = makeRecord('Messy', {
			score: '4.5',
			fallbackScore: 3,
			emptyScore: '',
			badDate: '2026-02-31',
			partialStart: '2026-04',
			partialEnd: '2026-04-10',
			done: false,
		});

		expect(FormulaEngine.evaluateSafe('score * 2', messy)).toBe(9);
		expect(FormulaEngine.evaluateSafe('coalesce(emptyScore, score, fallbackScore)', messy)).toBe(4.5);
		expect(FormulaEngine.evaluateSafe('days(partialStart, partialEnd)', messy)).toBe(10);
		expect(FormulaEngine.evaluateSafe('days(badDate, partialEnd)', messy)).toBe(0);
		expect(evaluateFormula('if(done, "Done", "Pending")', messy)).toBe('Pending');
		expect(FormulaEngine.getRecordValue(messy, 'file.folder')).toBe('Vault');
	});
});

describe('VirtualList: computeVirtualRange & geometry helpers edge cases', () => {
	it('handles empty rows and single-row lists across negative, zero, and past-end scroll positions', () => {
		expect(computeVirtualRange([0], 0, 800, 200, 300)).toEqual({ start: 0, end: -1 });
		expect(computeVirtualRange([], 0, 800, 200, 300)).toEqual({ start: 0, end: -1 });

		const single = buildPrefixOffsets([80]);
		expect(single).toEqual([0, 80]);
		expect(computeVirtualRange(single, 0, 800, 200, 300)).toEqual({ start: 0, end: 0 });
		expect(computeVirtualRange(single, -500, 800, 200, 300)).toEqual({ start: 0, end: 0 });
		expect(computeVirtualRange(single, 5000, 800, 200, 300)).toEqual({ start: 0, end: 0 });
	});

	it('clamps minY cleanly when viewTop exceeds totalHeight so the bottom window never empties', () => {
		// 100 rows × 50px = 5000px total
		const offsets = buildPrefixOffsets(Array.from({ length: 100 }, () => 50));

		// Scrolled far past the end (e.g., list filtered/shrunk while scrolled down)
		const pastBottom = computeVirtualRange(offsets, 9500, 500, 100, 200);
		// minY clamps to totalHeight - viewHeight - overscanBefore = 5000 - 500 - 100 = 4400 -> row 88
		expect(pastBottom).toEqual({ start: 88, end: 99 });

		// Zero overscan exact boundaries
		expect(computeVirtualRange(offsets, 0, 200, 0, 0)).toEqual({ start: 0, end: 3 });
		expect(computeVirtualRange(offsets, 200, 200, 0, 0)).toEqual({ start: 4, end: 7 });

		// Huge overscan larger than entire list covers [0, count - 1]
		expect(computeVirtualRange(offsets, 2500, 600, 10000, 10000)).toEqual({ start: 0, end: 99 });
	});

	it('maintains monotonic stability when scrolling up across variable-height rows', () => {
		// Mix of compact group headers (28px), table rows (44px), and tall poster rows (310px)
		const heights = Array.from({ length: 60 }, (_, idx) => {
			if (idx % 10 === 0) return 28;
			if (idx % 3 === 0) return 310;
			return 44;
		});
		const offsets = buildPrefixOffsets(heights);
		const totalHeight = offsets[offsets.length - 1];
		const viewHeight = 600;
		const overscanBefore = 250;
		const overscanAfter = 350;

		let prev = computeVirtualRange(offsets, totalHeight, viewHeight, overscanBefore, overscanAfter);
		expect(prev.end).toBe(heights.length - 1);

		for (let viewTop = totalHeight - 120; viewTop >= -200; viewTop -= 120) {
			const cur = computeVirtualRange(offsets, viewTop, viewHeight, overscanBefore, overscanAfter);
			// Indices stay in valid bounds
			expect(cur.start).toBeGreaterThanOrEqual(0);
			expect(cur.end).toBeLessThan(heights.length);
			expect(cur.start).toBeLessThanOrEqual(cur.end);
			// Scrolling up must never jump start or end forward (monotonic non-increasing)
			expect(cur.start).toBeLessThanOrEqual(prev.start);
			expect(cur.end).toBeLessThanOrEqual(prev.end);
			// Visible window always overlaps the previous 120px step (no blank frames)
			expect(cur.end).toBeGreaterThanOrEqual(prev.start);
			prev = cur;
		}
		expect(prev.start).toBe(0);
	});

	it('guards buildPrefixOffsets against zero/negative heights and validates card grid geometry helpers', () => {
		expect(buildPrefixOffsets([0, -25, 40])).toEqual([0, 1, 2, 42]);
		expect(computeCardGridColumns(1000, 180, 16)).toBe(5);
		expect(computeCardGridColumns(100, 200, 16)).toBe(1);
		expect(computeCardGridColumns(0, 0, 16)).toBe(1);

		const withImg = estimateCardRowHeight(800, 4, 1.5, true, 2, 16);
		const noImg = estimateCardRowHeight(800, 4, 1.5, false, 2, 16);
		expect(withImg).toBeGreaterThan(noImg);
		expect(noImg).toBe(44 + 2 * 34 + 16);
	});
});
