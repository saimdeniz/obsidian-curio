import { describe, expect, it } from 'vitest';
import { normalizeToFiveStars } from '../src/core/RatingUtils';
import { aggregateDiscreteScores } from '../src/core/aggregation/ScoreAggregator';
import { cleanExtractedMarkdown, extractHeadingSection, extractMeaningfulBody } from '../src/core/NotesExtractor';
import { buildDiaryEventStream, parseDiaryRecords } from '../src/views/diary/DiaryIndex';
import type { PropertyDescriptor, SpaceConfig, VaultRecord } from '../src/types';

function makeRecord(id: string, fields: Record<string, unknown>): VaultRecord {
	return {
		filePath: `Archive/${id}.md`,
		basename: id,
		title: id,
		fields,
		fileFields: { 'file.name': id, 'file.folder': 'Archive', 'file.mtime': '2026-04-01' },
	};
}

describe('RatingUtils.normalizeToFiveStars', () => {
	it('converts 10-point, 100-point, and 5-point scales accurately to 0.5-star increments', () => {
		expect(normalizeToFiveStars(10, 10)).toBe(5);
		expect(normalizeToFiveStars(9, 10)).toBe(4.5);
		expect(normalizeToFiveStars(7, 10)).toBe(3.5);
		expect(normalizeToFiveStars(85, 100)).toBe(4.5);
		expect(normalizeToFiveStars(70, 100)).toBe(3.5);
		expect(normalizeToFiveStars(4.5, 5)).toBe(4.5);
		expect(normalizeToFiveStars(null, 10)).toBeNull();
		expect(normalizeToFiveStars('', 10)).toBeNull();
		expect(normalizeToFiveStars(15, 10)).toBe(5);
	});
});

describe('ScoreAggregator.aggregateDiscreteScores', () => {
	it('orders integer scores 1..10, fills gaps, computes average, mode, and top-tier share', () => {
		const recs = [
			makeRecord('A', { score: 8 }),
			makeRecord('B', { score: 8 }),
			makeRecord('C', { score: 10 }),
			makeRecord('D', { score: 6 }),
			makeRecord('E', { score: null }),
		];
		const res = aggregateDiscreteScores(recs, 'score', {}, 10);
		expect(res.total).toBe(4);
		expect(res.missingCount).toBe(1);
		expect(res.buckets).toHaveLength(10);
		expect(res.buckets[0].value).toBe(1);
		expect(res.buckets[9].value).toBe(10);
		expect(res.average).toBe(8);
		expect(res.modeValue).toBe(8);
		expect(res.modeCount).toBe(2);
		expect(res.topTierCount).toBe(1); // 10 >= 9
		expect(res.topTierPct).toBe(25);
	});

	it('bins wide decimal 0-100 ratings into clean equal-width buckets instead of noisy decimals', () => {
		const recs = Array.from({ length: 20 }, (_, i) =>
			makeRecord(`G${i}`, { onlineRating: 35.4 + i * 3.1 }),
		);
		const res = aggregateDiscreteScores(recs, 'onlineRating', {});
		expect(res.binned).toBe(true);
		expect(res.buckets.length).toBeLessThanOrEqual(12);
		expect(res.buckets.every(b => b.label.includes('–'))).toBe(true);
	});
});

describe('NotesExtractor pure helpers', () => {
	it('treats boilerplate "## Notes\\n---" as empty so template clutter is hidden', () => {
		const md = `---\ntitle: Sample\n---\n# Sample\n---\n## Summary\n---\nSome summary.\n\n## Notes\n---`;
		expect(extractHeadingSection(md, 'Notes')).toBe('');
		expect(cleanExtractedMarkdown('---\n\n<!-- placeholder -->\n---')).toBe('');
	});

	it('extracts written notes under a heading including sub-headings and stops at the next peer heading', () => {
		const md = `# Title\n## Summary\nIntro\n## Notes\n---\nGreat pacing overall.\n### Highlights\n- Sharp art direction\n## Links\nhttps://example.com`;
		const out = extractHeadingSection(md, 'notes');
		expect(out).toContain('Great pacing overall.');
		expect(out).toContain('### Highlights');
		expect(out).not.toContain('https://example.com');
	});

	it('extracts meaningful body when full-body mode is selected', () => {
		const md = `---\ntitle: Book\n---\n# Book\n---\n![[cover.webp]]\n\nLoved the ending.`;
		expect(extractMeaningfulBody(md)).toBe('Loved the ending.');
	});
});

describe('DiaryIndex rating sort', () => {
	it('sorts History events by rating descending while keeping unrated items last', () => {
		const space: SpaceConfig = {
			id: 'sp-1',
			name: 'Reading',
			source: { mode: 'folder', value: 'Archive' },
			roles: {},
			features: {
				calendarEnabled: true,
				diaryEnabled: true,
				diaryStartDate: 'startDate',
				diaryEndDate: 'endDate',
				diaryRatingField: 'personalRating',
				diaryRatingScale: 10,
			},
			globalFilters: { logic: 'and', rules: [] },
			formulas: {},
			indexStrip: [],
			widgets: [],
			baseViews: [],
		};
		const schema: PropertyDescriptor[] = [
			{ key: 'startDate', type: 'date', kind: 'note', coverage: 1, sampleValues: [] },
			{ key: 'endDate', type: 'date', kind: 'note', coverage: 1, sampleValues: [] },
			{ key: 'personalRating', type: 'number', kind: 'note', coverage: 1, sampleValues: [] },
		];
		const recs = [
			makeRecord('Low', { endDate: '2026-04-03', personalRating: 6 }),
			makeRecord('High', { endDate: '2026-04-01', personalRating: 9.5 }),
			makeRecord('Unrated', { endDate: '2026-04-05' }),
		];
		const { parsed } = parseDiaryRecords(space, recs, schema, 'startDate', 'endDate');
		const { events } = buildDiaryEventStream(parsed, 'completed', 'rating-desc');
		expect(events.map(e => e.rec.title)).toEqual(['High', 'Low', 'Unrated']);
		expect(events[0].ratingStars).toBe(5);
	});
});
