import { describe, expect, it } from 'vitest';
import { FormulaEngine } from '../src/core/FormulaEngine';
import { QueryEngine, getRecordSearchHaystack } from '../src/core/QueryEngine';
import { Aggregator } from '../src/core/Aggregator';
import { formatScaledNumber } from '../src/core/NumberFormat';
import { ensureDashboardTabs } from '../src/core/DashboardTabs';
import { generateDashboardTemplates } from '../src/core/TemplateEngine';
import { deriveAccentPalette, hexToHsl, hslToHex } from '../src/core/ColorEngine';
import { clampWidgetSpan, getCompatibleProperties, getWidgetRule, WIDGET_RULES } from '../src/widgets/WidgetRegistry';
import { sanitizeImportedSettings } from '../src/settings/backupUtils';
import { setLocale, t } from '../src/i18n';
import type { PropertyDescriptor, VaultRecord } from '../src/types';

const SAMPLE_RECORDS: VaultRecord[] = [
	{
		filePath: 'Notes/A.md',
		basename: 'A',
		title: 'Alpha',
		fields: {
			pages: 400,
			rating: 4.8,
			tags: ['sci-fi', 'classic'],
			status: 'Done',
			startDate: '2026-01-01',
			endDate: '2026-01-10',
			played: true,
		},
		fileFields: { 'file.name': 'A', 'file.folder': 'Notes', 'file.mtime': '2026-01-10' },
	},
	{
		filePath: 'Notes/B.md',
		basename: 'B',
		title: 'Beta',
		fields: {
			pages: 200,
			rating: 4.2,
			tags: ['design'],
			status: 'Done',
			startDate: '2026-02-01',
			endDate: '2026-02-20',
			played: true,
		},
		fileFields: { 'file.name': 'B', 'file.folder': 'Notes', 'file.mtime': '2026-02-20' },
	},
	{
		filePath: 'Notes/C.md',
		basename: 'C',
		title: 'Gamma',
		fields: {
			pages: 600,
			tags: ['sci-fi'],
			status: 'Active',
			startDate: '2026-03-01',
			played: false,
		},
		fileFields: { 'file.name': 'C', 'file.folder': 'Notes', 'file.mtime': '2026-03-05' },
	},
];

const SAMPLE_SCHEMA: PropertyDescriptor[] = [
	{ key: 'pages', kind: 'note', type: 'number', coverage: 1, sampleValues: ['400', '200', '600'] },
	{ key: 'rating', kind: 'note', type: 'number', coverage: 0.67, sampleValues: ['4.8', '4.2'] },
	{ key: 'tags', kind: 'note', type: 'list', coverage: 1, sampleValues: ['sci-fi', 'design'] },
	{ key: 'status', kind: 'note', type: 'text', coverage: 1, sampleValues: ['Done', 'Active'] },
	{ key: 'startDate', kind: 'note', type: 'date', coverage: 1, sampleValues: ['2026-01-01'] },
	{ key: 'endDate', kind: 'note', type: 'date', coverage: 0.67, sampleValues: ['2026-01-10'] },
	{ key: 'played', kind: 'note', type: 'boolean', coverage: 1, sampleValues: ['true', 'false'] },
];

