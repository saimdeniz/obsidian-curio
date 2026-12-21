import { afterEach, describe, expect, it, vi } from 'vitest';
import type { App, TFile } from 'obsidian';
import { FormulaEngine, evaluateFormula } from '../src/core/FormulaEngine';
import {
	QueryEngine,
	parseRelativeDateToken,
	resolveRelativeDateRange,
} from '../src/core/QueryEngine';
import { composeWidgetDrilldown } from '../src/core/DrilldownComposer';
import {
	extractHeadingSection,
	replaceHeadingSection,
	replaceNoteBody,
} from '../src/views/notes/NotesExtractor';
import {
	isWritableField,
	parseCellInput,
} from '../src/views/records/RecordsRenderer';
import { sanitizeImportedSettings } from '../src/settings/backupUtils';
import {
	lookupWikilinkProperty,
	parseStrictWikilink,
	resolveExistingWikilink,
} from '../src/core/WikilinkResolver';
import { setLocale } from '../src/i18n';
import { en } from '../src/i18n/locales/en';
import { tr } from '../src/i18n/locales/tr';
import type { CurioSettings, FilterGroup, SpaceConfig, VaultRecord } from '../src/types';

function makeRecord(id: string, fields: Record<string, unknown>, mtime = '2026-04-15'): VaultRecord {
	return {
		filePath: `Library/${id}.md`,
		basename: id,
		title: id,
		fields,
		fileFields: {
			'file.name': id,
			'file.folder': 'Library',
			'file.mtime': mtime,
		},
	};
}

function makeSpace(overrides: Partial<SpaceConfig> = {}): SpaceConfig {
	return {
		id: 'sp-b5',
		name: 'Books',
		source: { mode: 'folder', value: 'Library' },
		roles: {
			primaryDate: 'finishedDate',
		},
		features: {
			calendarEnabled: true,
			diaryEnabled: true,
		},
		globalFilters: { logic: 'and', rules: [] },
		formulas: {},
		indexStrip: [],
		widgets: [],
		baseViews: [],
		...overrides,
	};
}

interface MockVaultFile {
	path: string;
	basename: string;
	extension: string;
	parent: { path: string };
	fm: Record<string, unknown>;
}

function createMockApp(initialFiles: Array<{ path: string; extension?: string; fm?: Record<string, unknown> }>) {
	const filesByPath = new Map<string, MockVaultFile>();
	const filesByBasename = new Map<string, MockVaultFile>();

	for (const entry of initialFiles) {
		const ext = entry.extension ?? (entry.path.includes('.') ? entry.path.slice(entry.path.lastIndexOf('.') + 1) : 'md');
		const fileName = entry.path.split('/').pop() ?? entry.path;
		const basename = fileName.endsWith(`.${ext}`) ? fileName.slice(0, -(ext.length + 1)) : fileName;
		const slashIdx = entry.path.lastIndexOf('/');
		const parentPath = slashIdx >= 0 ? entry.path.slice(0, slashIdx) : '';
		const mockFile: MockVaultFile = {
			path: entry.path,
			basename,
			extension: ext,
			parent: { path: parentPath },
			fm: { ...(entry.fm ?? {}) },
		};
		filesByPath.set(entry.path, mockFile);
		if (!filesByBasename.has(basename)) {
			filesByBasename.set(basename, mockFile);
		}
	}

	const app = {
		vault: {
			getAbstractFileByPath: (p: string) => filesByPath.get(p) ?? null,
		},
		fileManager: {
			processFrontMatter: async (file: TFile, fn: (fm: Record<string, unknown>) => void) => {
				const target = filesByPath.get(file.path);
				if (!target) throw new Error(`File not found: ${file.path}`);
				fn(target.fm);
			},
		},
		metadataCache: {
			getFirstLinkpathDest: (linkpath: string, _sourcePath: string) => {
				const direct = filesByPath.get(linkpath) ?? filesByPath.get(`${linkpath}.md`);
				if (direct) return direct;
				return filesByBasename.get(linkpath) ?? null;
			},
			getFileCache: (file: TFile) => {
				const target = filesByPath.get(file.path);
				return target ? { frontmatter: target.fm } : null;
			},
		},
	} as unknown as App;

	return {
		app,
		filesByPath,
		getFile: (p: string) => filesByPath.get(p) as unknown as TFile,
		getFm: (p: string) => filesByPath.get(p)!.fm,
	};
}

afterEach(() => {
	vi.useRealTimers();
	FormulaEngine.setDefaultLookupResolver(null);
	setLocale('en');
});

