import { describe, expect, it } from 'vitest';
import type { CalendarPreset, PropertyDescriptor, SpaceConfig, VaultRecord } from '../src/types';
import { buildDiaryEventStream, parseDiaryRecords } from '../src/views/diary/DiaryIndex';
import {
	collectPropertyValueCounts,
	doesCalendarStateMatchPreset,
	filterCalendarRecords,
	resolveActiveCalendarPresetId,
} from '../src/views/calendar/CalendarHelpers';

function makeRecord(path: string, title: string, fields: Record<string, unknown>): VaultRecord {
	return {
		filePath: path,
		basename: title,
		title,
		fields,
		fileFields: {
			'file.name': title,
			'file.path': path,
			'file.folder': 'media',
			'file.ext': 'md',
		},
	};
}

function makeSpace(overrides?: Partial<SpaceConfig>): SpaceConfig {
	return {
		id: 'media',
		name: 'Media',
		source: { mode: 'folder', value: 'media' },
		roles: { primaryDate: 'dateFinished' },
		features: {
			calendarEnabled: true,
			diaryEnabled: true,
			diaryStartDate: 'dateAdded',
			diaryEndDate: 'dateFinished',
			diaryDisplayFields: ['type', 'released', 'runtime'],
		},
		globalFilters: { logic: 'and', rules: [] },
		formulas: {},
		indexStrip: [],
		widgets: [],
		baseViews: [],
		...overrides,
	};
}

describe('History dynamic active-column sorting', () => {
	const schema: PropertyDescriptor[] = [
		{ key: 'dateAdded', kind: 'note', type: 'date', coverage: 1, sampleValues: [] },
		{ key: 'dateFinished', kind: 'note', type: 'date', coverage: 1, sampleValues: [] },
		{ key: 'type', kind: 'note', type: 'text', coverage: 1, sampleValues: [] },
		{ key: 'released', kind: 'note', type: 'boolean', coverage: 1, sampleValues: [] },
		{ key: 'runtime', kind: 'note', type: 'number', coverage: 1, sampleValues: [] },
	];

	const records: VaultRecord[] = [
		makeRecord('a.md', 'Dune', { dateFinished: '2026-12-30', type: 'Movie', released: true, runtime: 165 }),
		makeRecord('b.md', 'Daredevil', { dateFinished: '2026-12-22', type: 'Series', released: true, runtime: 52 }),
		makeRecord('c.md', 'VisionQuest', { dateFinished: '2026-12-16', type: 'Series', released: false, runtime: 48 }),
		makeRecord('d.md', 'Untitled', { dateFinished: '2026-12-10', type: '', released: false }),
	];

	it('sorts text, boolean, and numeric active columns with empty values last', () => {
		const space = makeSpace();
		const { parsed, columns } = parseDiaryRecords(space, records, schema, 'dateAdded', 'dateFinished');

		const byTypeAsc = buildDiaryEventStream(parsed, 'completed', 'col:type:asc', columns);
		expect(byTypeAsc.events.map(e => e.rec.title)).toEqual(['Dune', 'Daredevil', 'VisionQuest', 'Untitled']);

		const byTypeDesc = buildDiaryEventStream(parsed, 'completed', 'col:type:desc', columns);
		expect(byTypeDesc.events.map(e => e.rec.title)).toEqual(['Daredevil', 'VisionQuest', 'Dune', 'Untitled']);

		const byRelAsc = buildDiaryEventStream(parsed, 'completed', 'col:released:asc', columns);
		expect(byRelAsc.events.slice(0, 2).map(e => e.rec.title)).toEqual(['Dune', 'Daredevil']);

		const byRelDesc = buildDiaryEventStream(parsed, 'completed', 'col:released:desc', columns);
		expect(byRelDesc.events.slice(0, 2).map(e => e.rec.title)).toEqual(['VisionQuest', 'Untitled']);

		const byRunDesc = buildDiaryEventStream(parsed, 'completed', 'col:runtime:desc', columns);
		expect(byRunDesc.events.map(e => e.rec.title)).toEqual(['Dune', 'Daredevil', 'VisionQuest', 'Untitled']);
	});

	it('sorts History events via shared multi-level SortRule[] with anchorDate tie-break', () => {
		const space = makeSpace();
		const { parsed, columns } = parseDiaryRecords(space, records, schema, 'dateAdded', 'dateFinished');

		const res = buildDiaryEventStream(
			parsed,
			'completed',
			'date-desc',
			columns,
			[
				{ id: 's1', property: 'type', direction: 'desc' },
				{ id: 's2', property: 'runtime', direction: 'asc' },
			],
			space.formulas,
		);
		expect(res.events.map(e => e.rec.title)).toEqual(['VisionQuest', 'Daredevil', 'Dune', 'Untitled']);
	});
});

