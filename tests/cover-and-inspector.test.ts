import { describe, expect, it } from 'vitest';
import {
	collectCoverPropertyValues,
	EDITORIAL_SPINE_PALETTE,
	normalizeCoverBadgeSize,
	normalizeCoverMultiValueMax,
	normalizeCoverMultiValueStyle,
	normalizeCoverSampledHex,
	normalizeShelfSpineColorMode,
	packShelfRows,
	pickEditorialSpineColor,
	resolveCoverSlotValues,
	resolveSpineColor,
	varyHexLightness,
} from '../src/core/CoverStudio';
import { sampleDominantHexFromPixels } from '../src/core/CoverColorExtractor';
import { Aggregator } from '../src/core/Aggregator';
import {
	buildPrefixOffsets,
	computeCardGridColumns,
	computeVirtualRange,
	estimateCardRowHeight,
} from '../src/ui/primitives/VirtualList';
import { hexToHsv, hsvToHex } from '../src/ui/primitives/ColorPicker';
import {
	buildTableGridTemplate,
	resolveTableColumnWidth,
} from '../src/views/records/VirtualTableRenderer';
import { QueryEngine } from '../src/core/QueryEngine';
import { SpaceIndex } from '../src/core/SpaceIndex';
import { buildTypedPropertyOptions } from '../src/settings/spaces/SpacePropertyOptions';
import {
	addMultiSelectValue,
	formatInspectorFieldLabel,
	normalizeMultiSelectValues,
	toggleMultiSelectValue,
} from '../src/ui/inspector/InspectorStudioView';
import { getSpaceNoteHeadings, writeNoteContent } from '../src/core/NotesExtractor';
import type { CoverSlotConfig, CoverStudioConfig, PropertyDescriptor, SpaceConfig, VaultRecord } from '../src/types';
import type { App, TFile } from 'obsidian';

const slotStorefront: CoverSlotConfig = {
	position: 'top_left',
	property: 'storefront',
	mode: 'logo',
};

describe('CoverStudio badge size & multi-value resolvers', () => {
	it('normalizes badge size, multi-value style, and max visible safely', () => {
		expect(normalizeCoverBadgeSize(undefined)).toBe('auto');
		expect(normalizeCoverBadgeSize('invalid')).toBe('auto');
		expect(normalizeCoverBadgeSize('xs')).toBe('xs');
		expect(normalizeCoverBadgeSize('lg')).toBe('lg');

		expect(normalizeCoverMultiValueStyle(undefined)).toBe('capsule');
		expect(normalizeCoverMultiValueStyle('grid')).toBe('grid');
		expect(normalizeCoverMultiValueStyle('counter')).toBe('counter');

		expect(normalizeCoverMultiValueMax(undefined)).toBe(3);
		expect(normalizeCoverMultiValueMax(0)).toBe(0);
		expect(normalizeCoverMultiValueMax(2)).toBe(2);
		expect(normalizeCoverMultiValueMax(99)).toBe(3);
	});

	it('resolves capsule mode with deduplication, wikilink stripping, hidden filtering, and +N overflow', () => {
		const studio: CoverStudioConfig = {
			multiValueStyle: 'capsule',
			multiValueMax: 2,
			valueStyles: {
				'storefront::epic': { hidden: true },
			},
		};
		const res = resolveCoverSlotValues(
			['[[Steam]]', 'Epic', 'GOG', 'steam', 'Xbox', 'PlayStation'],
			slotStorefront,
			studio,
			String,
		);
		// Epic hidden, duplicate 'steam' removed -> ['Steam', 'GOG', 'Xbox', 'PlayStation']
		expect(res.all).toEqual(['Steam', 'GOG', 'Xbox', 'PlayStation']);
		expect(res.visible).toEqual(['Steam', 'GOG']);
		expect(res.overflowCount).toBe(2);
	});

	it('shows all values with zero overflow in capsule mode when multiValueMax is 0', () => {
		const studio: CoverStudioConfig = {
			multiValueStyle: 'capsule',
			multiValueMax: 0,
		};
		const res = resolveCoverSlotValues(
			['Steam', 'Epic', 'GOG', 'Xbox', 'PlayStation'],
			slotStorefront,
			studio,
			String,
		);
		expect(res.visible).toEqual(['Steam', 'Epic', 'GOG', 'Xbox', 'PlayStation']);
		expect(res.overflowCount).toBe(0);
	});

	it('resolves 2x2 grid mode (4 items fit without overflow; 5+ items use 3 + overflow cell)', () => {
		const studio: CoverStudioConfig = { multiValueStyle: 'grid' };
		const four = resolveCoverSlotValues(['Steam', 'Epic', 'GOG', 'Xbox'], slotStorefront, studio, String);
		expect(four.visible).toEqual(['Steam', 'Epic', 'GOG', 'Xbox']);
		expect(four.overflowCount).toBe(0);

		const five = resolveCoverSlotValues(['Steam', 'Epic', 'GOG', 'Xbox', 'PlayStation'], slotStorefront, studio, String);
		expect(five.visible).toEqual(['Steam', 'Epic', 'GOG']);
		expect(five.overflowCount).toBe(2);
	});

	it('resolves counter mode with 1 primary value and +N overflow', () => {
		const studio: CoverStudioConfig = { multiValueStyle: 'counter' };
		const res = resolveCoverSlotValues(['PlayStation', 'Epic', 'Xbox'], slotStorefront, studio, String);
		expect(res.visible).toEqual(['PlayStation']);
		expect(res.overflowCount).toBe(2);
		expect(res.all).toEqual(['PlayStation', 'Epic', 'Xbox']);
	});
});

