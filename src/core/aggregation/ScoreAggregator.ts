import type { VaultRecord } from '../../types';
import { toNumber } from '../DateUtils';
import { FormulaEngine } from '../FormulaEngine';

export interface ScoreBucket {
	value: number;
	rangeEnd?: number; // Defined when values are binned into clean range buckets (e.g. 70–79)
	label: string;
	count: number;
	pct: number;
}

export interface DiscreteScoreResult {
	buckets: ScoreBucket[];
	total: number;
	missingCount: number;
	average: number;
	minVal: number;
	maxVal: number;
	modeValue: number | null;
	modeLabel: string;
	modeCount: number;
	topTierThreshold: number;
	topTierCount: number;
	topTierPct: number;
	binned: boolean;
}

/**
 * Pure aggregator for numeric score distributions (1–10 ratings, 1–5 stars, or 0–100 decimal scores).
 * - Small integer ranges (<= 20): renders exact ascending integer steps (1..10) filling empty gaps.
 * - Continuous / decimal / wide ranges (e.g. 0–100 onlineRating): groups cleanly into 10-step or 5-step range bins!
 */
export function aggregateDiscreteScores(
	records: VaultRecord[],
	field: string,
	formulas: Record<string, string>,
	hintScaleMax?: number,
): DiscreteScoreResult {
	const values: number[] = [];
	const counts = new Map<number, number>();
	let total = 0;
	let sum = 0;
	let missingCount = 0;
	let minVal = Infinity;
	let maxVal = -Infinity;
	let allIntegers = true;

	for (const r of records) {
		const raw = FormulaEngine.getRecordValue(r, field, formulas);
		const n = toNumber(raw);
		if (n === null || !Number.isFinite(n)) {
			missingCount++;
			continue;
		}
		values.push(n);
		const key = Math.round(n * 10) / 10;
		if (!Number.isInteger(key)) allIntegers = false;
		counts.set(key, (counts.get(key) ?? 0) + 1);
		total++;
		sum += n;
		if (key < minVal) minVal = key;
		if (key > maxVal) maxVal = key;
	}

	if (total === 0) {
		return {
			buckets: [],
			total: 0,
			missingCount,
			average: 0,
			minVal: 0,
			maxVal: 0,
			modeValue: null,
			modeLabel: '—',
			modeCount: 0,
			topTierThreshold: 0,
			topTierCount: 0,
			topTierPct: 0,
			binned: false,
		};
	}

	const effectiveMax = hintScaleMax && hintScaleMax >= maxVal && hintScaleMax <= 20 && minVal >= 0
		? hintScaleMax
		: maxVal;
	const effectiveMin = allIntegers && minVal >= 1 && effectiveMax <= 20 ? 1 : minVal;

	const buckets: ScoreBucket[] = [];
	let binned = false;

	if (allIntegers && effectiveMax - effectiveMin <= 20) {
		for (let v = effectiveMin; v <= effectiveMax; v++) {
			const count = counts.get(v) ?? 0;
			buckets.push({ value: v, label: String(v), count, pct: (count / total) * 100 });
		}
	} else if (counts.size <= 22 && (maxVal - minVal) <= 20) {
		// Small discrete half-step ratings (e.g. 0.5..5.0 or 0.5..10.0 in 0.5 increments)
		const sortedKeys = [...counts.keys()].sort((a, b) => a - b);
		for (const v of sortedKeys) {
			const count = counts.get(v) ?? 0;
			buckets.push({
				value: v,
				label: Number.isInteger(v) ? String(v) : v.toFixed(1),
				count,
				pct: (count / total) * 100,
			});
		}
	} else {
		// Continuous or wide numeric scale (e.g., 0–100 decimal ratings) -> crisp 10 equal-step bins!
		binned = true;
		const isPercentLike = minVal >= 0 && maxVal <= 100;
		const rangeMin = isPercentLike ? Math.floor(minVal / 10) * 10 : Math.floor(minVal);
		const rangeMax = isPercentLike ? Math.max(rangeMin + 10, Math.ceil(maxVal / 10) * 10) : Math.ceil(maxVal);
		const rawSpan = Math.max(1, rangeMax - rangeMin);
		const step = isPercentLike ? (rawSpan <= 50 ? 5 : 10) : Math.max(1, Math.ceil(rawSpan / 10));
		const binCount = Math.min(12, Math.max(2, Math.ceil(rawSpan / step)));

		const binCounts = new Array<number>(binCount).fill(0);
		for (const n of values) {
			const idx = Math.min(binCount - 1, Math.max(0, Math.floor((n - rangeMin) / step)));
			binCounts[idx]++;
		}
		for (let i = 0; i < binCount; i++) {
			const lo = rangeMin + i * step;
			const hi = Math.min(rangeMax, lo + step);
			const count = binCounts[i];
			buckets.push({
				value: lo,
				rangeEnd: hi,
				label: `${lo}–${hi}`,
				count,
				pct: (count / total) * 100,
			});
		}
	}

	let modeValue: number | null = null;
	let modeLabel = '—';
	let modeCount = 0;
	for (const b of buckets) {
		if (b.count > modeCount) {
			modeCount = b.count;
			modeValue = b.value;
			modeLabel = b.label;
		}
	}

	const span = Math.max(1, effectiveMax - effectiveMin);
	const topTierThreshold = effectiveMin + span * 0.8;
	let topTierCount = 0;
	for (const n of values) {
		if (n >= topTierThreshold) topTierCount++;
	}

	return {
		buckets,
		total,
		missingCount,
		average: sum / total,
		minVal: effectiveMin,
		maxVal: effectiveMax,
		modeValue,
		modeLabel,
		modeCount,
		topTierThreshold,
		topTierCount,
		topTierPct: (topTierCount / total) * 100,
		binned,
	};
}