describe('B5.a FormulaEngine: today(), len(), coalesce(), if(), lookup()', () => {
	it('evaluates today() as current UTC epoch days and supports days(..., today())', () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date(2026, 3, 15, 10, 30, 0)); // 2026-04-15 local

		const expectedEpochDays = Math.floor(Date.UTC(2026, 3, 15) / 86400000);
		expect(FormulaEngine.evaluateSafe('today()', {})).toBe(expectedEpochDays);
		expect(FormulaEngine.evaluateSafe('today() - today()', {})).toBe(0);
		expect(FormulaEngine.evaluateSafe('days(startDate, today())', { startDate: '2026-04-10' })).toBe(6);
		expect(FormulaEngine.evaluateSafe('days(today(), dueDate)', { dueDate: '2026-04-20' })).toBe(6);

		expect(FormulaEngine.validateSyntax('today()').valid).toBe(true);
		expect(FormulaEngine.validateSyntax('today(1)').valid).toBe(false);
	});

	it('evaluates len() for arrays, strings, string literals, missing values, and lookup results', () => {
		const rec = makeRecord('BookA', {
			tags: ['sci-fi', 'classic', 'award'],
			subtitle: 'Dune',
			pages: 412,
			author: '[[Frank Herbert]]',
		});

		expect(FormulaEngine.evaluateSafe('len(tags)', rec)).toBe(3);
		expect(FormulaEngine.evaluateSafe('len(subtitle)', rec)).toBe(4);
		expect(FormulaEngine.evaluateSafe('len("hello world")', rec)).toBe(11);
		expect(FormulaEngine.evaluateSafe('len(missingField)', rec)).toBe(0);
		expect(FormulaEngine.evaluateSafe('len(pages)', rec)).toBe(0);
		expect(
			FormulaEngine.evaluateSafe('len(lookup(author, "awards"))', rec, false, {
				resolveLookup: (val, prop) => (val === '[[Frank Herbert]]' && prop === 'awards' ? ['Hugo', 'Nebula'] : null),
			}),
		).toBe(2);

		expect(FormulaEngine.validateSyntax('len(tags)').valid).toBe(true);
		expect(FormulaEngine.validateSyntax('len(tags, extra)').valid).toBe(false);
	});

	it('evaluates coalesce() returning first non-empty value while preserving 0', () => {
		expect(FormulaEngine.evaluateSafe('coalesce(a, b, 42)', { a: null, b: '' })).toBe(42);
		expect(FormulaEngine.evaluateSafe('coalesce(a, b, 42)', { a: 0, b: 99 })).toBe(0);
		expect(FormulaEngine.evaluateSafe('coalesce(a, b, c)', { a: undefined, b: 'not-num', c: 17 })).toBe(17);
		expect(FormulaEngine.evaluateSafe('coalesce(a, b)', {})).toBe(0);

		// String / lookup fallback via evaluateValue / evaluateFormula
		expect(evaluateFormula('coalesce(nickname, name, "Unknown")', { nickname: '', name: 'Ursula' })).toBe('Ursula');
		expect(evaluateFormula('coalesce(nickname, "Unknown")', { nickname: null })).toBe('Unknown');
		expect(
			evaluateFormula(
				'coalesce(lookup(author, "country"), "N/A")',
				{ author: '[[Missing]]' },
				{ resolveLookup: () => undefined },
			),
		).toBe('N/A');
	});

	it('evaluates if(cond, a, b) across all 6 comparison operators (>, >=, <, <=, ==, !=) and truthiness', () => {
		const rec = makeRecord('Item', { score: 8, status: 'done', active: true, archived: false });

		expect(FormulaEngine.evaluateSafe('if(score > 8, 100, 10)', rec)).toBe(10);
		expect(FormulaEngine.evaluateSafe('if(score > 7, 100, 10)', rec)).toBe(100);
		expect(FormulaEngine.evaluateSafe('if(score >= 8, 100, 10)', rec)).toBe(100);
		expect(FormulaEngine.evaluateSafe('if(score < 8, 100, 10)', rec)).toBe(10);
		expect(FormulaEngine.evaluateSafe('if(score <= 8, 100, 10)', rec)).toBe(100);
		expect(FormulaEngine.evaluateSafe('if(score == 8, 1, 0)', rec)).toBe(1);
		expect(FormulaEngine.evaluateSafe('if(score != 8, 1, 0)', rec)).toBe(0);
		expect(FormulaEngine.evaluateSafe('if(score != 5, 1, 0)', rec)).toBe(1);

		// String comparisons & string branch return values
		expect(evaluateFormula('if(status == "done", "Complete", "Open")', rec)).toBe('Complete');
		expect(evaluateFormula('if(status != "done", "Open", "Closed")', rec)).toBe('Closed');

		// Boolean & nested conditions
		expect(FormulaEngine.evaluateSafe('if(active, 1, 0)', rec)).toBe(1);
		expect(FormulaEngine.evaluateSafe('if(archived, 1, 0)', rec)).toBe(0);
		expect(evaluateFormula('if(score >= 9, "S", if(score >= 7, "A", "B"))', rec)).toBe('A');

		// Arity validation & strict === rejection
		expect(FormulaEngine.validateSyntax('if(score > 5, 1)').valid).toBe(false);
		expect(FormulaEngine.validateSyntax('if(score === 8, 1, 0)').valid).toBe(false);
	});

	it('evaluates lookup(linkField, targetProp) for resolved, missing, and non-wikilink values', () => {
		const { app } = createMockApp([
			{ path: 'Authors/Frank Herbert.md', fm: { country: 'USA', birthYear: 1920 } },
		]);
		const resolver = (linkValue: unknown, targetProp: string) =>
			lookupWikilinkProperty(app, linkValue, targetProp, 'Library/Dune.md');

		const resolvedRec = makeRecord('Dune', { author: '[[Frank Herbert]]' });
		const missingRec = makeRecord('Unknown', { author: '[[Does Not Exist]]' });
		const plainRec = makeRecord('Plain', { author: 'Frank Herbert' });

		expect(evaluateFormula('lookup(author, "country")', resolvedRec, { resolveLookup: resolver })).toBe('USA');
		expect(evaluateFormula('lookup(author, "birthYear")', resolvedRec, { resolveLookup: resolver })).toBe(1920);
		expect(FormulaEngine.evaluateSafe('lookup(author, "birthYear") + 80', resolvedRec, false, { resolveLookup: resolver })).toBe(2000);

		// Missing target & missing property return null via evaluateValue and 0 via evaluateSafe
		expect(evaluateFormula('lookup(author, "country")', missingRec, { resolveLookup: resolver })).toBeNull();
		expect(FormulaEngine.evaluateSafe('lookup(author, "birthYear")', missingRec, false, { resolveLookup: resolver })).toBe(0);
		expect(evaluateFormula('lookup(author, "nonexistent")', resolvedRec, { resolveLookup: resolver })).toBeNull();

		// Plain text (non-wikilink) strictly resolves to null
		expect(evaluateFormula('lookup(author, "country")', plainRec, { resolveLookup: resolver })).toBeNull();

		// Works through default vault lookup resolver as well
		FormulaEngine.setDefaultLookupResolver((val, prop, src) => lookupWikilinkProperty(app, val, prop, src));
		expect(FormulaEngine.getRecordValue(resolvedRec, 'formula.authorCountry', {
			authorCountry: 'lookup(author, "country")',
		})).toBe('USA');
		expect(evaluateFormula('if(lookup(author, "country") == "USA", "US", "Other")', resolvedRec)).toBe('US');
	});
});

