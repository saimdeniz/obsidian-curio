import type { NumberFormatConfig, PropertyDescriptor, VaultRecord } from '../../types';
import { daysBetweenInclusive, extractDate, toNumber } from '../DateUtils';
import { FormulaEngine } from '../FormulaEngine';
import { formatScaledNumber } from '../NumberFormat';
import { isValueEmpty } from '../QueryEngine';
import { percentile, type NumericStats } from './MetricAggregator';

export interface DistributionEntry {
	label: string;
	value: number;
	percent: number;
}

export interface DistributionResult {
	entries: DistributionEntry[];
	allEntries: DistributionEntry[];
	totalDistinct: number;
	total: number;
	missingCount: number;
}

export interface HistogramBucket {
	label: string;
	min: number;
	max: number;
	count: number;
	overflow?: boolean;
}

export interface HistogramResult {
	buckets: HistogramBucket[];
	stats: NumericStats;
	unitSuffix: string;
}

export interface FunnelStage {
	label: string;
	count: number;
	percent: number;
}

export interface CoverageEntry {
	key: string;
	filled: number;
	total: number;
	percent: number;
}

/** Category distribution (count or weighted by optional numeric/formula field). */
export function distribution(
	records: VaultRecord[],
	field: string,
	options?: {
		topN?: number;
		weightField?: string;
		includeValues?: string[];
		excludeValues?: string[];
		formulas?: Record<string, string>;
	},
): DistributionResult {
	const topN = options?.topN ?? 12;
	const weightField = options?.weightField;
	const formulas = options?.formulas;
	const included = new Set((options?.includeValues ?? []).map(v => v.trim().toLowerCase()).filter(Boolean));
	const excluded = new Set((options?.excludeValues ?? []).map(v => v.trim().toLowerCase()).filter(Boolean));

	const counts = new Map<string, number>();
	let missingCount = 0;

	for (const r of records) {
		const raw = FormulaEngine.getRecordValue(r, field, formulas);
		if (isValueEmpty(raw)) {
			missingCount++;
			continue;
		}
		const weight = weightField
			? toNumber(FormulaEngine.getRecordValue(r, weightField, formulas), 0)
			: 1;
		if (weight <= 0) continue;

		const items = Array.isArray(raw)
			? raw.map(v => String(v ?? '').trim()).filter(Boolean)
			: [String(raw).trim()].filter(Boolean);

		for (const item of items) {
			const norm = item.toLowerCase();
			if (included.size && !included.has(norm)) continue;
			if (excluded.size && excluded.has(norm)) continue;
			counts.set(item, (counts.get(item) ?? 0) + weight);
		}
	}

	const allSorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
	const allTotal = allSorted.reduce((acc, [, v]) => acc + v, 0);
	const allEntries: DistributionEntry[] = allSorted.map(([label, value]) => ({
		label,
		value: Math.round(value * 100) / 100,
		percent: allTotal > 0 ? Math.round((value / allTotal) * 100) : 0,
	}));

	const sliced = topN > 0 ? allEntries.slice(0, topN) : allEntries;
	return {
		entries: sliced,
		allEntries,
		totalDistinct: allEntries.length,
		total: Math.round(allTotal * 100) / 100,
		missingCount,
	};
}

/** Histogram buckets + Median / P75 / P90 stats for numeric OR date-span (end - start). */
export function histogram(
	records: VaultRecord[],
	field: string,
	options?: {
		rangeStartField?: string;
		bucketCount?: number;
		trimOutliers?: boolean;
		numberFormat?: NumberFormatConfig;
		formulas?: Record<string, string>;
	},
): HistogramResult {
	const formulas = options?.formulas;
	const rangeStart = options?.rangeStartField;
	const fmt = rangeStart ? undefined : options?.numberFormat;
	const values: number[] = [];
	let missingCount = 0;
	let unitSuffix = '';

	if (rangeStart) {
		unitSuffix = 'd';
		for (const r of records) {
			const dStart = extractDate(FormulaEngine.getRecordValue(r, rangeStart, formulas));
			const dEnd = extractDate(FormulaEngine.getRecordValue(r, field, formulas));
			if (!dStart || !dEnd) { missingCount++; continue; }
			values.push(daysBetweenInclusive(dStart, dEnd));
		}
	} else {
		for (const r of records) {
			const n = toNumber(FormulaEngine.getRecordValue(r, field, formulas), NaN);
			if (isNaN(n)) { missingCount++; continue; }
			values.push(n);
		}
	}

	if (!values.length) {
		return {
			buckets: [],
			stats: { sum: 0, avg: 0, min: 0, max: 0, median: 0, p75: 0, p90: 0, count: 0, missingCount },
			unitSuffix,
		};
	}

	const sorted = [...values].sort((a, b) => a - b);
	const sum = values.reduce((a, b) => a + b, 0);
	const min = sorted[0];
	const max = sorted[sorted.length - 1];
	const round1 = (x: number) => Math.round(x * 10) / 10;

	const stats: NumericStats = {
		sum: round1(sum),
		avg: round1(sum / values.length),
		min: round1(min),
		max: round1(max),
		median: round1(percentile(sorted, 0.5)),
		p75: round1(percentile(sorted, 0.75)),
		p90: round1(percentile(sorted, 0.9)),
		count: values.length,
		missingCount,
	};

	const fmtBound = (v: number): string => {
		if (fmt && fmt.mode !== 'raw') {
			return formatScaledNumber(v, { ...fmt, decimals: fmt.decimals ?? 0 }, { compact: true });
		}
		return `${Math.round(v)}${unitSuffix}`;
	};

	const k = Math.max(3, Math.min(8, options?.bucketCount ?? 6));
	const span = max - min;
	if (span === 0) {
		return {
			buckets: [{ label: fmtBound(min), min, max, count: values.length }],
			stats,
			unitSuffix,
		};
	}

	const p95 = percentile(sorted, 0.95);
	const useOutlierClamp = Boolean(options?.trimOutliers && values.length >= 8 && p95 > min && max > p95 * 1.6);

	if (useOutlierClamp) {
		const mainCount = k - 1;
		const step = (p95 - min) / mainCount;
		const buckets: HistogramBucket[] = Array.from({ length: mainCount }, (_, i) => {
			const bMin = min + i * step;
			const bMax = i === mainCount - 1 ? p95 : min + (i + 1) * step;
			return {
				label: `${fmtBound(bMin)}–${fmtBound(bMax)}`,
				min: bMin,
				max: bMax,
				count: 0,
			};
		});
		buckets.push({
			label: `${fmtBound(p95)}+`,
			min: p95,
			max,
			count: 0,
			overflow: true,
		});

		for (const v of values) {
			if (v > p95) {
				buckets[buckets.length - 1].count++;
			} else {
				let idx = Math.floor((v - min) / step);
				if (idx >= mainCount) idx = mainCount - 1;
				if (idx < 0) idx = 0;
				buckets[idx].count++;
			}
		}
		return { buckets, stats, unitSuffix };
	}

	const step = span / k;
	const buckets: HistogramBucket[] = Array.from({ length: k }, (_, i) => {
		const bMin = min + i * step;
		const bMax = i === k - 1 ? max : min + (i + 1) * step;
		return {
			label: `${fmtBound(bMin)}–${fmtBound(bMax)}`,
			min: bMin,
			max: bMax,
			count: 0,
		};
	});

	for (const v of values) {
		let idx = Math.floor((v - min) / step);
		if (idx >= k) idx = k - 1;
		if (idx < 0) idx = 0;
		buckets[idx].count++;
	}

	return { buckets, stats, unitSuffix };
}