describe('InspectorStudioView multi-select list helpers', () => {
	it('normalizes array and scalar fallback values without duplicates', () => {
		expect(normalizeMultiSelectValues(['Steam', 'Epic', 'steam', '  '])).toEqual(['Steam', 'Epic']);
		expect(normalizeMultiSelectValues('Epic')).toEqual(['Epic']);
		expect(normalizeMultiSelectValues(null)).toEqual([]);
	});

	it('toggles values in and out while preserving existing list entries and order', () => {
		const start = ['Steam', 'Epic'];
		const added = toggleMultiSelectValue(start, 'GOG');
		expect(added).toEqual(['Steam', 'Epic', 'GOG']);

		const removed = toggleMultiSelectValue(added, 'epic');
		expect(removed).toEqual(['Steam', 'GOG']);
	});

	it('adds custom values without duplicating existing entries case-insensitively', () => {
		expect(addMultiSelectValue(['Steam'], 'GOG')).toEqual(['Steam', 'GOG']);
		expect(addMultiSelectValue(['Steam'], 'steam')).toEqual(['Steam']);
		expect(addMultiSelectValue(['Steam'], '   ')).toEqual(['Steam']);
	});

	it('formats camelCase, snake_case, and acronym keys into readable Editorial labels', () => {
		expect(formatInspectorFieldLabel('releaseDate')).toBe('Release Date');
		expect(formatInspectorFieldLabel('englishTitle')).toBe('English Title');
		expect(formatInspectorFieldLabel('mainExtraTime')).toBe('Main Extra Time');
		expect(formatInspectorFieldLabel('sourceUrl')).toBe('Source URL');
		expect(formatInspectorFieldLabel('external_id')).toBe('External ID');
		expect(formatInspectorFieldLabel('formula.avgScore')).toBe('ƒ Avg Score');
	});
});

describe('NotesExtractor YAML order preservation', () => {
	it('writes null instead of deleting key when clearing a property-backed note', async () => {
		const fm: Record<string, unknown> = { title: 'Game', notes: 'Great', rating: 9 };
		const mockApp = {
			fileManager: {
				processFrontMatter: async (_file: TFile, fn: (frontmatter: Record<string, unknown>) => void) => {
					fn(fm);
				},
			},
		} as unknown as App;
		const space = {
			features: { notesSourceMode: 'property', notesProperty: 'notes' },
		} as unknown as SpaceConfig;

		await writeNoteContent(mockApp, {} as TFile, space, '   ');
		expect(Object.keys(fm)).toEqual(['title', 'notes', 'rating']);
		expect(fm.notes).toBeNull();
	});

	it('deduplicates configured heading tabs while preserving primary heading first', () => {
		const space = {
			features: {
				notesHeading: 'Notes',
				notesHeadings: ['## Summary', 'notes', 'Review', '  summary  '],
			},
		} as unknown as SpaceConfig;
		expect(getSpaceNoteHeadings(space)).toEqual(['Notes', 'Summary', 'Review']);
	});

	it('writes to a specific extra heading tab without touching other sections', async () => {
		let docText = '---\ntitle: Game\n---\n## Summary\nOld summary.\n\n## Notes\nKeep me.\n';
		const mockApp = {
			vault: {
				process: async (_file: TFile, fn: (raw: string) => string) => {
					docText = fn(docText);
					return docText;
				},
			},
		} as unknown as App;
		const space = {
			features: { notesSourceMode: 'heading', notesHeading: 'Notes', notesHeadings: ['Summary'] },
		} as unknown as SpaceConfig;

		await writeNoteContent(mockApp, {} as TFile, space, 'Updated summary.', 'Summary');
		expect(docText).toContain('Updated summary.');
		expect(docText).toContain('Keep me.');
	});
});