describe('FormulaEngine (CSP-safe math & date-diff)', () => {
	it('evaluates arithmetic, precedence, parentheses, and Math helpers', () => {
		expect(FormulaEngine.evaluateSafe('(pages * 1.5) / 60', SAMPLE_RECORDS[0])).toBe(10);
		expect(FormulaEngine.evaluateSafe('Math.max(0, 500 - pages)', SAMPLE_RECORDS[0])).toBe(100);
		expect(FormulaEngine.evaluateSafe('Math.round((pages / 3))', SAMPLE_RECORDS[1])).toBe(67);
	});

	it('handles division by zero and missing properties gracefully without throwing', () => {
		expect(FormulaEngine.evaluateSafe('pages / 0', SAMPLE_RECORDS[0])).toBe(0);
		expect(FormulaEngine.evaluateSafe('rating * 10', SAMPLE_RECORDS[2])).toBe(0);
	});

	it('evaluates days(start, end) inclusive span helper including Unicode property names', () => {
		expect(FormulaEngine.evaluateSafe('days(startDate, endDate)', SAMPLE_RECORDS[0])).toBe(10);
		expect(FormulaEngine.evaluateSafe('days(startDate, endDate)', SAMPLE_RECORDS[1])).toBe(20);
		const trRecord: VaultRecord = {
			filePath: 'Notlar/TR.md',
			basename: 'TR',
			title: 'TR',
			fields: { 'başlangıçTarihi': '2026-04-01', 'bitişTarihi': '2026-04-05' },
			fileFields: { 'file.name': 'TR', 'file.folder': 'Notlar', 'file.mtime': '2026-04-05' },
		};
		expect(FormulaEngine.evaluateSafe('days(başlangıçTarihi, bitişTarihi)', trRecord)).toBe(5);
	});

	it('rejects unsafe code injection in validateSyntax', () => {
		expect(FormulaEngine.validateSyntax('window.alert(1)').valid).toBe(false);
		expect(FormulaEngine.validateSyntax('(pages + 10) / 2').valid).toBe(true);
	});
});

describe('QueryEngine (Bases Filter, Multi-Sort, Group, Summaries)', () => {
	it('filters across All Views + This View scopes with nested AND/OR groups and is empty', () => {
		const res = QueryEngine.filterRecords(SAMPLE_RECORDS, {
			globalFilters: { logic: 'and', rules: [{ id: '1', property: 'pages', operator: 'gte', value: '200' }] },
			viewFilters: { logic: 'and', rules: [{ id: '2', property: 'rating', operator: 'empty', value: '' }] },
		});
		expect(res.map(r => r.title)).toEqual(['Gamma']);

		const nested = QueryEngine.filterRecords(SAMPLE_RECORDS, {
			viewFilters: {
				logic: 'and',
				rules: [{ id: 'n1', property: 'played', operator: 'is', value: 'true' }],
				groups: [{
					logic: 'or',
					rules: [
						{ id: 'n2', property: 'tags', operator: 'is', value: 'design' },
						{ id: 'n3', property: 'pages', operator: 'gte', value: '400' },
					],
				}],
			},
		});
		expect(nested.map(r => r.title)).toEqual(['Alpha', 'Beta']);
	});

	it('sorts multi-level and groups records accurately', () => {
		const sorted = QueryEngine.sortRecords(SAMPLE_RECORDS, [
			{ id: 's1', property: 'status', direction: 'asc' },
			{ id: 's2', property: 'pages', direction: 'desc' },
		]);
		expect(sorted.map(r => r.title)).toEqual(['Gamma', 'Alpha', 'Beta']);

		const groups = QueryEngine.groupRecords(sorted, { property: 'status', direction: 'asc' }, 'Empty');
		expect(groups.map(g => `${g.key}:${g.records.length}`)).toEqual(['Active:1', 'Done:2']);
	});

	it('computes column summaries and fast memoized search haystacks', () => {
		setLocale('en');
		expect(QueryEngine.computeSummary(SAMPLE_RECORDS, 'pages', 'sum')).toBe('1,200');
		expect(QueryEngine.computeSummary(SAMPLE_RECORDS, 'rating', 'avg')).toBe('4.5');
		try {
			setLocale('tr');
			expect(QueryEngine.computeSummary(SAMPLE_RECORDS, 'pages', 'sum')).toBe('1.200');
			expect(QueryEngine.computeSummary(SAMPLE_RECORDS, 'rating', 'avg')).toBe('4,5');
		} finally {
			setLocale('en');
		}
		expect(getRecordSearchHaystack(SAMPLE_RECORDS[0])).toContain('sci-fi');
		expect(getRecordSearchHaystack(SAMPLE_RECORDS[1])).toContain('beta');
	});
});

