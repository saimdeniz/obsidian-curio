import { describe, expect, it } from 'vitest';
import {
	collectCoverPropertyValues,
	normalizeCoverBadgeSize,
	normalizeCoverMultiValueMax,
	normalizeCoverMultiValueStyle,
	resolveCoverSlotValues,
} from '../src/core/CoverStudio';
import { Aggregator } from '../src/core/Aggregator';
import { SpaceIndex } from '../src/core/SpaceIndex';
import {
	addMultiSelectValue,
	formatInspectorFieldLabel,
	normalizeMultiSelectValues,
	toggleMultiSelectValue,
} from '../src/ui/inspector/InspectorStudioView';
import { getSpaceNoteHeadings, writeNoteContent } from '../src/core/NotesExtractor';
import type { CoverSlotConfig, CoverStudioConfig, SpaceConfig, VaultRecord } from '../src/types';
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
});
