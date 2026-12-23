import type { NumberFormatConfig, SpaceConfig } from '../types';
import { formatLocaleNumber, t } from '../i18n';
import { toNumber } from './DateUtils';
import { safeStr } from './utils';

/**
 * Resolves the effective display formatter for a numeric field:
 * 1. Explicit widget override (if non-raw or explicitly configured)
 * 2. Space-level property format (`space.propertyFormats[field]`)
 * 3. undefined (raw formatting)
 */
export function resolvePropertyFormat(
	space: SpaceConfig | undefined,
	field: string | undefined,
	widgetOverride?: NumberFormatConfig,
	fallbackUnit?: string,
): NumberFormatConfig | undefined {
	if (widgetOverride && widgetOverride.mode !== 'raw') {
		return widgetOverride;
	}
	if (field && space?.propertyFormats?.[field]) {
		const spFmt = space.propertyFormats[field];
		if (spFmt.mode !== 'raw' || spFmt.unit) return spFmt;
	}
	if (widgetOverride) return widgetOverride;
	if (fallbackUnit) return { mode: 'raw', unit: fallbackUnit };
	return undefined;
}

/** Converts a raw stored number to its scaled numeric representation (for axis/bucket readability). */
export function scaleNumericValue(raw: number, fmt?: NumberFormatConfig): number {
	if (!isFinite(raw) || !fmt || fmt.mode === 'raw') return raw;

	if (fmt.mode === 'duration_min') {
		const d = fmt.display ?? 'h';
		if (d === 'd') return raw / 1440;
		if (d === 'm') return raw;
		return raw / 60; // 'h' or 'hm'
	}
	if (fmt.mode === 'duration_sec') {
		const d = fmt.display ?? 'h';
		if (d === 'd') return raw / 86400;
		if (d === 'm') return raw / 60;
		if (d === 's') return raw;
		return raw / 3600;
	}
	if (fmt.mode === 'duration_ms') {
		const d = fmt.display ?? 's';
		if (d === 'h') return raw / 3600000;
		if (d === 'm') return raw / 60000;
		return raw / 1000;
	}
	if (fmt.mode === 'custom_scale') {
		const mult = fmt.multiplier && isFinite(fmt.multiplier) ? fmt.multiplier : 1;
		const div = fmt.divisor && isFinite(fmt.divisor) && fmt.divisor !== 0 ? fmt.divisor : 1;
		return (raw * mult) / div;
	}
	return raw;
}

/**
 * Formats a raw stored number into a clean, human-readable Editorial display string
 * without mutating the underlying Markdown YAML value.
 */
export function formatScaledNumber(
	raw: number,
	fmt?: NumberFormatConfig,
	options?: { compact?: boolean },
): string {
	if (!isFinite(raw)) return '0';
	const compact = options?.compact ?? false;

	if (!fmt || fmt.mode === 'raw') {
		const unit = fmt?.unit?.trim() ?? '';
		const suffix = unit ? (unit.length <= 2 ? unit : ` ${unit}`) : '';
		const maxFrac = fmt?.decimals ?? (compact ? 1 : 2);
		const numStr = formatPlainNum(raw, maxFrac, compact);
		return `${numStr}${suffix}`;
	}

	if (fmt.mode === 'duration_min' || fmt.mode === 'duration_sec' || fmt.mode === 'duration_ms') {
		const totalMinutes =
			fmt.mode === 'duration_min' ? raw
			: fmt.mode === 'duration_sec' ? raw / 60
			: raw / 60000;
		const display = fmt.display ?? (fmt.mode === 'duration_ms' ? 's' : 'h');

		if (display === 'hm') {
			const sign = totalMinutes < 0 ? '-' : '';
			const absMin = Math.round(Math.abs(totalMinutes));
			const hrs = Math.floor(absMin / 60);
			const mins = absMin % 60;
			if (hrs === 0) return `${sign}${mins}m`;
			if (mins === 0 || (compact && hrs >= 100)) return `${sign}${formatLocaleNumber(hrs)}h`;
			return `${sign}${formatLocaleNumber(hrs)}h ${mins}m`;
		}

		const scaled = scaleNumericValue(raw, fmt);
		const suffix = display === 'd' ? 'd' : display === 'm' ? 'm' : display === 's' ? 's' : 'h';
		const maxFrac = fmt.decimals ?? (Math.abs(scaled) >= 100 ? 0 : 1);
		return `${formatPlainNum(scaled, maxFrac, compact)}${suffix}`;
	}

	// custom_scale
	const scaled = scaleNumericValue(raw, fmt);
	const unit = fmt.unit?.trim() ?? '';
	const suffix = unit ? (unit.length <= 2 ? unit : ` ${unit}`) : '';
	const maxFrac = fmt.decimals ?? (Math.abs(scaled) >= 100 ? 0 : 1);
	return `${formatPlainNum(scaled, maxFrac, compact)}${suffix}`;
}