describe('B5.b QueryEngine: relative date tokens', () => {
	it('parses all 6 relative date tokens (with or without $ prefix) and rejects invalid tokens', () => {
		expect(parseRelativeDateToken('today')).toBe('today');
		expect(parseRelativeDateToken('$TODAY')).toBe('today');
		expect(parseRelativeDateToken('last_7_days')).toBe('last_7_days');
		expect(parseRelativeDateToken('$last_30_days')).toBe('last_30_days');
		expect(parseRelativeDateToken(' this_month ')).toBe('this_month');
		expect(parseRelativeDateToken('this_year')).toBe('this_year');
		expect(parseRelativeDateToken('next_30_days')).toBe('next_30_days');
		expect(parseRelativeDateToken('next_week')).toBeNull();
		expect(parseRelativeDateToken('2026-04-15')).toBeNull();
	});

	it('resolves exact date ranges for all 6 relative date tokens', () => {
		const fixedNow = new Date(2026, 3, 15, 14, 0, 0); // 2026-04-15

		expect(resolveRelativeDateRange('today', fixedNow)).toMatchObject({
			startIso: '2026-04-15',
			endIso: '2026-04-15',
		});
		expect(resolveRelativeDateRange('last_7_days', fixedNow)).toMatchObject({
			startIso: '2026-04-09',
			endIso: '2026-04-15',
		});
		expect(resolveRelativeDateRange('last_30_days', fixedNow)).toMatchObject({
			startIso: '2026-03-17',
			endIso: '2026-04-15',
		});
		expect(resolveRelativeDateRange('this_month', fixedNow)).toMatchObject({
			startIso: '2026-04-01',
			endIso: '2026-04-30',
		});
		expect(resolveRelativeDateRange('this_year', fixedNow)).toMatchObject({
			startIso: '2026-01-01',
			endIso: '2026-12-31',
		});
		expect(resolveRelativeDateRange('next_30_days', fixedNow)).toMatchObject({
			startIso: '2026-04-15',
			endIso: '2026-05-15',
		});

		// Leap-year February month end
		const leapFeb = new Date(2024, 1, 10);
		expect(resolveRelativeDateRange('this_month', leapFeb)).toMatchObject({
			startIso: '2024-02-01',
			endIso: '2024-02-29',
		});
	});

	it('filters records accurately via QueryEngine.matchesRule for all 6 relative date tokens', () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date(2026, 3, 15, 12, 0, 0)); // 2026-04-15

		const records = [
			makeRecord('PrevYear', { date: '2025-12-31' }),
			makeRecord('EarlyYear', { date: '2026-02-01' }),
			makeRecord('Last30In', { date: '2026-03-17' }),
			makeRecord('MonthStart', { date: '2026-04-01' }),
			makeRecord('Last7Start', { date: '2026-04-09' }),
			makeRecord('Today', { date: '2026-04-15' }),
			makeRecord('Next30End', { date: '2026-05-15' }),
			makeRecord('BeyondNext30', { date: '2026-05-16' }),
		];

		const byToken = (token: string, op: 'is' | 'is_not' | 'gte' | 'lt' = 'is') =>
			QueryEngine.filterRecords(records, {
				viewFilters: {
					logic: 'and',
					rules: [{ id: 'r1', property: 'date', operator: op, value: token }],
				},
			}).map(r => r.title);

		expect(byToken('today')).toEqual(['Today']);
		expect(byToken('last_7_days')).toEqual(['Last7Start', 'Today']);
		expect(byToken('last_30_days')).toEqual(['Last30In', 'MonthStart', 'Last7Start', 'Today']);
		expect(byToken('this_month')).toEqual(['MonthStart', 'Last7Start', 'Today']);
		expect(byToken('this_year')).toEqual([
			'EarlyYear',
			'Last30In',
			'MonthStart',
			'Last7Start',
			'Today',
			'Next30End',
			'BeyondNext30',
		]);
		expect(byToken('next_30_days')).toEqual(['Today', 'Next30End']);

		// Negation and range comparisons
		expect(byToken('this_year', 'is_not')).toEqual(['PrevYear']);
		expect(byToken('$today', 'gte')).toEqual(['Today', 'Next30End', 'BeyondNext30']);
		expect(byToken('last_7_days', 'lt')).toEqual(['PrevYear', 'EarlyYear', 'Last30In', 'MonthStart']);
	});
});