describe('collectCoverPropertyValues & SpaceIndex image cache', () => {
	it('deduplicates list values case-insensitively, strips wikilinks, and merges styled values', () => {
		const mkRec = (storefront: unknown): VaultRecord => ({
			filePath: 'a.md',
			basename: 'a',
			title: 'A',
			fields: { storefront },
			fileFields: {},
		});
		const records = [
			mkRec(['[[Steam]]', 'GOG']),
			mkRec(['steam', '[[Stores/Epic|Epic]]']),
		];
		const out = collectCoverPropertyValues(records, 'storefront', {
			'storefront::itch': { color: '#fa5c5c' },
			'other::ignore': { color: '#000000' },
		});
		expect(out).toEqual([
			{ value: 'Steam', lower: 'steam', count: 2 },
			{ value: 'Epic', lower: 'epic', count: 1 },
			{ value: 'GOG', lower: 'gog', count: 1 },
			{ value: 'itch', lower: 'itch', count: 0 },
		]);
	});

	it('caches resolved remote image URLs and skips oversized data URIs safely', () => {
		const mockApp = {
			metadataCache: { getFirstLinkpathDest: () => null },
			vault: { getAbstractFileByPath: () => null, getResourcePath: () => '' },
		} as unknown as App;
		const index = new SpaceIndex(mockApp);
		expect(index.resolveImageSrc('https://example.com/cover.jpg')).toBe('https://example.com/cover.jpg');
		expect(index.resolveImageSrc('https://example.com/cover.jpg')).toBe('https://example.com/cover.jpg');
		expect(index.resolveImageSrc('   ')).toBeNull();
		const bigDataUri = `data:image/png;base64,${'A'.repeat(600)}`;
		expect(index.resolveImageSrc(bigDataUri)).toBe(bigDataUri);
	});

	it('Aggregator.computeSpaceMetric resolves Space property format & computes totals cleanly', () => {
		const space = {
			formulas: {},
			propertyFormats: {
				playTime: { mode: 'duration_min' },
			},
		} as unknown as SpaceConfig;
		const records: VaultRecord[] = [
			{ filePath: '1.md', basename: '1', title: '1', fields: { playTime: 90 }, fileFields: {} },
			{ filePath: '2.md', basename: '2', title: '2', fields: { playTime: 30 }, fileFields: {} },
		];
		const res = Aggregator.computeSpaceMetric(space, records, {
			field: 'playTime',
			aggregation: 'sum',
		});
		expect(res.numericValue).toBe(120);
		expect(res.display).toBe('2h');
	});

	it('buildTypedPropertyOptions surfaces unknown empty note properties after typed matches without leaking conflicting types', () => {
		const schema: PropertyDescriptor[] = [
			{ key: 'title', kind: 'note', type: 'text', coverage: 1, nonEmptyCount: 10, distinctCount: 10, sampleValues: [] },
			{ key: 'onlineRating', kind: 'note', type: 'number', coverage: 0.9, nonEmptyCount: 9, distinctCount: 6, sampleValues: [] },
			{ key: 'startDate', kind: 'note', type: 'date', coverage: 0, nonEmptyCount: 0, distinctCount: 0, sampleValues: [] },
			{ key: 'readState', kind: 'note', type: 'list', coverage: 0, nonEmptyCount: 0, distinctCount: 0, sampleValues: [] },
			{ key: 'personalRating', kind: 'note', type: 'text', coverage: 0, nonEmptyCount: 0, distinctCount: 0, sampleValues: [] },
			{ key: 'file.mtime', kind: 'file', type: 'date', coverage: 1, sampleValues: [] },
		];
		expect(buildTypedPropertyOptions(schema, 'number', { emptyLabel: 'empty' })).toEqual([
			{ value: 'onlineRating', label: 'onlineRating', meta: undefined },
			{ value: 'personalRating', label: 'personalRating', meta: 'empty' },
		]);
		expect(buildTypedPropertyOptions(schema, 'date', { includeFileProps: true, emptyLabel: 'empty' })).toEqual([
			{ value: 'startDate', label: 'startDate', meta: 'empty' },
			{ value: 'file.mtime', label: 'file.mtime', meta: 'file' },
			{ value: 'personalRating', label: 'personalRating', meta: 'empty' },
		]);
	});
});

