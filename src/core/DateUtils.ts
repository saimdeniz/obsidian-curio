import { formatLocaleNumber } from '../i18n';

/**
 * Pure UTC date parsing & calendar utilities for Curio.
 * Zero hardcoded property assumptions — operates purely on raw values.
 */

export function extractDate(val: unknown): Date | null {
	if (val === null || val === undefined || val === '') return null;
	if (val instanceof Date) return isNaN(val.getTime()) ? null : val;
	if (typeof val === 'number' && val > 100000000000) {
		const d = new Date(val);
		return isNaN(d.getTime()) ? null : d;
	}
	if (typeof val !== 'string') return null;

	const s = val.trim();
	if (!s) return null;

	// YYYY-MM-DD (optionally with time)
	const isoMatch = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
	if (isoMatch) {
		const y = Number(isoMatch[1]);
		const m = Number(isoMatch[2]);
		const d = Number(isoMatch[3]);
		if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
			const dt = new Date(Date.UTC(y, m - 1, d));
			if (dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d) {
				return dt;
			}
		}
		return null;
	}

	// DD-MM-YYYY or DD.MM.YYYY
	const euMatch = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
	if (euMatch) {
		const d = Number(euMatch[1]);
		const m = Number(euMatch[2]);
		const y = Number(euMatch[3]);
		if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
			const dt = new Date(Date.UTC(y, m - 1, d));
			if (dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d) {
				return dt;
			}
		}
		return null;
	}

	// YYYY-MM
	const ymMatch = s.match(/^(\d{4})[-/.](\d{1,2})$/);
	if (ymMatch) {
		const y = Number(ymMatch[1]);
		const m = Number(ymMatch[2]);
		if (m >= 1 && m <= 12) return new Date(Date.UTC(y, m - 1, 1));
	}

	// Natural date like "Oct 15, 2024"
	const natMatch = s.match(/^([A-Za-z]{3,})\s+(\d{1,2}),?\s+(\d{4})/);
	if (natMatch) {
		const parsed = Date.parse(s);
		if (!isNaN(parsed)) {
			const tmp = new Date(parsed);
			const d = Number(natMatch[2]);
			const y = Number(natMatch[3]);
			if (tmp.getFullYear() === y && tmp.getDate() === d) {
				return new Date(Date.UTC(tmp.getFullYear(), tmp.getMonth(), tmp.getDate()));
			}
		}
	}

	return null;
}

export function isStrictDateString(s: string): boolean {
	const trimmed = s.trim();
	return (
		/^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}/.test(trimmed) ||
		/^\d{1,2}[-/.]\d{1,2}[-/.]\d{4}$/.test(trimmed) ||
		/^\d{4}[-/.]\d{1,2}$/.test(trimmed) ||
		/^[A-Za-z]{3,}\s+\d{1,2},?\s+\d{4}/.test(trimmed)
	);
}

export function formatDateUTC(d: Date): string {
	const y = d.getUTCFullYear();
	const m = String(d.getUTCMonth() + 1).padStart(2, '0');
	const day = String(d.getUTCDate()).padStart(2, '0');
	return `${y}-${m}-${day}`;
}

export function getISOWeek(d: Date): number {
	const date = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
	const dayNum = date.getUTCDay() || 7;
	date.setUTCDate(date.getUTCDate() + 4 - dayNum);
	const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
	return Math.ceil((((date.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
}

/** Inclusive day span between two dates (>= 1). */
export function daysBetweenInclusive(start: Date, end: Date): number {
	const ms = Math.abs(end.getTime() - start.getTime());
	return Math.max(1, Math.round(ms / 86400000) + 1);
}

/** ISO weekday index: 0 = Monday .. 6 = Sunday */
export function getIsoWeekdayIndex(d: Date): number {
	return (d.getUTCDay() + 6) % 7;
}

export function toNumber(val: unknown, fallback = NaN): number {
	if (typeof val === 'number') return isFinite(val) ? val : fallback;
	if (typeof val === 'string') {
		const trimmed = val.trim();
		if (!trimmed) return fallback;
		const parsed = Number(trimmed);
		return isFinite(parsed) ? parsed : fallback;
	}
	return fallback;
}

export function toFiniteNumber(val: unknown): number | null {
	const n = toNumber(val, NaN);
	return Number.isFinite(n) ? n : null;
}

export function formatNumberCompact(val: number, decimals = 1): string {
	if (!isFinite(val)) return '0';
	if (Number.isInteger(val)) return formatLocaleNumber(val);
	const factor = Math.pow(10, decimals);
	const rounded = Math.round(val * factor) / factor;
	return formatLocaleNumber(rounded, { maximumFractionDigits: decimals });
}
