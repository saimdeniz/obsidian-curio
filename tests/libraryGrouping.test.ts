import { describe, expect, it } from 'vitest';
import type { GroupByConfig, SpaceConfig, VaultRecord } from '../src/types';
import {
	buildGroupedRecords,
	makePrimaryGroupKey,
	makeSubGroupKey,
	paginateGroupedRecordsBuckets,
} from '../src/views/records/LibraryGrouping';

function makeRecord(id: string, fields: Record<string, unknown>, folder = 'Games'): VaultRecord {
	return {
		filePath: `${folder}/${id}.md`,
		basename: id,
		title: id,
		fields,
		fileFields: {
			'file.name': id,
			'file.folder': folder,
		},
	};
}

function makeSpace(formulas: Record<string, string> = {}): Pick<SpaceConfig, 'formulas'> {
	return { formulas };
}

describe('LibraryGrouping: buildGroupedRecords', () => {
	it('returns a single flat bucket when groupBy is undefined or property is empty', () => {
		const records = [
			makeRecord('Hades', { status: 'Playing' }),
			makeRecord('Celeste', { status: 'Completed' }),
		];
		const flat1 = buildGroupedRecords(records, undefined, makeSpace(), '(Empty)');
		expect(flat1).toHaveLength(1);
		expect(flat1[0].key).toBe('');
		expect(flat1[0].records.map(r => r.title)).toEqual(['Hades', 'Celeste']);
		expect(flat1[0].subGroups).toBeUndefined();

		const flat2 = buildGroupedRecords(records, { property: '', direction: 'asc' }, makeSpace(), '(Empty)');
		expect(flat2).toHaveLength(1);
		expect(flat2[0].records).toHaveLength(2);
	});

	it('preserves exact single-bucket behavior when splitList is false/undefined', () => {
		const records = [
			makeRecord('Doom', { genres: ['Shooter', 'Action'], year: 2020 }),
			makeRecord('Halo', { genres: ['Shooter', 'Sci-Fi'], year: 2001 }),
			makeRecord('Zelda', { genres: ['Adventure', 'Action'], year: 2023 }),
			makeRecord('Unknown', { genres: [], year: null }),
		];

		const asc = buildGroupedRecords(records, { property: 'genres', direction: 'asc' }, makeSpace(), '(Empty)');
		expect(asc.map(g => g.key)).toEqual(['Adventure', 'Shooter', '(Empty)']);
		expect(asc[0].records.map(r => r.title)).toEqual(['Zelda']);
		expect(asc[1].records.map(r => r.title)).toEqual(['Doom', 'Halo']);
		expect(asc[2].records.map(r => r.title)).toEqual(['Unknown']);
		expect(asc.every(g => g.subGroups === undefined)).toBe(true);

		const desc = buildGroupedRecords(records, { property: 'genres', direction: 'desc' }, makeSpace(), '(Empty)');
		expect(desc.map(g => g.key)).toEqual(['Shooter', 'Adventure', '(Empty)']);
	});

	it('explodes array values across all distinct non-empty elements with per-record dedup when splitList is true', () => {
		const records = [
			makeRecord('Doom', { genres: ['Shooter', ' Adventure ', 'Shooter', '[[Action]]', 'Action', '', null] }),
			makeRecord('Hollow Knight', { genres: ['Adventure', 'Metroidvania'] }),
			makeRecord('SingleTag', { genres: 'Indie' }),
			makeRecord('EmptyArr', { genres: [] }),
			makeRecord('BlankArr', { genres: ['  ', null, undefined] }),
			makeRecord('NullField', { genres: null }),
			makeRecord('MissingField', {}),
		];

		const grouped = buildGroupedRecords(
			records,
			{ property: 'genres', direction: 'asc', splitList: true },
			makeSpace(),
			'(Empty)',
		);

		expect(grouped.map(g => g.key)).toEqual([
			'Action',
			'Adventure',
			'Indie',
			'Metroidvania',
			'Shooter',
			'(Empty)',
		]);

		// Doom appears ONCE per distinct genre (deduplicated within the same record)
		expect(grouped.find(g => g.key === 'Action')?.records.map(r => r.title)).toEqual(['Doom']);
		expect(grouped.find(g => g.key === 'Adventure')?.records.map(r => r.title)).toEqual(['Doom', 'Hollow Knight']);
		expect(grouped.find(g => g.key === 'Shooter')?.records.map(r => r.title)).toEqual(['Doom']);
		expect(grouped.find(g => g.key === 'Metroidvania')?.records.map(r => r.title)).toEqual(['Hollow Knight']);
		expect(grouped.find(g => g.key === 'Indie')?.records.map(r => r.title)).toEqual(['SingleTag']);

		// Empty array, blank array, null, and undefined all go to (Empty) at the end
		expect(grouped.find(g => g.key === '(Empty)')?.records.map(r => r.title)).toEqual([
			'EmptyArr',
			'BlankArr',
			'NullField',
			'MissingField',
		]);
	});

	it('sorts numeric and natural keys cleanly in asc and desc with empty group always last', () => {
		const records = [
			makeRecord('A', { rank: 10 }),
			makeRecord('B', { rank: 2 }),
			makeRecord('C', { rank: 1 }),
			makeRecord('D', {}),
		];

		const asc = buildGroupedRecords(records, { property: 'rank', direction: 'asc' }, makeSpace(), '(Empty)');
		expect(asc.map(g => g.key)).toEqual(['1', '2', '10', '(Empty)']);

		const desc = buildGroupedRecords(records, { property: 'rank', direction: 'desc' }, makeSpace(), '(Empty)');
		expect(desc.map(g => g.key)).toEqual(['10', '2', '1', '(Empty)']);
	});

	it('partitions primary groups into 2-level sorted subGroups when subProperty is set', () => {
		const records = [
			makeRecord('Hades', { status: 'Completed', year: 2020 }),
			makeRecord('Celeste', { status: 'Completed', year: 2018 }),
			makeRecord('Outer Wilds', { status: 'Completed' }),
			makeRecord('Silksong', { status: 'Wishlist', year: 2025 }),
			makeRecord('GTA VI', { status: 'Wishlist', year: 2026 }),
		];

		const grouped = buildGroupedRecords(
			records,
			{ property: 'status', direction: 'asc', subProperty: 'year', subDirection: 'desc' },
			makeSpace(),
			'(Empty)',
		);

		expect(grouped.map(g => g.key)).toEqual(['Completed', 'Wishlist']);
		expect(grouped[0].records.map(r => r.title)).toEqual(['Hades', 'Celeste', 'Outer Wilds']);
		expect(grouped[0].subGroups?.map(s => ({ key: s.key, subKey: s.subKey, titles: s.records.map(r => r.title) }))).toEqual([
			{ key: 'Completed', subKey: '2020', titles: ['Hades'] },
			{ key: 'Completed', subKey: '2018', titles: ['Celeste'] },
			{ key: 'Completed', subKey: '(Empty)', titles: ['Outer Wilds'] },
		]);

		expect(grouped[1].subGroups?.map(s => s.subKey)).toEqual(['2026', '2025']);

		// Switching subDirection to asc flips sub-groups while keeping primary order and (Empty) last
		const subAsc = buildGroupedRecords(
			records,
			{ property: 'status', direction: 'desc', subProperty: 'year', subDirection: 'asc' },
			makeSpace(),
			'(Empty)',
		);
		expect(subAsc.map(g => g.key)).toEqual(['Wishlist', 'Completed']);
		expect(subAsc[0].subGroups?.map(s => s.subKey)).toEqual(['2025', '2026']);
		expect(subAsc[1].subGroups?.map(s => s.subKey)).toEqual(['2018', '2020', '(Empty)']);
	});

	it('ignores subProperty when it matches primary property', () => {
		const records = [makeRecord('Hades', { status: 'Completed' })];
		const grouped = buildGroupedRecords(
			records,
			{ property: 'status', direction: 'asc', subProperty: 'status', subDirection: 'desc' },
			makeSpace(),
			'(Empty)',
		);
		expect(grouped).toHaveLength(1);
		expect(grouped[0].subGroups).toBeUndefined();
	});

	it('respects splitList on BOTH primary and secondary sub-group list properties', () => {
		const records = [
			makeRecord('Elden Ring', { genres: ['RPG', 'Action'], platforms: ['PC', 'PS5', 'PC'] }),
			makeRecord('Baldur Gate 3', { genres: ['RPG'], platforms: ['PC'] }),
			makeRecord('Portal 2', { genres: ['Puzzle'], platforms: [] }),
		];

		const cfg: GroupByConfig = {
			property: 'genres',
			direction: 'asc',
			splitList: true,
			subProperty: 'platforms',
			subDirection: 'asc',
		};
		const grouped = buildGroupedRecords(records, cfg, makeSpace(), '(Empty)');

		expect(grouped.map(g => g.key)).toEqual(['Action', 'Puzzle', 'RPG']);

		const actionSubs = grouped[0].subGroups!;
		expect(actionSubs.map(s => s.subKey)).toEqual(['PC', 'PS5']);
		expect(actionSubs[0].records.map(r => r.title)).toEqual(['Elden Ring']);
		expect(actionSubs[1].records.map(r => r.title)).toEqual(['Elden Ring']);

		const puzzleSubs = grouped[1].subGroups!;
		expect(puzzleSubs.map(s => s.subKey)).toEqual(['(Empty)']);
		expect(puzzleSubs[0].records.map(r => r.title)).toEqual(['Portal 2']);

		const rpgSubs = grouped[2].subGroups!;
		expect(rpgSubs.map(s => s.subKey)).toEqual(['PC', 'PS5']);
		expect(rpgSubs[0].records.map(r => r.title)).toEqual(['Elden Ring', 'Baldur Gate 3']);
		expect(rpgSubs[1].records.map(r => r.title)).toEqual(['Elden Ring']);
	});

	it('supports formula properties in primary and secondary grouping', () => {
		const records = [
			makeRecord('Short', { hours: 5, rating: 9 }),
			makeRecord('Long', { hours: 60, rating: 9 }),
		];
		const space = makeSpace({
			bucket: 'if(hours >= 30, "Epic", "Quick")',
		});

		const grouped = buildGroupedRecords(
			records,
			{ property: 'rating', direction: 'desc', subProperty: 'formula.bucket', subDirection: 'asc' },
			space,
			'(Empty)',
		);
		expect(grouped).toHaveLength(1);
		expect(grouped[0].key).toBe('9');
		expect(grouped[0].subGroups?.map(s => s.subKey)).toEqual(['Epic', 'Quick']);
	});
});