function formatPlainNum(n: number, maxFrac: number, compact: boolean): string {
	const abs = Math.abs(n);
	if (compact && abs >= 1_000_000) {
		return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
	}
	if (compact && abs >= 10_000) {
		return `${(n / 1_000).toFixed(1).replace(/\.0$/, '')}k`;
	}
	return formatLocaleNumber(n, { maximumFractionDigits: Math.max(0, Math.min(3, maxFrac)) });
}

export type NumberFormatPreset = 'raw' | 'min_h' | 'min_hm' | 'min_d' | 'sec_h' | 'sec_m' | 'custom';

/**
 * Maps a `NumberFormatConfig` to its canonical UI preset key (`'raw'`, duration presets, or `'custom'`).
 */
export function numberFormatToPreset(fmt?: NumberFormatConfig): NumberFormatPreset {
	if (!fmt || fmt.mode === 'raw') return 'raw';
	if (fmt.mode === 'duration_min') {
		if (fmt.display === 'hm') return 'min_hm';
		if (fmt.display === 'd') return 'min_d';
		return 'min_h';
	}
	if (fmt.mode === 'duration_sec') {
		return fmt.display === 'm' ? 'sec_m' : 'sec_h';
	}
	return 'custom';
}

/**
 * Builds a `NumberFormatConfig` from a preset key, optionally preserving custom scale fields.
 */
export function numberFormatFromPreset(
	preset: string,
	custom?: Partial<NumberFormatConfig>,
): NumberFormatConfig {
	switch (preset) {
		case 'min_h':  return { mode: 'duration_min', display: 'h', decimals: 1 };
		case 'min_hm': return { mode: 'duration_min', display: 'hm' };
		case 'min_d':  return { mode: 'duration_min', display: 'd', decimals: 1 };
		case 'sec_h':  return { mode: 'duration_sec', display: 'h', decimals: 1 };
		case 'sec_m':  return { mode: 'duration_sec', display: 'm', decimals: 1 };
		case 'custom':
			return {
				mode: 'custom_scale',
				divisor: custom?.divisor ?? 60,
				multiplier: custom?.multiplier ?? 1,
				decimals: custom?.decimals ?? 1,
				unit: custom?.unit ?? '',
			};
		default:
			return custom?.unit !== undefined
				? { mode: 'raw', unit: custom.unit }
				: { mode: 'raw' };
	}
}

/** Pure cell/badge scalar formatter honoring Space property number formats and locale booleans. */
export function formatRecordCellValue(raw: unknown, fmt?: NumberFormatConfig): string {
	if (raw === null || raw === undefined || raw === '' || (Array.isArray(raw) && raw.length === 0)) return '—';
	if (Array.isArray(raw)) return raw.map(v => safeStr(v)).join(', ');
	if (typeof raw === 'boolean') return raw ? t('inspector_yes') : t('inspector_no');
	if (fmt && (fmt.mode !== 'raw' || fmt.unit)) {
		const n = toNumber(raw, NaN);
		if (!isNaN(n)) return formatScaledNumber(n, fmt);
	}
	return safeStr(raw);
}