describe('B5.c DrilldownComposer: 1:1 multi-layer composition', () => {
	it('combines Period Scope + Tab Filter + Widget Filter + Window Rules + Slice without dropping parent rules', () => {
		const space = makeSpace({
			roles: {
				primaryDate: 'finishedDate',
				periodFilter: { id: 'pf-1', property: 'status', operator: 'is', value: 'Completed' },
			},
		});

		const tabFilter: FilterGroup = {
			logic: 'or',
			rules: [
				{ id: 't1', property: 'format', operator: 'is', value: 'Hardcover' },
				{ id: 't2', property: 'format', operator: 'is', value: 'Paperback' },
			],
		};

		const widgetFilter: FilterGroup = {
			logic: 'and',
			rules: [{ id: 'w1', property: 'rating', operator: 'gte', value: '8' }],
		};

		const composed = composeWidgetDrilldown({
			space,
			timeScope: 'month',
			year: 2026,
			month: 2,
			tabFilter,
			tabName: 'Print Books',
			widgetFilter,
			baseRules: [{ id: 'win-1', property: 'pages', operator: 'gte', value: '200' }],
			baseGroups: [
				{
					logic: 'or',
					rules: [
						{ id: 'bg-1', property: 'language', operator: 'is', value: 'EN' },
						{ id: 'bg-2', property: 'language', operator: 'is', value: 'TR' },
					],
				},
			],
			field: 'genre',
			val: 'Sci-Fi',
		});

		// Verify all flat rules are preserved (period start, period end, periodFilter, baseRule, slice)
		expect(composed.rules).toHaveLength(5);
		expect(composed.rules).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ property: 'finishedDate', operator: 'gte', value: '2026-02-01' }),
				expect.objectContaining({ property: 'finishedDate', operator: 'lte', value: '2026-02-28' }),
				expect.objectContaining({ property: 'status', operator: 'is', value: 'Completed' }),
				expect.objectContaining({ property: 'pages', operator: 'gte', value: '200' }),
				expect.objectContaining({ property: 'genre', operator: 'is', value: 'Sci-Fi' }),
			]),
		);

		// Verify all 3 subgroups (tabFilter, widgetFilter, baseGroup) are preserved with intact logic
		expect(composed.groups).toHaveLength(3);
		expect(composed.groups![0].logic).toBe('or');
		expect(composed.groups![0].rules).toHaveLength(2);
		expect(composed.groups![1].logic).toBe('and');
		expect(composed.groups![2].logic).toBe('or');
		expect(composed.label).toContain('Feb 2026');
		expect(composed.label).toContain('Print Books');
		expect(composed.label).toContain('genre: Sci-Fi');

		// Deep-clone isolation: mutating source tabFilter must not mutate composed output
		tabFilter.rules[0].value = 'MUTATED';
		expect(composed.groups![0].rules[0].value).toBe('Hardcover');

		// End-to-end execution through QueryEngine verifies exact 1:1 matching
		const records = [
			makeRecord('ExactMatch', {
				finishedDate: '2026-02-14',
				status: 'Completed',
				format: 'Paperback',
				rating: 9,
				pages: 320,
				language: 'TR',
				genre: 'Sci-Fi',
			}),
			makeRecord('WrongMonth', {
				finishedDate: '2026-03-01',
				status: 'Completed',
				format: 'Paperback',
				rating: 9,
				pages: 320,
				language: 'TR',
				genre: 'Sci-Fi',
			}),
			makeRecord('WrongTabFormat', {
				finishedDate: '2026-02-14',
				status: 'Completed',
				format: 'Audiobook',
				rating: 9,
				pages: 320,
				language: 'TR',
				genre: 'Sci-Fi',
			}),
			makeRecord('WrongWidgetRating', {
				finishedDate: '2026-02-14',
				status: 'Completed',
				format: 'Hardcover',
				rating: 6,
				pages: 320,
				language: 'EN',
				genre: 'Sci-Fi',
			}),
			makeRecord('WrongWindowPages', {
				finishedDate: '2026-02-14',
				status: 'Completed',
				format: 'Hardcover',
				rating: 9,
				pages: 150,
				language: 'EN',
				genre: 'Sci-Fi',
			}),
			makeRecord('WrongSliceGenre', {
				finishedDate: '2026-02-14',
				status: 'Completed',
				format: 'Hardcover',
				rating: 9,
				pages: 320,
				language: 'EN',
				genre: 'Fantasy',
			}),
		];

		const matched = QueryEngine.filterRecords(records, {
			viewFilters: { logic: 'and', rules: composed.rules, groups: composed.groups },
		});
		expect(matched.map(r => r.title)).toEqual(['ExactMatch']);
	});

	it('handles year scope, all-time scope, and empty-slice checks cleanly', () => {
		const space = makeSpace();
		const yearDrill = composeWidgetDrilldown({
			space,
			timeScope: 'year',
			year: 2025,
			month: 1,
			field: 'author',
			isEmptyCheck: true,
		});
		expect(yearDrill.rules).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ property: 'finishedDate', operator: 'gte', value: '2025-01-01' }),
				expect.objectContaining({ property: 'finishedDate', operator: 'lte', value: '2025-12-31' }),
				expect.objectContaining({ property: 'author', operator: 'empty', value: '' }),
			]),
		);

		const allDrill = composeWidgetDrilldown({
			space,
			timeScope: 'library',
			year: 2025,
			month: 1,
			field: 'rating',
			operator: 'not_empty',
		});
		expect(allDrill.rules).toHaveLength(1);
		expect(allDrill.rules[0]).toMatchObject({ property: 'rating', operator: 'not_empty' });
	});
});

