import type { SpaceConfig, VaultRecord } from '../types';
import { toFiniteNumber, toNumber } from './DateUtils';
import { FormulaEngine } from './FormulaEngine';
import { t } from '../i18n';

export interface SpaceRatingConfig {
	field: string | undefined;
	scale: number;
}

/** Resolves a Space's configured rating field and scale (defaults to 10). */
export function getSpaceRatingConfig(space: SpaceConfig): SpaceRatingConfig {
	const rawScale = space.features.diaryRatingScale;
	const scale = typeof rawScale === 'number' && Number.isFinite(rawScale) && rawScale > 0 ? rawScale : 10;
	return {
		field: space.features.diaryRatingField || undefined,
		scale,
	};
}

export interface RecordRating {
	raw: number;
	stars: number;
	scale: number;
}

/** Extracts a record's numeric rating & 5-star normalized score for a Space, or null if unrated. */
export function extractRecordRating(rec: VaultRecord, space: SpaceConfig): RecordRating | null {
	const { field, scale } = getSpaceRatingConfig(space);
	if (!field) return null;
	const rawVal = FormulaEngine.getRecordValue(rec, field, space.formulas);
	const raw = toFiniteNumber(rawVal);
	if (raw === null) return null;
	const stars = normalizeToFiveStars(raw, scale);
	if (stars === null) return null;
	return { raw, stars, scale };
}

/**
 * Maps any numeric score onto an exact unrounded 0..5 star value (clamped to [0, 5]).
 * Used for proportional SVG star fill so 7.5/10 renders 3.75★ instead of rounding up to 4.0★.
 */
export function exactFiveStars(raw: unknown, maxScale = 10): number | null {
	const n = toNumber(raw);
	if (n === null || !Number.isFinite(n) || maxScale <= 0) return null;
	if (n <= 0) return 0;
	const clamped = Math.max(0, Math.min(5, (n / maxScale) * 5));
	return Math.round(clamped * 100) / 100;
}

/**
 * Normalizes any numeric score (0..5, 0..10, 0..100, or custom max scale)
 * onto a universal 0..5 star scale rounded to 0.5-star increments.
 */
export function normalizeToFiveStars(raw: unknown, maxScale = 10): number | null {
	const exact = exactFiveStars(raw, maxScale);
	if (exact === null) return null;
	return Math.round(exact * 2) / 2;
}

export type RatingRoundingStep = 0.1 | 0.25 | 0.5 | 1;

/** Converts a single rating score from `fromScale` to `toScale` with the chosen rounding step. */
export function convertRatingValue(
	raw: number,
	fromScale: number,
	toScale: number,
	step: RatingRoundingStep = 0.5,
): number {
	if (!Number.isFinite(raw) || fromScale <= 0 || toScale <= 0) return raw;
	const scaled = (raw / fromScale) * toScale;
	const clamped = Math.max(0, Math.min(toScale, scaled));
	const inv = 1 / step;
	const snapped = Math.round(clamped * inv) / inv;
	return Math.round(snapped * 100) / 100;
}

export interface RatingConversionSample {
	filePath: string;
	title: string;
	before: number;
	after: number;
	outOfRange: boolean;
}

export interface RatingConversionPlan {
	updates: RatingConversionSample[];
	skippedUnrated: number;
	unchanged: number;
	outOfRangeCount: number;
}

/** Computes a read-only dry-run conversion plan across all records in a Space. */
export function planRatingScaleConversion(
	records: VaultRecord[],
	field: string,
	fromScale: number,
	toScale: number,
	step: RatingRoundingStep = 0.5,
): RatingConversionPlan {
	const updates: RatingConversionSample[] = [];
	let skippedUnrated = 0;
	let unchanged = 0;
	let outOfRangeCount = 0;

	for (const rec of records) {
		const rawVal = rec.fields[field];
		const num = toFiniteNumber(rawVal);
		if (num === null) {
			skippedUnrated++;
			continue;
		}
		const outOfRange = num < 0 || num > fromScale;
		if (outOfRange) outOfRangeCount++;
		const next = convertRatingValue(num, fromScale, toScale, step);
		if (next === num) {
			unchanged++;
			continue;
		}
		updates.push({
			filePath: rec.filePath,
			title: rec.title,
			before: num,
			after: next,
			outOfRange,
		});
	}

	return { updates, skippedUnrated, unchanged, outOfRangeCount };
}