describe('Aggregator (Metrics, Distribution, Histogram, Coverage, Heatmap)', () => {
	it('computes distribution with includeValues, excludeValues, and totalDistinct cleanly', () => {
		const dist = Aggregator.distribution(SAMPLE_RECORDS, 'tags', {
			topN: 1,
			excludeValues: ['sci-fi'],
		});
		expect(dist.entries.map(e => e.label)).not.toContain('sci-fi');
		expect(dist.totalDistinct).toBe(2);
		expect(dist.allEntries.length).toBe(2);
		expect(dist.missingCount).toBe(0);

		const inc = Aggregator.distribution(SAMPLE_RECORDS, 'tags', {
			includeValues: ['design'],
		});
		expect(inc.entries.map(e => e.label)).toEqual(['design']);
		expect(inc.totalDistinct).toBe(1);
	});

	it('migrates legacy section dividers into separate user-named Dashboard tabs cleanly', () => {
		const legacySpace = {
			id: 'g1',
			name: 'Games',
			source: { mode: 'folder' as const, value: 'Games' },
			roles: {},
			features: { calendarEnabled: true, diaryEnabled: false },
			globalFilters: { logic: 'and' as const, rules: [] },
			formulas: {},
			indexStrip: [{ id: 'ix1', label: 'Total', field: 'file.name', aggregation: 'count' as const }],
			widgets: [
				{ id: 'w1', type: 'metric' as const, title: 'Total', field: 'file.name', span: 4 as const },
				{ id: 'sec1', type: 'metric' as const, title: 'Adult', field: '', span: 12 as const, isSection: true },
				{ id: 'w2', type: 'distribution' as const, title: 'Tags', field: 'tags', span: 6 as const },
			],
			baseViews: [],
		};
		const tabs = ensureDashboardTabs(legacySpace, 'Main');
		expect(tabs.map(t => t.name)).toEqual(['Main', 'Adult']);
		expect(tabs[0].widgets.map(w => w.id)).toEqual(['w1']);
		expect(tabs[0].indexStrip).toHaveLength(1);
		expect(tabs[1].widgets.map(w => w.id)).toEqual(['w2']);
	});

	it('formats scaled numbers (minutes, seconds, custom divisor) and trims histogram outliers', () => {
		setLocale('en');
		expect(formatScaledNumber(1380, { mode: 'duration_min', display: 'h', decimals: 1 })).toBe('23h');
		expect(formatScaledNumber(460, { mode: 'duration_min', display: 'hm' })).toBe('7h 40m');
		expect(formatScaledNumber(3600, { mode: 'duration_sec', display: 'h', decimals: 1 })).toBe('1h');
		expect(formatScaledNumber(2500, { mode: 'custom_scale', divisor: 1000, unit: 'km', decimals: 1 })).toBe('2.5km');
		try {
			setLocale('tr');
			expect(formatScaledNumber(2500, { mode: 'custom_scale', divisor: 1000, unit: 'km', decimals: 1 })).toBe('2,5km');
		} finally {
			setLocale('en');
		}

		// Custom formula metrics must NOT double-scale with the bound property's Space duration formatter
		const formulaRes = Aggregator.computeMetric(
			SAMPLE_RECORDS,
			'pages',
			'formula',
			'pages / 60',
			undefined,
			'h',
			{ mode: 'duration_min', display: 'h', decimals: 1 },
		);
		expect(formulaRes.numericValue).toBe(20);
		expect(formulaRes.display).toBe('20h');

		// Weekday operator match: 2026-01-01 is Thursday (ISO index 3)
		const thuOnly = QueryEngine.filterRecords(SAMPLE_RECORDS, {
			viewFilters: { logic: 'and', rules: [{ id: 'w1', property: 'startDate', operator: 'weekday', value: '3' }] },
		});
		expect(thuOnly.map(r => r.title)).toEqual(['Alpha']);

		// Outlier trimming collapses extreme tail into '+' overflow bucket
		const skewed = [10, 20, 30, 40, 50, 60, 70, 80, 90, 50000].map((v, i) => ({
			filePath: `N/${i}.md`,
			basename: String(i),
			title: String(i),
			fields: { playTime: v },
			fileFields: {},
		}));
		const hist = Aggregator.histogram(skewed, 'playTime', {
			bucketCount: 5,
			trimOutliers: true,
			numberFormat: { mode: 'duration_min', display: 'h', decimals: 0 },
		});
		expect(hist.buckets[hist.buckets.length - 1].overflow).toBe(true);
		expect(hist.buckets[hist.buckets.length - 1].label).toMatch(/\+$/);
	});

	it('computes date-span histogram with Median / P75 / P90 and missing count', () => {
		const hist = Aggregator.histogram(SAMPLE_RECORDS, 'endDate', { rangeStartField: 'startDate' });
		expect(hist.unitSuffix).toBe('d');
		expect(hist.stats.median).toBe(15);
		expect(hist.stats.missingCount).toBe(1);
	});

	it('computes property coverage percentages', () => {
		const cov = Aggregator.coverage(SAMPLE_RECORDS, SAMPLE_SCHEMA);
		const ratingCov = cov.find(c => c.key === 'rating');
		expect(ratingCov?.percent).toBe(67);
	});

	it('computes heatmap active days and streak', () => {
		const hm = Aggregator.heatmap(SAMPLE_RECORDS, 'endDate', 2026);
		expect(hm.activeDays).toBe(2);
		expect(hm.longestStreak).toBe(1);
	});

	it('computes period-over-period delta comparisons cleanly', () => {
		expect(Aggregator.computePeriodDelta(114, 100, '2025')).toEqual({ direction: 'up', text: '+14% vs 2025' });
		expect(Aggregator.computePeriodDelta(45, 50, 'Nov')).toEqual({ direction: 'down', text: '-10% vs Nov' });
		expect(Aggregator.computePeriodDelta(65, 50, '2025', true)).toEqual({ direction: 'up', text: '+15pp vs 2025' });
		expect(Aggregator.computePeriodDelta(0, 0, '2025')).toEqual({ direction: 'flat', text: '0% vs 2025' });
	});
});

