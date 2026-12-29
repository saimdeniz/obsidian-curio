import type { SpaceConfig, VaultRecord } from '../types';
import {
	getSpaceCoverKeys,
	hasSpaceCoverRole,
	resolveRecordCoverSrc,
	type ImageSrcResolver,
} from './CoverResolver';
import { extractDate, toNumber } from './DateUtils';
import { FormulaEngine } from './FormulaEngine';

export type SpaceHealthCheckId =
	| 'missing_cover'
	| 'missing_date'
	| 'out_of_range_rating'
	| 'duplicate_titles';

export type SpaceHealthSeverity = 'ok' | 'warn' | 'err';

export interface SpaceHealthCheckResult {
	id: SpaceHealthCheckId;
	fieldHint?: string;
	count: number;
	filePaths: string[];
	severity: SpaceHealthSeverity;
}

export interface SpaceHealthReport {
	total: number;
	complete: number;
	missingFieldsCount: number;
	issuesCount: number;
	healthScore: number;
	checks: SpaceHealthCheckResult[];
}

/**
 * Pure read-only Space metadata audit.
 * Scans already-indexed `VaultRecord[]` in memory (0 disk writes, 0 mutations) for:
 * - Missing or unresolved cover (across primary cover + fallback chain)
 * - Missing or unparseable primary date
 * - Out-of-range numeric ratings (`< 0` or `> ratingScale`)
 * - Case-insensitive duplicate note titles
 */
export function auditSpaceHealth(
	space: SpaceConfig,
	records: VaultRecord[],
	resolver: ImageSrcResolver,
): SpaceHealthReport {
	const total = records.length;
	const checks: SpaceHealthCheckResult[] = [];

	const missingPaths = new Set<string>();
	const issuePaths = new Set<string>();
	const anyFlaggedPaths = new Set<string>();

	// 1. Missing or Unresolved Cover (when Space has primary or fallback cover configured)
	if (hasSpaceCoverRole(space)) {
		const coverKeys = getSpaceCoverKeys(space);
		const paths: string[] = [];
		for (const rec of records) {
			if (!resolveRecordCoverSrc(space, rec, resolver)) {
				paths.push(rec.filePath);
				missingPaths.add(rec.filePath);
				anyFlaggedPaths.add(rec.filePath);
			}
		}
		checks.push({
			id: 'missing_cover',
			fieldHint: coverKeys.join(' → '),
			count: paths.length,
			filePaths: paths,
			severity: paths.length > 0 ? 'warn' : 'ok',
		});
	}

	// 2. Missing Primary Date (when primaryDate role is configured)
	const dateKey = space.roles.primaryDate?.trim();
	if (dateKey) {
		const paths: string[] = [];
		for (const rec of records) {
			const raw = FormulaEngine.getRecordValue(rec, dateKey, space.formulas);
			if (extractDate(raw) === null) {
				paths.push(rec.filePath);
				missingPaths.add(rec.filePath);
				anyFlaggedPaths.add(rec.filePath);
			}
		}
		checks.push({
			id: 'missing_date',
			fieldHint: dateKey,
			count: paths.length,
			filePaths: paths,
			severity: paths.length > 0 ? 'warn' : 'ok',
		});
	}

	// 3. Out-of-Range Ratings (when diaryRatingField is configured)
	const ratingKey = space.features.diaryRatingField?.trim();
	if (ratingKey) {
		const scale = space.features.diaryRatingScale && space.features.diaryRatingScale > 0
			? space.features.diaryRatingScale
			: 10;
		const paths: string[] = [];
		for (const rec of records) {
			const raw = FormulaEngine.getRecordValue(rec, ratingKey, space.formulas);
			if (raw === null || raw === undefined || raw === '') continue;
			const num = toNumber(raw, NaN);
			if (!Number.isFinite(num)) continue;
			if (num < 0 || num > scale) {
				paths.push(rec.filePath);
				issuePaths.add(rec.filePath);
				anyFlaggedPaths.add(rec.filePath);
			}
		}
		checks.push({
			id: 'out_of_range_rating',
			fieldHint: `${ratingKey} (0–${scale})`,
			count: paths.length,
			filePaths: paths,
			severity: paths.length > 0 ? 'err' : 'ok',
		});
	}

	// 4. Duplicate Titles (case-insensitive trimmed collisions)
	const titleBuckets = new Map<string, string[]>();
	for (const rec of records) {
		const norm = rec.title.trim().toLowerCase();
		if (!norm) continue;
		const bucket = titleBuckets.get(norm);
		if (bucket) {
			bucket.push(rec.filePath);
		} else {
			titleBuckets.set(norm, [rec.filePath]);
		}
	}
	const dupPaths: string[] = [];
	for (const bucket of titleBuckets.values()) {
		if (bucket.length < 2) continue;
		for (const fp of bucket) {
			dupPaths.push(fp);
			issuePaths.add(fp);
			anyFlaggedPaths.add(fp);
		}
	}
	checks.push({
		id: 'duplicate_titles',
		count: dupPaths.length,
		filePaths: dupPaths,
		severity: dupPaths.length > 0 ? 'err' : 'ok',
	});

	const complete = Math.max(0, total - anyFlaggedPaths.size);
	const healthScore = total === 0 ? 100 : Math.round((complete / total) * 100);

	return {
		total,
		complete,
		missingFieldsCount: missingPaths.size,
		issuesCount: issuePaths.size,
		healthScore,
		checks,
	};
}