describe('B5.d NotesExtractor: replaceHeadingSection & replaceNoteBody', () => {
	it('replaces target heading section while preserving YAML frontmatter, leading HR, and sibling headings', () => {
		const raw = [
			'---',
			'title: Solaris',
			'rating: 9',
			'---',
			'# Solaris',
			'',
			'## Summary',
			'Ocean planet mystery.',
			'',
			'## Notes',
			'---',
			'Old thoughts.',
			'### Old Subheading',
			'- Old bullet',
			'',
			'## Links',
			'https://example.com',
			'',
		].join('\n');

		const updated = replaceHeadingSection(raw, 'notes', 'Updated reflection.\n- Crisp pacing');

		expect(updated.startsWith('---\ntitle: Solaris\nrating: 9\n---\n')).toBe(true);
		expect(updated).toContain('## Summary\nOcean planet mystery.');
		expect(updated).toContain('## Notes\n---\nUpdated reflection.\n- Crisp pacing\n\n## Links\nhttps://example.com');
		expect(updated).not.toContain('Old thoughts.');
		expect(updated).not.toContain('Old Subheading');
		expect(extractHeadingSection(updated, 'Notes')).toBe('Updated reflection.\n- Crisp pacing');
	});

	it('appends missing heading without touching YAML frontmatter and ignores empty append', () => {
		const raw = '---\ntitle: Dune\n---\n# Dune\nSome intro.\n';

		// Empty content on missing heading must be a no-op
		expect(replaceHeadingSection(raw, 'Notes', '   \n  ')).toBe(raw);

		const appended = replaceHeadingSection(raw, 'Notes', 'Desert worldbuilding.');
		expect(appended).toBe('---\ntitle: Dune\n---\n# Dune\nSome intro.\n\n## Notes\nDesert worldbuilding.\n');
		expect(extractHeadingSection(appended, 'Notes')).toBe('Desert worldbuilding.');
	});

	it('ignores fake headings inside backtick and tilde code fences during search and section end detection', () => {
		const raw = [
			'---',
			'title: CodeNote',
			'---',
			'```md',
			'## Notes',
			'Not the real section',
			'```',
			'',
			'## Notes',
			'Real intro.',
			'~~~markdown',
			'## FakePeerHeadingInsideFence',
			'Still inside Notes!',
			'~~~',
			'Trailing note line.',
			'',
			'## After',
			'Keep this section.',
		].join('\n');

		const updated = replaceHeadingSection(raw, 'Notes', 'Brand new content.');
		expect(updated).toContain('```md\n## Notes\nNot the real section\n```');
		expect(updated).toContain('## Notes\nBrand new content.\n\n## After\nKeep this section.');
		expect(updated).not.toContain('FakePeerHeadingInsideFence');
		expect(updated).not.toContain('Trailing note line.');
	});

	it('handles empty replacement cleanly without corrupting surrounding headings', () => {
		const raw = '---\ntitle: Test\n---\n## Notes\nOld text\n\n## Next\nStill here.\n';
		const cleared = replaceHeadingSection(raw, 'Notes', '   ');
		expect(cleared).toContain('---\ntitle: Test\n---\n## Notes\n\n## Next\nStill here.\n');
		expect(extractHeadingSection(cleared, 'Notes')).toBe('');
	});

	it('replaceNoteBody preserves YAML frontmatter intact, handles empty content, and works without frontmatter', () => {
		const withFm = '---\ntitle: Film\ntags:\n  - drama\n---\nOld body line 1\nOld body line 2\n';
		expect(replaceNoteBody(withFm, 'New body content.')).toBe(
			'---\ntitle: Film\ntags:\n  - drama\n---\nNew body content.\n',
		);

		// Empty content keeps only frontmatter
		expect(replaceNoteBody(withFm, '   ')).toBe('---\ntitle: Film\ntags:\n  - drama\n---\n');

		// No frontmatter
		expect(replaceNoteBody('Just text', 'Replaced text')).toBe('Replaced text\n');
		expect(replaceNoteBody('Just text', '')).toBe('');

		// CRLF preservation
		const crlf = '---\r\ntitle: CRLF\r\n---\r\nOld\r\n';
		expect(replaceNoteBody(crlf, 'Line 1\nLine 2')).toBe('---\r\ntitle: CRLF\r\n---\r\nLine 1\r\nLine 2\r\n');
	});
});

describe('B5.e Inline Table Editing: isWritableField & parseCellInput', () => {
	it('isWritableField blocks file.*, formula.*, empty strings, and prototype pollution keys', () => {
		expect(isWritableField('status')).toBe(true);
		expect(isWritableField('play-time')).toBe(true);
		expect(isWritableField('  rating  ')).toBe(true);

		expect(isWritableField('')).toBe(false);
		expect(isWritableField('   ')).toBe(false);
		expect(isWritableField('file.name')).toBe(false);
		expect(isWritableField('file.mtime')).toBe(false);
		expect(isWritableField('formula.score')).toBe(false);
		expect(isWritableField('__proto__')).toBe(false);
		expect(isWritableField('constructor')).toBe(false);
		expect(isWritableField('prototype')).toBe(false);
	});

	it('parseCellInput rejects NaN/Infinity, validates ISO dates, and deduplicates lists', () => {
		// Numbers
		expect(parseCellInput('42.5', 'number')).toEqual({ ok: true, value: 42.5 });
		expect(parseCellInput('-7', 'number')).toEqual({ ok: true, value: -7 });
		expect(parseCellInput('', 'number')).toEqual({ ok: true, value: undefined });
		expect(parseCellInput('NaN', 'number')).toEqual({ ok: false });
		expect(parseCellInput('Infinity', 'number')).toEqual({ ok: false });
		expect(parseCellInput('-Infinity', 'number')).toEqual({ ok: false });
		expect(parseCellInput('12px', 'number')).toEqual({ ok: false });

		// Booleans
		expect(parseCellInput('yes', 'boolean')).toEqual({ ok: true, value: true });
		expect(parseCellInput('true', 'boolean')).toEqual({ ok: true, value: true });
		expect(parseCellInput('0', 'boolean')).toEqual({ ok: true, value: false });
		expect(parseCellInput('no', 'boolean')).toEqual({ ok: true, value: false });
		expect(parseCellInput('', 'boolean')).toEqual({ ok: true, value: undefined });
		expect(parseCellInput('maybe', 'boolean')).toEqual({ ok: false });

		// Dates
		expect(parseCellInput('2026-04-15', 'date')).toEqual({ ok: true, value: '2026-04-15' });
		expect(parseCellInput('2024-02-29', 'date')).toEqual({ ok: true, value: '2024-02-29' });
		expect(parseCellInput('', 'date')).toEqual({ ok: true, value: undefined });
		expect(parseCellInput('2026-02-29', 'date')).toEqual({ ok: false });
		expect(parseCellInput('2026-04-31', 'date')).toEqual({ ok: false });
		expect(parseCellInput('15/04/2026', 'date')).toEqual({ ok: false });

		// Lists (trim + drop empties + deduplicate preserving order)
		expect(parseCellInput(' sci-fi, classic, , sci-fi , award ', 'list')).toEqual({
			ok: true,
			value: ['sci-fi', 'classic', 'award'],
		});
		expect(parseCellInput('   ', 'list')).toEqual({ ok: true, value: [] });

		// Text / fallback
		expect(parseCellInput('  Dune  ', 'text')).toEqual({ ok: true, value: 'Dune' });
		expect(parseCellInput('   ', 'text')).toEqual({ ok: true, value: undefined });
	});
});