describe('ColorEngine, WidgetRegistry & i18n', () => {
	it('derives contrast-safe accent palettes for dark and light modes', () => {
		const dark = deriveAccentPalette('#111111', 'dark');
		const light = deriveAccentPalette('#FAFAFA', 'light');
		expect(hexToHsl(dark.accent)!.l).toBeGreaterThanOrEqual(54);
		expect(hexToHsl(light.accent)!.l).toBeLessThanOrEqual(50);
		expect(hslToHex(11, 66, 47)).toMatch(/^#[0-9a-f]{6}$/);
	});

	it('enforces widget span rules and property-type compatibility', () => {
		for (const [type, rule] of Object.entries(WIDGET_RULES)) {
			expect(rule.allowedSpans, `${type}.defaultSpan must be in allowedSpans`).toContain(rule.defaultSpan);
		}
		expect(clampWidgetSpan('weekday', 5)).toBe(6);
		expect(clampWidgetSpan('heatmap', 3)).toBe(WIDGET_RULES.heatmap.defaultSpan);
		expect(clampWidgetSpan('heatmap', 12)).toBe(12);

		const formulaProps = getCompatibleProperties('formula', SAMPLE_SCHEMA).map(p => p.key);
		expect(formulaProps).toEqual(['pages', 'rating']);

		const distProps = getCompatibleProperties('distribution', SAMPLE_SCHEMA).map(p => p.key);
		expect(distProps).toContain('tags');
		expect(distProps).not.toContain('pages');
	});

	it('sanitizes imported JSON settings and rejects invalid payloads', () => {
		expect(() => sanitizeImportedSettings('not json')).toThrow();
		expect(() => sanitizeImportedSettings('{"themeMode":"dark"}')).toThrow();
		const sanitized = sanitizeImportedSettings(JSON.stringify({
			themeMode: 'light',
			locale: 'tr',
			inspectorSortMode: 'invalid-mode',
			spaces: [
				{ id: '', name: 'Broken' },
				{ id: 'books', name: 'Books', source: { mode: 'folder', value: 'Library/Books' } },
			],
		}));
		expect(sanitized.themeMode).toBe('light');
		expect(sanitized.locale).toBe('tr');
		expect(sanitized.inspectorSortMode).toBe('note');
		expect(sanitized.spaces).toHaveLength(1);
		expect(sanitized.spaces[0].id).toBe('books');
		expect(sanitized.spaces[0].features.calendarEnabled).toBe(true);
	});

	it('generates schema-aware dashboard templates with strictly legal WIDGET_RULES spans', () => {
		const mockSpace = {
			id: 'books',
			name: 'Books',
			source: { mode: 'folder' as const, value: 'Books' },
			roles: { primaryDate: 'endDate' },
			features: {
				calendarEnabled: true,
				diaryEnabled: true,
				diaryStartDate: 'startDate',
				diaryEndDate: 'endDate',
			},
			globalFilters: { logic: 'and' as const, rules: [] },
			formulas: {},
			indexStrip: [],
			widgets: [],
			baseViews: [],
		};
		const templates = generateDashboardTemplates(mockSpace, SAMPLE_RECORDS, SAMPLE_SCHEMA);
		expect(templates.length).toBeGreaterThanOrEqual(3);
		for (const tpl of templates) {
			expect(tpl.widgets.length).toBeGreaterThanOrEqual(2);
			for (const w of tpl.widgets) {
				expect(getWidgetRule(w.type)?.allowedSpans, `${tpl.id}:${w.type}`).toContain(w.span);
			}
		}
		// Ensure Time & Cadence picked up startDate -> endDate duration histogram
		const cadence = templates.find(t => t.id === 'cadence');
		expect(cadence?.widgets.some(w => w.type === 'histogram' && w.rangeStartField === 'startDate')).toBe(true);
	});

	it('resolves i18n keys in EN (default) and TR with interpolation', () => {
		setLocale('en');
		expect(t('missing_footnote', { count: 4, field: 'rating' })).toBe('4 notes missing rating');
		setLocale('tr');
		expect(t('missing_footnote', { count: 4, field: 'rating' })).toBe('4 notta rating eksik');
		setLocale('en');
	});

	it('evaluates Bases multi-value operators (contains_any, contains_all, not_contains_any, not_contains_all)', () => {
		const mkRec = (name: string, fields: Record<string, unknown>): VaultRecord => ({
			filePath: `Games/${name}.md`,
			basename: name,
			title: name,
			fields,
			fileFields: { 'file.name': name, 'file.folder': 'Games' },
		});
		const recs: VaultRecord[] = [
			mkRec('a', { ownership: ['Owned'], genres: ['Action', 'RPG'] }),
			mkRec('b', { ownership: ['Family Share'], genres: ['Action'] }),
			mkRec('c', { ownership: ['Subscription'], genres: ['Puzzle'] }),
			mkRec('d', { ownership: ['Wishlist'], genres: ['RPG'] }),
			mkRec('e', { ownership: 'Owned', genres: [] }),
		];

		const run = (property: string, operator: 'contains_any' | 'contains_all' | 'not_contains_any' | 'not_contains_all', values: string[]) =>
			QueryEngine.filterRecords(recs, {
				viewFilters: {
					logic: 'and',
					rules: [{ id: 'r1', property, operator, value: values[0] ?? '', values }],
				},
			}).map(r => r.title);

		expect(run('ownership', 'contains_any', ['Owned', 'Family Share', 'Subscription'])).toEqual(['a', 'b', 'c', 'e']);
		expect(run('ownership', 'not_contains_any', ['Owned', 'Family Share'])).toEqual(['c', 'd']);
		expect(run('genres', 'contains_all', ['Action', 'RPG'])).toEqual(['a']);
		expect(run('genres', 'not_contains_all', ['Action', 'RPG'])).toEqual(['b', 'c', 'd', 'e']);
		expect(run('ownership', 'contains_any', [])).toEqual(['a', 'b', 'c', 'd', 'e']);
	});
});
