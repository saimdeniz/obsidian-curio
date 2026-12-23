import type { MetricAggregation, NumberFormatConfig, SpaceConfig, VaultRecord } from '../../types';
import { extractDate, toNumber } from '../DateUtils';
import { FormulaEngine } from '../FormulaEngine';
import { formatScaledNumber, resolvePropertyFormat } from '../NumberFormat';
import { isValueEmpty } from '../QueryEngine';

export interface SpaceMetricSpec {
	field: string;
	aggregation: MetricAggregation;
	formulaExpr?: string;
	unit?: string;
	numberFormat?: NumberFormatConfig;
}

export interface NumericStats {
	sum: number;
	avg: number;
	min: number;
	max: number;
	median: number;
	p75: number;
	p90: number;
	count: number;
	missingCount: number;
}

export interface PeriodDeltaResult {
	direction: 'up' | 'down' | 'flat';
	text: string;
}

export function percentile(sortedAsc: number[], p: number): number {
	if (!sortedAsc.length) return 0;
	const idx = (sortedAsc.length - 1) * p;
	const lo = Math.floor(idx);
	const hi = Math.ceil(idx);
	if (lo === hi) return sortedAsc[lo];
	return sortedAsc[lo] + (sortedAsc[hi] - sortedAsc[lo]) * (idx - lo);
}

/** Count how many records lack a value for `field`. */
export function countMissing(records: VaultRecord[], field: string, formulas?: Record<string, string>): number {
	if (!field || field === '__schema__') return 0;
	let missing = 0;
	for (const r of records) {
		if (isValueEmpty(FormulaEngine.getRecordValue(r, field, formulas))) missing++;
	}
	return missing;
}

/** Numeric summary + percentiles (Median, P75, P90). */
export function numericStats(
	records: VaultRecord[],
	field: string,
	formulas?: Record<string, string>,
	spreadProration = false,
): NumericStats {
	const values: number[] = [];
	let missingCount = 0;

	for (const r of records) {
		const raw = FormulaEngine.getRecordValue(r, field, formulas);
		const n = toNumber(raw, NaN);
		if (isNaN(n)) {
			missingCount++;
			continue;
		}
		const scaled = spreadProration && r.prorationFactor && r.prorationFactor < 1
			? n * r.prorationFactor
			: n;
		values.push(scaled);
	}

	if (!values.length) {
		return { sum: 0, avg: 0, min: 0, max: 0, median: 0, p75: 0, p90: 0, count: 0, missingCount };
	}

	const sorted = [...values].sort((a, b) => a - b);
	const sum = values.reduce((a, b) => a + b, 0);
	const round2 = (x: number) => Math.round(x * 100) / 100;

	return {
		sum: round2(sum),
		avg: round2(sum / values.length),
		min: round2(sorted[0]),
		max: round2(sorted[sorted.length - 1]),
		median: round2(percentile(sorted, 0.5)),
		p75: round2(percentile(sorted, 0.75)),
		p90: round2(percentile(sorted, 0.9)),
		count: values.length,
		missingCount,
	};
}

/** Formula evaluation summary across all records. */
export function formulaStats(
	records: VaultRecord[],
	expression: string,
	spreadProration = false,
): NumericStats {
	const values: number[] = [];
	let missingCount = 0;

	for (const r of records) {
		try {
			const v = FormulaEngine.evaluateSafe(expression, r, spreadProration);
			if (isFinite(v)) values.push(v);
			else missingCount++;
		} catch {
			missingCount++;
		}
	}

	if (!values.length) {
		return { sum: 0, avg: 0, min: 0, max: 0, median: 0, p75: 0, p90: 0, count: 0, missingCount };
	}
	const sorted = [...values].sort((a, b) => a - b);
	const sum = values.reduce((a, b) => a + b, 0);
	const round2 = (x: number) => Math.round(x * 100) / 100;
	return {
		sum: round2(sum),
		avg: round2(sum / values.length),
		min: round2(sorted[0]),
		max: round2(sorted[sorted.length - 1]),
		median: round2(percentile(sorted, 0.5)),
		p75: round2(percentile(sorted, 0.75)),
		p90: round2(percentile(sorted, 0.9)),
		count: values.length,
		missingCount,
	};
}

