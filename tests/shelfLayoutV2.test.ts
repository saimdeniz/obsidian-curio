import { describe, expect, it } from 'vitest';
import {
	buildPackedShelfRows,
	clampPropBrightness,
	clampPropHeight,
	resolveBookSpineFinish,
	resolveBookSpineTypo,
	sanitizeShelfPropList,
	SHELF_LEAN_MIN_FREE_PX,
} from '../src/core/ShelfLayout';
import {
	normalizeShelfSpineColorMode,
	resolveShelfCoverArtBand,
	resolveSpineColor,
} from '../src/core/CoverStudio';
import type { ShelfPropConfig, VaultRecord } from '../src/types';

function makeRec(id: string, title = id): VaultRecord {
	return {
		filePath: `books/${id}.md`,
		basename: id,
		title,
		fields: {},
		fileFields: {},
	};
}

describe('ShelfLayout v2', () => {
	it('deterministically distributes Mixed book finishes across all 4 physical finishes', () => {
		const seen = new Set<string>();
		for (let i = 0; i < 40; i++) {
			const fin = resolveBookSpineFinish('mixed', `Book Title Number ${i}`);
			seen.add(fin);
		}
		expect(seen.has('ribbed')).toBe(true);
		expect(seen.has('linen')).toBe(true);
		expect(seen.has('foil')).toBe(true);
		expect(seen.has('matte')).toBe(true);
		expect(resolveBookSpineFinish('ribbed', 'Anything')).toBe('ribbed');
	});

	it('packs horizontal stacks and anchors perched figures onto the exact stack', () => {
		const records = Array.from({ length: 12 }, (_, i) => makeRec(`b${i}`, `Book ${i}`));
		const widthByPath = new Map(records.map(r => [r.filePath, 38]));
		const faceOutByPath = new Map<string, string>();
		const perched: ShelfPropConfig = {
			id: 'fig-1',
			label: 'Momo',
			imagePath: 'attachments/momo.png',
			height: 128,
			stand: 'acrylic',
			anchor: { kind: 'on_stack', recordPath: records[2].filePath },
		};

		const rows = buildPackedShelfRows({
			items: records,
			availRowWidth: 720,
			mode: 'bookshelf',
			groupKey: '',
			widthByPath,
			faceOutByPath,
			horizontalStacks: true,
			leanEndBook: true,
			props: [perched],
		});

		const stackEntry = rows.flatMap(r => r.entries).find(e => e.kind === 'stack' && e.anchorPath === records[2].filePath);
		expect(stackEntry).toBeDefined();
		if (stackEntry && stackEntry.kind === 'stack') {
			expect(stackEntry.records.length).toBeGreaterThanOrEqual(2);
			expect(stackEntry.topProps.map(p => p.id)).toEqual(['fig-1']);
		}
	});

	it('inserts inline figures right after target records and reserves width so rows flow without overflow', () => {
		const records = Array.from({ length: 8 }, (_, i) => makeRec(`g${i}`, `Game ${i}`));
		const widthByPath = new Map(records.map(r => [r.filePath, 34]));
		const inlineFig: ShelfPropConfig = {
			id: 'fig-kratos',
			label: 'Kratos',
			imagePath: 'attachments/kratos.png',
			height: 160,
			anchor: { kind: 'after_record', recordPath: records[1].filePath },
		};

		const rows = buildPackedShelfRows({
			items: records,
			availRowWidth: 260,
			mode: 'gameshelf_spine',
			groupKey: '',
			widthByPath,
			faceOutByPath: new Map(),
			horizontalStacks: false,
			leanEndBook: true,
			props: [inlineFig],
		});

		const flat = rows.flatMap(r => r.entries);
		const g1Idx = flat.findIndex(e => e.kind === 'record' && e.rec.filePath === records[1].filePath);
		expect(flat[g1Idx + 1]?.kind).toBe('prop');
		// Verify no single row exceeds width budget (when > 1 item)
		for (const r of rows) {
			if (r.entries.length > 1) {
				expect(r.usedWidth).toBeLessThanOrEqual(260);
			}
		}
	});

	it('only leans the last book/case when exact trig clearance is available and no shelf_end prop blocks it', () => {
		const records = [makeRec('a', 'A'), makeRec('b', 'B'), makeRec('c', 'C')];
		const widthByPath = new Map(records.map(r => [r.filePath, 40]));

		// Tight row: usedWidth = 40*3 + 4*2 = 128; avail = 140 => free = 12 < SHELF_LEAN_MIN_FREE_PX
		const tightRows = buildPackedShelfRows({
			items: records,
			availRowWidth: 140,
			mode: 'bookshelf',
			groupKey: '',
			widthByPath,
			faceOutByPath: new Map(),
			horizontalStacks: false,
			leanEndBook: true,
		});
		expect(tightRows[0].canLeanLast).toBe(false);

		// Spacious row: free = 300 - 128 = 172 >= SHELF_LEAN_MIN_FREE_PX
		const spaciousRows = buildPackedShelfRows({
			items: records,
			availRowWidth: 128 + SHELF_LEAN_MIN_FREE_PX + 10,
			mode: 'bookshelf',
			groupKey: '',
			widthByPath,
			faceOutByPath: new Map(),
			horizontalStacks: false,
			leanEndBook: true,
		});
		expect(spaciousRows[0].canLeanLast).toBe(true);
	});

	it('sanitizes shelf prop lists cleanly for backup/restore', () => {
		expect(clampPropHeight(500)).toBe(188);
		expect(clampPropHeight(10)).toBe(72);
		expect(clampPropBrightness(200)).toBe(108);

		const cleaned = sanitizeShelfPropList([
			{
				id: 'p1',
				label: '  Kratos ',
				imagePath: 'attachments/kratos.png',
				height: 170,
				stand: 'acrylic',
				flipX: true,
				brightness: 95,
				anchor: { kind: 'after_record', recordPath: 'games/gow.md' },
			},
			{ id: '', imagePath: 'bad.png', anchor: { kind: 'shelf_end', rowIndex: 0 } },
			{ id: 'p2', imagePath: 'attachments/momo.png', anchor: { kind: 'invalid' } },
		]);
		expect(cleaned).toHaveLength(1);
		expect(cleaned?.[0]).toEqual({
			id: 'p1',
			label: 'Kratos',
			imagePath: 'attachments/kratos.png',
			height: 170,
			stand: 'acrylic',
			flipX: true,
			brightness: 95,
			anchor: { kind: 'after_record', recordPath: 'games/gow.md' },
		});
	});

	it('decouples coverArtBand from spineColorMode, migrates legacy cover_band, and varies publisher typography', () => {
		expect(normalizeShelfSpineColorMode('cover_band')).toBe('cover');
		expect(resolveShelfCoverArtBand({ spineColorMode: 'cover_band' })).toBe(true);
		expect(resolveShelfCoverArtBand({ spineColorMode: 'stripe', coverArtBand: true })).toBe(true);
		expect(resolveShelfCoverArtBand({ spineColorMode: 'palette', coverArtBand: false })).toBe(false);

		const resolved = resolveSpineColor({
			mode: 'cover',
			titleSeed: 'Dune',
			coverColor: '#7b3a22',
		});
		expect(resolved.bg).toBe('#7b3a22');

		const typos = new Set<string>();
		for (let i = 0; i < 30; i++) typos.add(resolveBookSpineTypo(`Title ${i}`));
		expect(typos.size).toBe(3);
	});

	it('reserves exact right-hand width for shelf_end figures so books never clip past the cabinet rail', () => {
		const records = Array.from({ length: 14 }, (_, i) => makeRec(`r${i}`, `Book ${i}`));
		const widthByPath = new Map(records.map(r => [r.filePath, 40]));
		const endFig: ShelfPropConfig = {
			id: 'fig-end',
			label: 'Kratos',
			imagePath: 'attachments/kratos.png',
			height: 160,
			anchor: { kind: 'shelf_end', rowIndex: 0 },
		};

		const rows = buildPackedShelfRows({
			items: records,
			availRowWidth: 360,
			mode: 'bookshelf',
			groupKey: '',
			widthByPath,
			faceOutByPath: new Map(),
			horizontalStacks: false,
			leanEndBook: true,
			props: [endFig],
		});

		expect(rows.length).toBeGreaterThanOrEqual(2);
		expect(rows[0].endProps.map(p => p.id)).toEqual(['fig-end']);
		// Row 0 must pack fewer books than Row 1 because the right-hand figure reserves width
		expect(rows[0].entries.length).toBeLessThan(rows[1].entries.length);
		expect(rows[0].usedWidth).toBeLessThanOrEqual(360 - 90);
	});
});