describe('B5.f Backup Round-Trip: sanitizeImportedSettings 100% lossless preservation', () => {
	it('preserves full settings losslessly including >6 pinnedFavorites, empty tagsProperties: [], and all v2 fields', () => {
		const tenFavorites = Array.from({ length: 10 }, (_, idx) => `Library/Books/Book-${idx + 1}.md`);

		const fullSettings: CurioSettings = {
			schemaVersion: 2,
			themeMode: 'light',
			locale: 'tr',
			accentHex: '#2B6CB0',
			background: {
				mode: 'gradient',
				colorA: '#1B2432',
				colorB: '#2C3E50',
				style: 'diagonal',
				intensity: 0.62,
			},
			hideViewHeader: false,
			inspectorSortMode: 'alpha',
			listNavigationMode: 'pagination',
			listPageSize: 96,
			activeSpaceId: 'books',
			activeView: 'calendar',
			activeTimeScope: 'month',
			activeYear: 2026,
			activeMonth: 4,
			headerTabs: ['home', 'records', 'calendar', 'diary', 'notes', 'tags', 'dashboard', 'profile'],
			profile: {
				displayName: 'Saim Archive',
				bio: 'Curated books, films, and notes.',
				avatarPath: 'Assets/avatar.webp',
				bannerPath: 'Assets/banner.jpg',
				bannerFocusY: 64,
				showBanner: false,
			},
			ambient: {
				season: 'winter',
				animated: false,
			},
			overviewPins: [{ spaceId: 'books', widgetId: 'w-rating', spanOverride: 6 }],
			statsOverview: {
				builtins: [
					{ id: 'cross_activity', span: 8 },
					{ id: 'archive_mix', span: 4, viewMode: 'bar', hidden: false },
					{ id: 'unified_heatmap', span: 12, hidden: true },
				],
				dateSourceBySpace: { books: 'finishedDate', films: '__none__' },
			},
			customTemplates: [
				{
					id: 'tpl-editorial',
					name: 'Editorial Digest',
					widgets: [
						{ id: 'tw-1', type: 'distribution', title: 'By Genre', field: 'genre', span: 6, formulaExpr: 'pages / 100' },
					],
					indexStrip: [
						{ id: 'ti-1', label: 'Avg Pages', field: 'pages', aggregation: 'avg', formulaExpr: 'pages * 1' },
					],
				},
			],
			spaces: [
				{
					id: 'books',
					name: 'Books',
					source: {
						mode: 'property',
						value: 'type=book',
						propertyKey: 'type',
						propertyValue: 'book',
						extraFilters: {
							logic: 'and',
							rules: [{ id: 'ef-1', property: 'archived', operator: 'is_not', value: 'true' }],
							groups: [
								{
									logic: 'or',
									rules: [
										{ id: 'ef-2', property: 'format', operator: 'is', value: 'Hardcover' },
										{ id: 'ef-3', property: 'format', operator: 'is', value: 'Paperback' },
									],
								},
							],
						},
					},
					roles: {
						primaryDate: 'finishedDate',
						rangeStartDate: 'startedDate',
						coverImage: 'cover',
						periodFilter: { id: 'pf-1', property: 'status', operator: 'is', value: 'Completed' },
					},
					features: {
						calendarEnabled: true,
						diaryEnabled: true,
						diaryShowInProgress: false,
						diaryStartDate: 'startedDate',
						diaryEndDate: 'finishedDate',
						diaryDisplayFields: ['author', 'pages', 'rating'],
						diaryLayout: 'posters',
						diaryRatingField: 'rating',
						diaryRatingScale: 10,
						diaryPosterStyle: { cardSize: 180, imageFit: 'contain', aspectRatio: 1.45 },
						notesEnabled: true,
						notesSourceMode: 'heading',
						notesHeading: 'Reflections',
						notesProperty: 'summary',
						notesLayout: 'grid',
						notesPosterStyle: { cardSize: 96, imageFit: 'cover', aspectRatio: 1.3 },
						notesShowCovers: false,
						tagsEnabled: true,
						tagsProperties: [],
						tagsViewMode: 'cards',
					},
					globalFilters: {
						logic: 'and',
						rules: [{ id: 'gf-1', property: 'draft', operator: 'is_not', value: 'true' }],
					},
					formulas: {
						hours: 'minutes / 60',
					},
					propertyFormats: {
						minutes: { mode: 'duration_min', display: 'hm', decimals: 1, unit: 'm' },
					},
					indexStrip: [
						{ id: 'ix-1', label: 'Total Pages', field: 'pages', aggregation: 'sum' },
					],
					widgets: [
						{ id: 'w-rating', type: 'score_dist', title: 'Ratings', field: 'rating', span: 6 },
					],
					dashboardTabs: [
						{
							id: 'tab-main',
							name: 'Overview',
							widgets: [{ id: 'w-rating', type: 'score_dist', title: 'Ratings', field: 'rating', span: 6 }],
							indexStrip: [{ id: 'ix-1', label: 'Total Pages', field: 'pages', aggregation: 'sum' }],
							filter: {
								logic: 'and',
								rules: [{ id: 'tf-1', property: 'status', operator: 'is', value: 'Completed' }],
							},
						},
					],
					activeDashboardTabId: 'tab-main',
					baseViews: [
						{
							id: 'bv-all',
							name: 'All Books',
							layout: 'table',
							cardSize: 200,
							imageProperty: 'cover',
							imageFit: 'cover',
							aspectRatio: 1.5,
							sorts: [{ id: 's-1', property: 'finishedDate', direction: 'desc' }],
							filters: { logic: 'and', rules: [] },
							visibleProperties: ['author', 'rating', 'pages'],
							propertiesInitialized: true,
							summaries: { pages: 'sum', rating: 'avg' },
						},
					],
					activeBaseViewId: 'bv-all',
					calendarDateField: 'finishedDate',
					calendarShowCovers: true,
					calendarLayout: 'list',
					calendarHideEmptyDays: true,
					calendarSidebarCollapsed: false,
					calendarMetaFields: ['author', 'rating'],
					calendarDimRule: { property: 'reread', value: 'true', mode: 'fade' },
					pinnedFavorites: tenFavorites,
					homePinnedViewIds: ['bv-all'],
					homeShowYtd: false,
					homeBlocks: [{ id: 'hb-1', type: 'custom_shelf', title: 'Currently Reading', ruleMode: 'date_span', limit: 12 }],
					homeHeroMetrics: [
						{ id: 'hh-1', preset: 'total' },
						{ id: 'hh-2', metric: { id: 'hh-m2', label: 'Hours', field: 'minutes', aggregation: 'formula', formulaExpr: 'minutes / 60' } },
					],
					homeWidgets: [{ id: 'hw-1', type: 'metric', title: 'Avg Rating', field: 'rating', span: 4 }],
					homePosterStyle: { cardSize: 240, imageFit: 'cover', aspectRatio: 0.55 },
					profileWidgets: [{ id: 'pw-1', type: 'distribution', title: 'Top Authors', field: 'author', span: 6 }],
					profileBentoItems: [
						{ id: 'pb-1', preset: 'about' },
						{ id: 'pb-2', preset: 'top_category', field: 'genre' },
						{ id: 'pb-3', metric: { id: 'pb-m3', label: 'Pages', field: 'pages', aggregation: 'sum', formulaExpr: 'pages * 1' } },
					],
					profileShowBento: true,
					profileShowFavorites: true,
					profileCategoryField: 'genre',
					pinnedLinkProperties: [{ property: 'goodreads', label: 'Goodreads' }, { property: 'storygraph' }],
					inspectorQuickFields: ['status', 'rating', 'author'],
					inspectorHiddenFields: ['isbn', 'sourceUrl', 'importHash'],
				},
				{
					id: 'films',
					name: 'Films',
					source: { mode: 'folder', value: 'Media/Films' },
					roles: { primaryDate: 'watchedDate' },
					features: {
						calendarEnabled: true,
						diaryEnabled: false,
						// tagsProperties intentionally omitted (undefined)
					},
					globalFilters: { logic: 'and', rules: [] },
					formulas: {},
					indexStrip: [],
					widgets: [],
					baseViews: [],
				},
			],
		};

		const roundTripped = sanitizeImportedSettings(JSON.stringify(fullSettings));

		// 1. >6 pinnedFavorites (10 paths) survive with ZERO truncation
		expect(roundTripped.spaces[0].pinnedFavorites).toHaveLength(10);
		expect(roundTripped.spaces[0].pinnedFavorites).toEqual(tenFavorites);

		// 2. Explicit empty tagsProperties: [] is preserved as [] and distinct from undefined
		expect(roundTripped.spaces[0].features.tagsProperties).toEqual([]);
		expect(roundTripped.spaces[1].features.tagsProperties).toBeUndefined();

		// 3. homePosterStyle boundary values (cardSize: 240, aspectRatio: 0.55) survive without clipping
		expect(roundTripped.spaces[0].homePosterStyle).toEqual({
			cardSize: 240,
			imageFit: 'cover',
			aspectRatio: 0.55,
		});

		// 4. All top-level settings round-trip losslessly
		expect(roundTripped.profile).toEqual(fullSettings.profile);
		expect(roundTripped.ambient).toEqual(fullSettings.ambient);
		expect(roundTripped.background).toEqual(fullSettings.background);
		expect(roundTripped.headerTabs).toEqual(fullSettings.headerTabs);
		expect(roundTripped.listNavigationMode).toBe('pagination');
		expect(roundTripped.listPageSize).toBe(96);
		expect(roundTripped.customTemplates).toEqual(fullSettings.customTemplates);
		expect(roundTripped.statsOverview).toEqual(fullSettings.statsOverview);

		// 5. All per-space settings round-trip losslessly
		const sp = roundTripped.spaces[0];
		expect(sp.inspectorQuickFields).toEqual(['status', 'rating', 'author']);
		expect(sp.inspectorHiddenFields).toEqual(['isbn', 'sourceUrl', 'importHash']);
		expect(sp.profileBentoItems).toEqual(fullSettings.spaces[0].profileBentoItems);
		expect(sp.homeHeroMetrics).toEqual(fullSettings.spaces[0].homeHeroMetrics);
		expect(sp.source.extraFilters).toEqual(fullSettings.spaces[0].source.extraFilters);
		expect(sp.calendarMetaFields).toEqual(['author', 'rating']);
		expect(sp.calendarDimRule).toEqual({ property: 'reread', value: 'true', mode: 'fade' });
		expect(sp.dashboardTabs).toEqual(fullSettings.spaces[0].dashboardTabs);
		expect(sp.baseViews).toEqual(fullSettings.spaces[0].baseViews);
		expect(sp.propertyFormats).toEqual(fullSettings.spaces[0].propertyFormats);
	});
});