/** Computes a single display string + numeric value for Metric / Index Strip. */
export function computeMetric(
	records: VaultRecord[],
	field: string,
	aggregation: MetricAggregation,
	formulaExpr?: string,
	formulas?: Record<string, string>,
	unit?: string,
	numberFormat?: NumberFormatConfig,
): { display: string; numericValue: number; missingCount: number } {
	const effFormat: NumberFormatConfig | undefined = numberFormat ?? (unit ? { mode: 'raw', unit } : undefined);
	const suffix = unit ? (unit.length <= 2 ? unit : ` ${unit}`) : '';

	if (aggregation === 'formula' && formulaExpr) {
		const s = formulaStats(records, formulaExpr);
		// Never apply the bound property's Space scaler on top of a custom formula expression (prevents double-division!)
		const formulaFmt: NumberFormatConfig | undefined = unit ? { mode: 'raw', unit } : undefined;
		return { display: formatScaledNumber(s.sum, formulaFmt), numericValue: s.sum, missingCount: s.missingCount };
	}
	if (aggregation === 'count') {
		if (!field) return { display: `${records.length.toLocaleString()}${suffix}`, numericValue: records.length, missingCount: 0 };
		const missing = countMissing(records, field, formulas);
		const filled = records.length - missing;
		return { display: `${filled.toLocaleString()}${suffix}`, numericValue: filled, missingCount: missing };
	}
	if (aggregation === 'distinct') {
		const set = new Set<string>();
		let missing = 0;
		for (const r of records) {
			const raw = FormulaEngine.getRecordValue(r, field, formulas);
			if (isValueEmpty(raw)) { missing++; continue; }
			const arr = Array.isArray(raw) ? raw : [raw];
			arr.forEach(item => {
				const s = String(item ?? '').trim();
				if (s) set.add(s);
			});
		}
		return { display: `${set.size.toLocaleString()}${suffix}`, numericValue: set.size, missingCount: missing };
	}
	if (aggregation === 'percent_true') {
		if (!records.length) return { display: '0%', numericValue: 0, missingCount: 0 };
		let trues = 0;
		let missing = 0;
		for (const r of records) {
			const raw = FormulaEngine.getRecordValue(r, field, formulas);
			if (isValueEmpty(raw)) { missing++; continue; }
			const s = String(raw).trim().toLowerCase();
			if (raw === true || s === 'true' || s === 'yes' || s === '1') trues++;
		}
		const pct = Math.round((trues / records.length) * 100);
		return { display: `${pct}%`, numericValue: pct, missingCount: missing };
	}
	if (aggregation === 'range') {
		let hasYear = false;
		let minYear = Infinity;
		let maxYear = -Infinity;
		let hasNum = false;
		let minNum = Infinity;
		let maxNum = -Infinity;
		let missing = 0;
		for (const r of records) {
			const raw = FormulaEngine.getRecordValue(r, field, formulas);
			if (isValueEmpty(raw)) { missing++; continue; }
			const d = extractDate(raw);
			if (d) {
				const y = d.getUTCFullYear();
				hasYear = true;
				if (y < minYear) minYear = y;
				if (y > maxYear) maxYear = y;
				continue;
			}
			const n = toNumber(raw, NaN);
			if (!isNaN(n)) {
				hasNum = true;
				if (n < minNum) minNum = n;
				if (n > maxNum) maxNum = n;
			}
		}
		if (hasYear) {
			return { display: minYear === maxYear ? String(minYear) : `${minYear}–${maxYear}`, numericValue: maxYear - minYear, missingCount: missing };
		}
		if (hasNum) {
			const mnStr = formatScaledNumber(minNum, effFormat, { compact: true });
			const mxStr = formatScaledNumber(maxNum, effFormat, { compact: true });
			return { display: minNum === maxNum ? mnStr : `${mnStr}–${mxStr}`, numericValue: maxNum - minNum, missingCount: missing };
		}
		return { display: '—', numericValue: 0, missingCount: missing };
	}

	const stats = numericStats(records, field, formulas);
	const val = aggregation === 'sum' ? stats.sum
		: aggregation === 'avg' ? stats.avg
		: aggregation === 'min' ? stats.min
		: stats.max;
	return { display: formatScaledNumber(val, effFormat), numericValue: val, missingCount: stats.missingCount };
}

/** Resolves Space property format & computes a single display + numeric KPI metric in one canonical call. */
export function computeSpaceMetric(
	space: SpaceConfig,
	records: VaultRecord[],
	spec: SpaceMetricSpec,
): { display: string; numericValue: number; missingCount: number } {
	const unit = spec.unit?.trim() || undefined;
	const fmt = resolvePropertyFormat(space, spec.field, spec.numberFormat, unit);
	return computeMetric(
		records,
		spec.field,
		spec.aggregation,
		spec.formulaExpr,
		space.formulas,
		unit,
		fmt,
	);
}

/** Computes a quiet period-over-period delta string (e.g. "+14% vs 2025", "-8% vs Nov"). */
export function computePeriodDelta(
	currentVal: number,
	previousVal: number,
	prevLabel: string,
	isPercentMetric = false,
): PeriodDeltaResult | null {
	if (!isFinite(currentVal) || !isFinite(previousVal)) return null;
	if (currentVal === 0 && previousVal === 0) {
		return { direction: 'flat', text: `0% vs ${prevLabel}` };
	}
	if (isPercentMetric) {
		const diff = Math.round(currentVal - previousVal);
		const sign = diff > 0 ? '+' : '';
		return {
			direction: diff > 0 ? 'up' : diff < 0 ? 'down' : 'flat',
			text: `${sign}${diff}pp vs ${prevLabel}`,
		};
	}
	if (previousVal === 0) {
		return { direction: currentVal > 0 ? 'up' : 'flat', text: `+100% vs ${prevLabel}` };
	}
	const pct = Math.round(((currentVal - previousVal) / Math.abs(previousVal)) * 100);
	const sign = pct > 0 ? '+' : '';
	return {
		direction: pct > 0 ? 'up' : pct < 0 ? 'down' : 'flat',
		text: `${sign}${pct}% vs ${prevLabel}`,
	};
}
