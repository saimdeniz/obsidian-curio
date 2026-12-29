import { describe, expect, it } from 'vitest';
import { auditSpaceHealth } from '../src/core/SpaceHealthAudit';
import type { ImageSrcResolver } from '../src/core/CoverResolver';
import type { SpaceConfig, VaultRecord } from '../src/types';

function makeSpace(overrides?: Partial<SpaceConfig>): SpaceConfig {
	return {
		id: 'sp-games',
		name: 'Games',
		source: { mode: 'folder', value: 'games' },
		roles: {
			coverImage: 'poster',
			coverImageFallbacks: ['coverUrl'],
			primaryDate: 'releaseDate',
		},
		features: {
			calendarEnabled: true,
			diaryEnabled: false,
			diaryShowInProgress: true,
			diaryDisplayFields: [],
			diaryRatingField: 'rating',
			diaryRatingScale: 10,
		},
		globalFilters: { logic: 'and', rules: [] },
		formulas: {},
		indexStrip: [],
		widgets: [],
		baseViews: [],
		...overrides,
	};
}

function makeRec(filePath: string, title: string, fields: Record<string, unknown> = {}): VaultRecord {
	return {
		filePath,
		basename: title,
		title,
		fields,
		fileFields: {},
	};
}

const mockResolver: ImageSrcResolver = {
	resolveImageSrc(raw: unknown): string | null {
		if (typeof raw !== 'string') return null;
		const clean = raw.trim();
		if (!clean || clean === 'broken.png') return null;
		return `app://local/${clean}`;
	},
};

describe('SpaceHealthAudit', () => {
	it('returns 100% score and all-clear checks for an empty Space', () => {
		const report = auditSpaceHealth(makeSpace(), [], mockResolver);
		expect(report.total).toBe(0);
		expect(report.complete).toBe(0);
		expect(report.missingFieldsCount).toBe(0);
		expect(report.issuesCount).toBe(0);
		expect(report.healthScore).toBe(100);
		expect(report.checks.every(c => c.count === 0 && c.severity === 'ok')).toBe(true);
	});

	it('respects fallback cover chain and flags missing/unresolved covers, missing dates, out-of-range ratings, and duplicate titles', () => {
		const records: VaultRecord[] = [
			// Clean via primary cover
			makeRec('games/hades.md', 'Hades', {
				poster: 'hades.webp',
				releaseDate: '2020-09-17',
				rating: 9.5,
			}),
			// Clean via fallback coverUrl
			makeRec('games/celeste.md', 'Celeste', {
				coverUrl: 'celeste.webp',
				releaseDate: '2018-01-25',
				rating: 10,
			}),
			// Missing cover (broken primary, no fallback) + unparseable date
			makeRec('games/hollow.md', 'Hollow Knight', {
				poster: 'broken.png',
				releaseDate: 'TBD',
				rating: 9,
			}),
			// Out-of-range rating (> 10) + duplicate title #1
			makeRec('games/re4-2005.md', 'Resident Evil 4', {
				poster: 're4-old.webp',
				releaseDate: '2005-01-11',
				rating: 95,
			}),
			// Negative rating (< 0) + duplicate title #2 (case-insensitive)
			makeRec('games/re4-2023.md', '  resident evil 4 ', {
				poster: 're4-new.webp',
				releaseDate: '2023-03-24',
				rating: -1,
			}),
		];

		const report = auditSpaceHealth(makeSpace(), records, mockResolver);
		expect(report.total).toBe(5);
		expect(report.complete).toBe(2); // Hades & Celeste
		expect(report.missingFieldsCount).toBe(1); // Hollow Knight (missing cover + date = 1 unique note)
		expect(report.issuesCount).toBe(2); // Both RE4 notes
		expect(report.healthScore).toBe(40); // 2 / 5 = 40%

		const byId = new Map(report.checks.map(c => [c.id, c]));
		expect(byId.get('missing_cover')?.filePaths).toEqual(['games/hollow.md']);
		expect(byId.get('missing_cover')?.fieldHint).toBe('poster → coverUrl');
		expect(byId.get('missing_date')?.filePaths).toEqual(['games/hollow.md']);
		expect(byId.get('out_of_range_rating')?.filePaths).toEqual([
			'games/re4-2005.md',
			'games/re4-2023.md',
		]);
		expect(byId.get('duplicate_titles')?.filePaths).toEqual([
			'games/re4-2005.md',
			'games/re4-2023.md',
		]);
	});

	it('omits unconfigured role checks cleanly for plain-notes Spaces', () => {
		const plainSpace = makeSpace({
			roles: {},
			features: {
				calendarEnabled: false,
				diaryEnabled: false,
				diaryShowInProgress: false,
				diaryDisplayFields: [],
			},
		});
		const records = [
			makeRec('notes/a.md', 'Alpha'),
			makeRec('notes/b.md', 'Beta'),
		];
		const report = auditSpaceHealth(plainSpace, records, mockResolver);
		expect(report.checks.map(c => c.id)).toEqual(['duplicate_titles']);
		expect(report.complete).toBe(2);
		expect(report.healthScore).toBe(100);
	});
});