describe('B5.g WikilinkResolver: strict parsing, resolution & safe lookup', () => {
	it('parseStrictWikilink rejects plain text and parses [[Author]] & [[path/Note#Heading|Alias]]', () => {
		expect(parseStrictWikilink('Author')).toBeNull();
		expect(parseStrictWikilink('See [[Author]] here')).toBeNull();
		expect(parseStrictWikilink('[[A]] [[B]]')).toBeNull();
		expect(parseStrictWikilink('[[]]')).toBeNull();
		expect(parseStrictWikilink('[[   ]]')).toBeNull();
		expect(parseStrictWikilink(123)).toBeNull();
		expect(parseStrictWikilink(null)).toBeNull();

		expect(parseStrictWikilink('[[Author]]')).toEqual({
			target: 'Author',
			display: 'Author',
			raw: '[[Author]]',
		});

		expect(parseStrictWikilink('  [[path/Note#Heading|Alias]]  ')).toEqual({
			target: 'path/Note',
			subpath: 'Heading',
			alias: 'Alias',
			display: 'Alias',
			raw: '[[path/Note#Heading|Alias]]',
		});

		expect(parseStrictWikilink('[[People/Authors/Ursula]]')).toEqual({
			target: 'People/Authors/Ursula',
			display: 'Ursula',
			raw: '[[People/Authors/Ursula]]',
		});
	});

	it('resolveExistingWikilink returns null for missing files, non-md files, and plain text; resolves existing .md', () => {
		const { app } = createMockApp([
			{ path: 'People/Author.md', extension: 'md', fm: { country: 'UK' } },
			{ path: 'Assets/cover.png', extension: 'png' },
		]);

		expect(resolveExistingWikilink(app, '[[Missing]]', 'Library/Book.md')).toBeNull();
		expect(resolveExistingWikilink(app, '[[Assets/cover.png]]', 'Library/Book.md')).toBeNull();
		expect(resolveExistingWikilink(app, 'Author', 'Library/Book.md')).toBeNull();

		const resolved = resolveExistingWikilink(app, '[[People/Author#Bio|A. Author]]', 'Library/Book.md');
		expect(resolved).not.toBeNull();
		expect(resolved!.file.path).toBe('People/Author.md');
		expect(resolved!.subpath).toBe('Bio');
		expect(resolved!.display).toBe('A. Author');
	});

	it('lookupWikilinkProperty blocks prototype keys, supports arrays and file.name/file.path', () => {
		const { app } = createMockApp([
			{ path: 'People/Le Guin.md', extension: 'md', fm: { country: 'USA', born: 1929 } },
			{ path: 'Assets/photo.png', extension: 'png' },
		]);

		// Blocks prototype pollution / reflection keys
		expect(lookupWikilinkProperty(app, '[[Le Guin]]', '__proto__', 'Library/Book.md')).toBeUndefined();
		expect(lookupWikilinkProperty(app, '[[Le Guin]]', 'constructor', 'Library/Book.md')).toBeUndefined();
		expect(lookupWikilinkProperty(app, '[[Le Guin]]', 'prototype', 'Library/Book.md')).toBeUndefined();
		expect(lookupWikilinkProperty(app, '[[Le Guin]]', 'toString', 'Library/Book.md')).toBeUndefined();

		// File metadata fields
		expect(lookupWikilinkProperty(app, '[[Le Guin]]', 'file.name', 'Library/Book.md')).toBe('Le Guin');
		expect(lookupWikilinkProperty(app, '[[Le Guin]]', 'file.path', 'Library/Book.md')).toBe('People/Le Guin.md');
		expect(lookupWikilinkProperty(app, '[[Le Guin]]', 'file.folder', 'Library/Book.md')).toBe('People');

		// Frontmatter fields
		expect(lookupWikilinkProperty(app, '[[Le Guin]]', 'country', 'Library/Book.md')).toBe('USA');
		expect(lookupWikilinkProperty(app, '[[Le Guin]]', 'born', 'Library/Book.md')).toBe(1929);

		// Arrays: skips plain text, non-md, and missing entries, resolves first existing .md target
		expect(
			lookupWikilinkProperty(
				app,
				['Plain Name', '[[Missing]]', '[[Assets/photo.png]]', '[[Le Guin|UKL]]'],
				'country',
				'Library/Book.md',
			),
		).toBe('USA');
	});
});