describe('LibraryGrouping: pagination and collapse key helpers', () => {
	it('paginates 2-level grouped records cleanly across page boundaries', () => {
		const records = [
			makeRecord('A1', { g: 'Alpha', s: 'S1' }),
			makeRecord('A2', { g: 'Alpha', s: 'S1' }),
			makeRecord('A3', { g: 'Alpha', s: 'S2' }),
			makeRecord('B1', { g: 'Beta', s: 'S1' }),
			makeRecord('B2', { g: 'Beta', s: 'S2' }),
		];
		const grouped = buildGroupedRecords(
			records,
			{ property: 'g', direction: 'asc', subProperty: 's', subDirection: 'asc' },
			makeSpace(),
			'(Empty)',
		);

		const p1 = paginateGroupedRecordsBuckets(grouped, 1, 3);
		expect(p1.totalItems).toBe(5);
		expect(p1.totalPages).toBe(2);
		expect(p1.groups).toHaveLength(1);
		expect(p1.groups[0].key).toBe('Alpha');
		expect(p1.groups[0].subGroups?.map(s => `${s.subKey}:${s.records.length}/${s.totalInSubGroup}`)).toEqual([
			'S1:2/2',
			'S2:1/1',
		]);

		const p2 = paginateGroupedRecordsBuckets(grouped, 2, 3);
		expect(p2.groups).toHaveLength(1);
		expect(p2.groups[0].key).toBe('Beta');
		expect(p2.groups[0].subGroups?.map(s => s.subKey)).toEqual(['S1', 'S2']);
	});

	it('builds distinct, deterministic primary and sub-group collapse keys', () => {
		const pk = makePrimaryGroupKey('v1', 'genres', 'RPG');
		const sk = makeSubGroupKey('v1', 'genres', 'RPG', 'platform', 'PC');
		expect(pk).toBe('v1|genres|RPG');
		expect(sk).toBe('v1|genres|RPG::platform|PC');
		expect(pk).not.toBe(sk);
	});
});
