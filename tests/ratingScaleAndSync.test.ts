import { describe, expect, it } from 'vitest';
import type { VaultRecord } from '../src/types';
import {
	convertRatingValue,
	exactFiveStars,
	planRatingScaleConversion,
} from '../src/core/RatingUtils';
import { aggregateDiscreteScores } from '../src/core/aggregation/ScoreAggregator';

function makeRec(idx: number, rating: unknown): VaultRecord {
	return {
		filePath: `Films/Film ${idx}.md`,
		basename: `Film ${idx}`,
		title: `Film ${idx}`,
		fields: rating === undefined ? {} : { rating },
		fileFields: { 'file.name': `Film ${idx}`, 'file.folder': 'Films', 'file.ext': 'md' },
	};
}

describe('Exact fractional star math & half-step 10-point score aggregation', () => {
	it('computes exact proportional 0..5 star fill without half-star rounding distortion', () => {
		expect(exactFiveStars(7.5, 10)).toBe(3.75);
		expect(exactFiveStars(8.5, 10)).toBe(4.25);
		expect(exactFiveStars(9.5, 10)).toBe(4.75);
		expect(exactFiveStars(0.5, 10)).toBe(0.25);
		expect(exactFiveStars(10, 10)).toBe(5);
		expect(exactFiveStars(55, 100)).toBe(2.75);
		expect(exactFiveStars(null, 10)).toBeNull();
	});

	it('keeps full 0.5-increment /10 ratings (up to 20 distinct values) discrete in ScoreAggregator', () => {
		const scores = [
			0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5,
			5.5, 6, 6.5, 7, 7.5, 8, 8.5, 9, 9.5, 10,
		];
		const recs = scores.map((s, i) => makeRec(i, s));
		const res = aggregateDiscreteScores(recs, 'rating', {}, 10);

		expect(res.binned).toBe(false);
		expect(res.buckets.length).toBe(20);
		expect(res.buckets.map(b => b.label)).toContain('7.5');
		expect(res.buckets.map(b => b.label)).toContain('9.5');
	});
});

describe('Bulk Rating Scale Converter (pure math & dry-run plan)', () => {
	it('converts ratings accurately across scales and rounding steps', () => {
		expect(convertRatingValue(8.5, 10, 5, 0.25)).toBe(4.25);
		expect(convertRatingValue(8.5, 10, 5, 0.5)).toBe(4.5);
		expect(convertRatingValue(7, 10, 5, 0.5)).toBe(3.5);
		expect(convertRatingValue(8.5, 10, 100, 1)).toBe(85);
		expect(convertRatingValue(75, 100, 10, 0.5)).toBe(7.5);
		expect(convertRatingValue(12, 10, 5, 0.5)).toBe(5); // clamped
	});

	it('builds an accurate dry-run plan skipping unrated notes and flagging out-of-range scores', () => {
		const recs = [
			makeRec(1, 8.5),
			makeRec(2, 10),
			makeRec(3, undefined),
			makeRec(4, 12), // out of range for /10
			makeRec(5, 0),  // 0 -> 0 unchanged
		];
		const plan = planRatingScaleConversion(recs, 'rating', 10, 5, 0.25);

		expect(plan.skippedUnrated).toBe(1);
		expect(plan.unchanged).toBe(1);
		expect(plan.outOfRangeCount).toBe(1);
		expect(plan.updates.map(u => [u.before, u.after])).toEqual([
			[8.5, 4.25],
			[10, 5],
			[12, 5],
		]);
	});
});