/** Stage Progression Funnel for ordered categorical stages (or top values if unspecified). */
export function funnel(
	records: VaultRecord[],
	field: string,
	stages?: string[],
	formulas?: Record<string, string>,
): { stages: FunnelStage[]; missingCount: number } {
	const counts = new Map<string, number>();
	let missingCount = 0;
	for (const r of records) {
		const raw = FormulaEngine.getRecordValue(r, field, formulas);
		if (isValueEmpty(raw)) { missingCount++; continue; }
		const v = Array.isArray(raw) ? String(raw[0] ?? '').trim() : String(raw).trim();
		if (!v) { missingCount++; continue; }
		counts.set(v, (counts.get(v) ?? 0) + 1);
	}

	const orderedLabels = stages && stages.length > 0
		? stages
		: [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k]) => k);

	const base = Math.max(1, records.length);
	const result: FunnelStage[] = orderedLabels.map(lbl => {
		let c = 0;
		for (const [k, v] of counts.entries()) {
			if (k.toLowerCase() === lbl.toLowerCase()) c += v;
		}
		return { label: lbl, count: c, percent: Math.round((c / base) * 100) };
	});

	return { stages: result, missingCount };
}

/** Property completeness percentages across a Space's discovered note properties. */
export function coverage(records: VaultRecord[], schema: PropertyDescriptor[], maxFields = 12): CoverageEntry[] {
	const total = records.length;
	if (!total) return [];
	return schema
		.filter(p => p.kind === 'note')
		.slice(0, maxFields)
		.map(p => {
			let filled = 0;
			for (const r of records) {
				if (!isValueEmpty(r.fields[p.key])) filled++;
			}
			return {
				key: p.key,
				filled,
				total,
				percent: Math.round((filled / total) * 100),
			};
		});
}

/** Ranking by numeric/formula field (per record) OR frequency count (for text/list fields). */
export function ranking(
	records: VaultRecord[],
	field: string,
	options?: {
		topN?: number;
		ascending?: boolean;
		formulaExpr?: string;
		isCategorical?: boolean;
		formulas?: Record<string, string>;
	},
): {
	items: { label: string; value: number; filePath?: string }[];
	allItems: { label: string; value: number; filePath?: string }[];
	missingCount: number;
} {
	const topN = options?.topN ?? 8;
	const asc = options?.ascending ?? false;
	const formulas = options?.formulas;

	if (options?.isCategorical && !options?.formulaExpr) {
		const dist = distribution(records, field, { topN, formulas });
		return {
			items: dist.entries.map(e => ({ label: e.label, value: e.value })),
			allItems: dist.allEntries.map(e => ({ label: e.label, value: e.value })),
			missingCount: dist.missingCount,
		};
	}

	const items: { label: string; value: number; filePath: string }[] = [];
	let missingCount = 0;

	for (const r of records) {
		let val: number;
		if (options?.formulaExpr) {
			try {
				val = FormulaEngine.evaluateSafe(options.formulaExpr, r);
			} catch {
				val = NaN;
			}
		} else {
			val = toNumber(FormulaEngine.getRecordValue(r, field, formulas), NaN);
		}
		if (isNaN(val) || !isFinite(val)) { missingCount++; continue; }
		items.push({ label: r.title, value: Math.round(val * 100) / 100, filePath: r.filePath });
	}

	items.sort((a, b) => (asc ? a.value - b.value : b.value - a.value));
	return { items: items.slice(0, topN), allItems: items, missingCount };
}