let halfStarUidCounter = 0;

/**
 * Renders a crisp 5-star SVG cluster supporting full, exact fractional (e.g. 0.25/0.5/0.75),
 * and empty stars, with hover tooltip preserving the user's exact raw numeric score & scale.
 */
export function appendStarRating(
	parent: HTMLElement,
	raw: unknown,
	maxScale = 10,
	size = 12,
): HTMLElement {
	const exactStars = exactFiveStars(raw, maxScale);
	const rawNum = toNumber(raw);
	const doc = parent.ownerDocument;
	const wrap = parent.createSpan('bc-stars');

	if (exactStars === null || rawNum === null) {
		wrap.className = 'bc-stars bc-stars-none bc-mono';
		wrap.textContent = '—';
		return wrap;
	}

	const rawFmt = Number.isInteger(rawNum) ? String(rawNum) : String(Math.round(rawNum * 100) / 100);
	const starFmt = Number.isInteger(exactStars) ? String(exactStars) : String(Math.round(exactStars * 100) / 100);
	wrap.setAttribute(
		'aria-label',
		maxScale === 5 ? t('rating_aria', { value: rawFmt, max: maxScale }) : `${rawFmt} / ${maxScale} (${starFmt}★)`,
	);

	const NS = 'http://www.w3.org/2000/svg';
	const starPoints = '12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2';

	for (let i = 1; i <= 5; i++) {
		const svg = doc.createElementNS(NS, 'svg');
		svg.setAttribute('width', String(size));
		svg.setAttribute('height', String(size));
		svg.setAttribute('viewBox', '0 0 24 24');
		svg.setAttribute('stroke', 'currentColor');
		svg.setAttribute('stroke-width', '1.7');
		svg.setAttribute('stroke-linecap', 'round');
		svg.setAttribute('stroke-linejoin', 'round');

		const fillFrac = Math.max(0, Math.min(1, exactStars - (i - 1)));
		if (fillFrac >= 0.96) {
			svg.setAttribute('fill', 'currentColor');
			const poly = doc.createElementNS(NS, 'polygon');
			poly.setAttribute('points', starPoints);
			svg.appendChild(poly);
		} else if (fillFrac >= 0.08) {
			const uid = `bc-hs-${++halfStarUidCounter}`;
			const defs = doc.createElementNS(NS, 'defs');
			const clip = doc.createElementNS(NS, 'clipPath');
			clip.setAttribute('id', uid);
			const rect = doc.createElementNS(NS, 'rect');
			rect.setAttribute('x', '0');
			rect.setAttribute('y', '0');
			rect.setAttribute('width', (fillFrac * 24).toFixed(2));
			rect.setAttribute('height', '24');
			clip.appendChild(rect);
			defs.appendChild(clip);
			svg.appendChild(defs);

			const outline = doc.createElementNS(NS, 'polygon');
			outline.setAttribute('points', starPoints);
			outline.setAttribute('fill', 'none');
			outline.setAttribute('opacity', '0.32');
			svg.appendChild(outline);

			const partial = doc.createElementNS(NS, 'polygon');
			partial.setAttribute('points', starPoints);
			partial.setAttribute('fill', 'currentColor');
			partial.setAttribute('clip-path', `url(#${uid})`);
			svg.appendChild(partial);
		} else {
			svg.setAttribute('class', 'bc-star-empty');
			svg.setAttribute('fill', 'none');
			const poly = doc.createElementNS(NS, 'polygon');
			poly.setAttribute('points', starPoints);
			svg.appendChild(poly);
		}

		wrap.appendChild(svg);
	}

	return wrap;
}