describe('B5.h i18n parity: en.ts vs tr.ts', () => {
	it('has 100% identical key sets between en.ts and tr.ts with zero empty strings', () => {
		const enKeys = Object.keys(en).sort();
		const trKeys = Object.keys(tr).sort();

		expect(trKeys).toEqual(enKeys);
		expect(enKeys.length).toBeGreaterThan(0);

		const enRecord = en as Record<string, unknown>;
		const trRecord = tr as Record<string, unknown>;

		for (const key of enKeys) {
			const enVal = enRecord[key];
			const trVal = trRecord[key];

			if (Array.isArray(enVal)) {
				expect(Array.isArray(trVal), `Key "${key}" should be an array in tr.ts`).toBe(true);
				expect((trVal as unknown[]).length, `Array length mismatch for "${key}"`).toBe(enVal.length);
				for (const item of enVal) {
					expect(typeof item === 'string' && item.trim().length > 0, `Empty en array entry in "${key}"`).toBe(true);
				}
				for (const item of trVal as unknown[]) {
					expect(typeof item === 'string' && item.trim().length > 0, `Empty tr array entry in "${key}"`).toBe(true);
				}
			} else {
				expect(typeof enVal === 'string' && enVal.trim().length > 0, `Empty en string for "${key}"`).toBe(true);
				expect(typeof trVal === 'string' && trVal.trim().length > 0, `Empty tr string for "${key}"`).toBe(true);
			}
		}
	});
});