describe('Shelf Spine Color Modes, Cover Sampling & Dynamic Row Packing', () => {
	it('normalizes spine color mode safely and picks deterministic editorial colors', () => {
		expect(normalizeShelfSpineColorMode(undefined)).toBe('palette');
		expect(normalizeShelfSpineColorMode('invalid')).toBe('palette');
		expect(normalizeShelfSpineColorMode('cover')).toBe('cover');
		expect(normalizeShelfSpineColorMode('stripe')).toBe('stripe');

		const c1 = pickEditorialSpineColor('Şeker Portakalı');
		const c2 = pickEditorialSpineColor('Şeker Portakalı');
		expect(c1).toBe(c2);
		expect(EDITORIAL_SPINE_PALETTE).toContain(c1);
	});

	it('resolves palette, property-grouped palette, cover, and brand-varied stripe spine colors with contrast ink', () => {
		// Brand/stripe mode produces distinct subtle variations for different titles sharing one brand color
		const b1 = resolveSpineColor({ mode: 'stripe', titleSeed: 'Book Alpha', brandColor: '#8a3b4f' });
		const b2 = resolveSpineColor({ mode: 'stripe', titleSeed: 'Book Beta', brandColor: '#8a3b4f' });
		expect(b1.bg).toMatch(/^#[0-9a-f]{6}$/);
		expect(b2.bg).toMatch(/^#[0-9a-f]{6}$/);
		expect(b1.bg).not.toBe(b2.bg);
		expect(['#ffffff', '#141418']).toContain(b1.ink);

		// Cover mode honors extracted cover color and falls back to editorial palette when absent
		const cov = resolveSpineColor({ mode: 'cover', titleSeed: 'Dune', coverColor: '#2d5949' });
		expect(cov.bg).toBe('#2d5949');
		const covFallback = resolveSpineColor({ mode: 'cover', titleSeed: 'Dune', coverColor: null });
		expect(EDITORIAL_SPINE_PALETTE).toContain(covFallback.bg);

		// Palette mode with custom group color stays valid and computes dark ink on light colors
		const light = resolveSpineColor({
			mode: 'palette',
			titleSeed: 'Light Novel',
			colorPropValue: 'Fantasy',
			colorPropCustomColor: '#e8e0c8',
		});
		expect(light.bg).toMatch(/^#[0-9a-f]{6}$/);
		expect(varyHexLightness('not-hex', 'seed')).toBe('not-hex');
	});

	it('samples dominant chromatic artwork color from pixel buffers while ignoring white backgrounds', () => {
		const size = 16;
		const pixels = new Uint8ClampedArray(size * size * 4);
		for (let i = 0; i < size * size; i++) {
			const isArt = i % 3 === 0;
			pixels[i * 4] = isArt ? 20 : 252;
			pixels[i * 4 + 1] = isArt ? 140 : 252;
			pixels[i * 4 + 2] = isArt ? 110 : 252;
			pixels[i * 4 + 3] = 255;
		}
		const hex = sampleDominantHexFromPixels(pixels, size, size);
		expect(hex).toMatch(/^#[0-9a-f]{6}$/);
		// Normalized green-teal channel should dominate over red
		const r = parseInt(hex!.slice(1, 3), 16);
		const g = parseInt(hex!.slice(3, 5), 16);
		expect(g).toBeGreaterThan(r);
		expect(normalizeCoverSampledHex(0, 0, 0)).toMatch(/^#[0-9a-f]{6}$/);
	});

	it('packs shelf rows dynamically to container width without overflowing', () => {
		const items = [40, 40, 40, 50, 30, 60];
		// Width 130 with 4px gap:
		// Row 1: 40 + 4 + 40 + 4 + 40 = 128 <= 130 -> [40, 40, 40]
		// Row 2: 50 + 4 + 30 = 84; + 4 + 60 = 148 > 130 -> [50, 30]
		// Row 3: [60]
		const rows = packShelfRows(items, 130, (w) => w, 4);
		expect(rows).toEqual([[40, 40, 40], [50, 30], [60]]);
	});

	it('normalizes whitespace and NFC unicode in QueryEngine.groupRecords to prevent duplicate group headers', () => {
		const records: VaultRecord[] = [
			{ filePath: 'a.md', basename: 'a', title: 'A', fields: { publishers: 'Yeditepe Yayınevi' }, fileFields: {} },
			{ filePath: 'b.md', basename: 'b', title: 'B', fields: { publishers: 'Yeditepe  Yayınevi' }, fileFields: {} },
			{ filePath: 'c.md', basename: 'c', title: 'C', fields: { publishers: 'Yeditepe\u00a0Yayınevi ' }, fileFields: {} },
		];
		const groups = QueryEngine.groupRecords(records, { property: 'publishers', direction: 'asc' }, '(Empty)');
		expect(groups).toHaveLength(1);
		expect(groups[0].key).toBe('Yeditepe Yayınevi');
		expect(groups[0].records).toHaveLength(3);
	});
});

describe('Windowed VirtualList pure math helpers', () => {
	it('computes exact prefix offsets and O(log N) visible ranges with overscan', () => {
		const heights = [50, 300, 300, 300, 50, 300, 300, 300];
		const offsets = buildPrefixOffsets(heights);
		expect(offsets).toEqual([0, 50, 350, 650, 950, 1000, 1300, 1600, 1900]);

		// Top of list (viewTop = 0, viewHeight = 500, overscan = 100 / 200) -> maxY = 700 -> rows 0..3
		expect(computeVirtualRange(offsets, 0, 500, 100, 200)).toEqual({ start: 0, end: 3 });

		// Deep jump straight to bottom (viewTop = 1400, viewHeight = 500, overscan = 100 / 100) -> minY = 1300 -> rows 6..7
		expect(computeVirtualRange(offsets, 1400, 500, 100, 100)).toEqual({ start: 6, end: 7 });

		// Empty list safety
		expect(computeVirtualRange([0], 0, 500, 100, 100)).toEqual({ start: 0, end: -1 });
	});

	it('computes responsive card grid columns and realistic row height estimates', () => {
		// 1200px width, 180px cardMin, 16px gap -> floor((1200 + 16) / 196) = 6 columns
		expect(computeCardGridColumns(1200, 180, 16)).toBe(6);
		expect(computeCardGridColumns(300, 180, 16)).toBe(1);

		const hWithImg = estimateCardRowHeight(1200, 6, 1.4, true, 2, 16);
		const hNoImg = estimateCardRowHeight(1200, 6, 1.4, false, 2, 16);
		expect(hWithImg).toBeGreaterThan(hNoImg + 180);
	});

	it('builds Bases-style unified table column templates with type defaults and user resize overrides', () => {
		const types = new Map([
			['releaseDate', 'date' as const],
			['developers', 'list' as const],
			['played', 'boolean' as const],
		]);
		expect(resolveTableColumnWidth('__title__', 'text').minPx).toBe(240);
		expect(resolveTableColumnWidth('played', 'boolean').minPx).toBe(92);
		expect(resolveTableColumnWidth('developers', 'list', { developers: 310 })).toEqual({ minPx: 310, track: '310px' });

		const tpl = buildTableGridTemplate(['__title__', 'releaseDate', 'developers', 'played'], types, { releaseDate: 150 });
		expect(tpl.minWidthPx).toBe(240 + 150 + 210 + 92);
		expect(tpl.gridTemplate).toContain('150px');
		expect(tpl.gridTemplate).toContain('minmax(240px, 1.85fr)');
	});

	it('maps 2D ColorPicker HSV corners accurately to pure white, pure black, and vivid hues', () => {
		// Top-left (S=0, V=100) -> Pure White
		expect(hsvToHex(210, 0, 100)).toBe('#ffffff');
		// Bottom edge (any H/S, V=0) -> Pure Black
		expect(hsvToHex(210, 100, 0)).toBe('#000000');
		expect(hsvToHex(0, 0, 0)).toBe('#000000');
		// Top-right (S=100, V=100) -> Pure Vivid Hue
		expect(hsvToHex(0, 100, 100)).toBe('#ff0000');
		expect(hsvToHex(120, 100, 100)).toBe('#00ff00');
		expect(hsvToHex(240, 100, 100)).toBe('#0000ff');
		// Round-trip parsing
		expect(hexToHsv('#000000')).toEqual({ h: 0, s: 0, v: 0 });
		expect(hexToHsv('#ffffff')).toEqual({ h: 0, s: 0, v: 100 });
		expect(hexToHsv('#0000ff')).toEqual({ h: 240, s: 100, v: 100 });
		expect(hexToHsv('invalid')).toBeNull();
	});
});