describe('Calendar property filtering & visibility value autocomplete', () => {
	const records: VaultRecord[] = [
		makeRecord('m1.md', 'Dune', { type: 'Movie', subType: 'theatrical', tags: ['Sci-Fi', 'IMAX'] }),
		makeRecord('m2.md', 'Odyssey', { type: 'movie', subType: 'theatrical', tags: ['IMAX'] }),
		makeRecord('s1.md', 'Daredevil', { type: 'Series', subType: 'season', tags: ['Action'] }),
		makeRecord('s2.md', 'Special', { type: 'Movie', subType: 'dlc', tags: [] }),
	];

	it('filters records through space.calendarFilters when rules are active', () => {
		const unfilteredSpace = makeSpace();
		expect(filterCalendarRecords(records, unfilteredSpace)).toHaveLength(4);

		const movieSpace = makeSpace({
			calendarFilters: {
				logic: 'and',
				rules: [{ id: 'r1', property: 'type', operator: 'is', value: 'Movie' }],
			},
		});
		const out = filterCalendarRecords(records, movieSpace);
		expect(out.map(r => r.title)).toEqual(['Dune', 'Odyssey', 'Special']);
	});

	it('collects case-merged unique property values sorted by count desc then label asc', () => {
		const space = makeSpace();
		const types = collectPropertyValueCounts(records, space, 'type');
		expect(types).toEqual([
			{ value: 'Movie', count: 3 },
			{ value: 'Series', count: 1 },
		]);

		const tags = collectPropertyValueCounts(records, space, 'tags');
		expect(tags).toEqual([
			{ value: 'IMAX', count: 2 },
			{ value: 'Action', count: 1 },
			{ value: 'Sci-Fi', count: 1 },
		]);
	});

	it('matches presets semantically (ignoring cloned rule IDs) and keeps distinct dimRules/filters unlinked', () => {
		const prBase: CalendarPreset = {
			id: 'p-base',
			name: 'releaseDate',
			dateField: 'releaseDate',
			layout: 'grid',
			showCovers: true,
			hideEmptyDays: false,
			dimRule: { property: 'released', value: 'true', mode: 'show' },
		};
		const prFav: CalendarPreset = {
			id: 'p-fav',
			name: 'releaseDatefav',
			dateField: 'releaseDate',
			layout: 'grid',
			showCovers: true,
			hideEmptyDays: false,
			dimRule: { property: 'released', value: 'true', mode: 'show' },
			filters: {
				logic: 'and',
				rules: [{ id: 'saved-rule-id', property: 'favorite', operator: 'is', value: 'true' }],
			},
		};
		const prFaded: CalendarPreset = {
			id: 'p-fade',
			name: 'releaseDateFaded',
			dateField: 'releaseDate',
			layout: 'grid',
			showCovers: true,
			hideEmptyDays: false,
			dimRule: { property: 'released', value: 'true', mode: 'fade' },
		};
		const presets = [prBase, prFav, prFaded];

		// Cloned filter has a brand-new random rule id -> MUST still match prFav and NOT prBase!
		const favState = {
			dateField: 'releaseDate',
			layout: 'grid' as const,
			showCovers: true,
			hideEmptyDays: false,
			dimRule: { property: 'released', value: 'true', mode: 'show' as const },
			filters: {
				logic: 'and' as const,
				rules: [{ id: 'different-live-id', property: 'favorite', operator: 'is' as const, value: 'true' }],
			},
		};
		expect(doesCalendarStateMatchPreset(prFav, favState)).toBe(true);
		expect(doesCalendarStateMatchPreset(prBase, favState)).toBe(false);
		expect(resolveActiveCalendarPresetId(presets, 'p-fav', favState)).toBe('p-fav');

		// DimRule differs (fade vs show) -> MUST match prFaded only, never prBase
		const fadeState = {
			dateField: 'releaseDate',
			layout: 'grid' as const,
			showCovers: true,
			hideEmptyDays: false,
			dimRule: { property: 'released', value: 'true', mode: 'fade' as const },
		};
		expect(resolveActiveCalendarPresetId(presets, 'p-base', fadeState)).toBe('p-fade');
	});
});
