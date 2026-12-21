import { describe, expect, it } from 'vitest';
import type { CurioSettings, FilterGroup, SpaceConfig, VaultRecord } from '../src/types';
import {
	crosstabKey,
	crosstabMatrix,
} from '../src/core/aggregation/BivariateAggregator';
import {
	computeDateStreaks,
	isoWeekDateRange,
} from '../src/core/aggregation/TimeAggregator';
import { applyWidgetAccentVars } from '../src/core/ColorEngine';
import { curioExtensions } from '../src/core/ExtensionRegistry';
import { FormulaEngine } from '../src/core/FormulaEngine';
import { getWidgetRule, isAddonWidgetType } from '../src/widgets/WidgetRegistry';
import { cloneFilterGroup } from '../src/core/QueryEngine';
import { resolveOnThisDay } from '../src/views/home/HomeHelpers';
import { stepStatsPeriod, jumpStatsToToday } from '../src/views/StudioTopBar';
import { en } from '../src/i18n/locales/en';
import { tr } from '../src/i18n/locales/tr';

function makeRec(id: number, fields: Record<string, unknown>): VaultRecord {
	return {
		filePath: `notes/item-${id}.md`,
		basename: `item-${id}`,
		title: `Item ${id}`,
		fields,
		fileFields: {
			'file.name': `item-${id}`,
			'file.folder': 'notes',
			'file.tags': [],
			'file.backlinks': 0,
			'file.outlinks': 0,
		},
	};
}

describe('Cross-Tab Matrix (Category & Date Auto-Year Bucketing on Both Axes)', () => {
	it('computes crosstabMatrix for category × category with list expansion', () => {
		const records = [
			makeRec(1, { status: 'Done', tags: ['Action', 'RPG'] }),
			makeRec(2, { status: 'Done', tags: ['RPG'] }),
			makeRec(3, { status: 'Queued', tags: ['Action'] }),
		];
		const res = crosstabMatrix(records, 'status', 'tags');
		expect(res.rowIsYear).toBe(false);
		expect(res.colIsYear).toBe(false);
		expect(res.rows).toEqual(['Done', 'Queued']);
		expect(res.matrix.get(crosstabKey('Done', 'RPG'))).toBe(2);
		expect(res.matrix.get(crosstabKey('Done', 'Action'))).toBe(1);
		expect(res.matrix.get(crosstabKey('Queued', 'Action'))).toBe(1);
		expect(res.maxCell).toBe(2);
	});

	it('auto-buckets ISO dates by year on BOTH row axis (rowIsDate) and column axis (colIsDate)', () => {
		const records = [
			makeRec(1, { releaseDate: '2024-03-10', ownership: 'Owned' }),
			makeRec(2, { releaseDate: '2025-07-22', ownership: 'Wishlist' }),
			makeRec(3, { releaseDate: '2025-11-01', ownership: 'Wishlist' }),
		];
		const byRowDate = crosstabMatrix(records, 'releaseDate', 'ownership', { rowIsDate: true });
		expect(byRowDate.rowIsYear).toBe(true);
		expect(byRowDate.rows).toEqual(['2025', '2024']);
		expect(byRowDate.matrix.get(crosstabKey('2025', 'Wishlist'))).toBe(2);

		const byColDate = crosstabMatrix(records, 'ownership', 'releaseDate', { colIsDate: true });
		expect(byColDate.colIsYear).toBe(true);
		expect(byColDate.cols).toEqual(['2024', '2025']);
		expect(byColDate.matrix.get(crosstabKey('Wishlist', '2025'))).toBe(2);
	});
});

describe('Dedicated Streak Engine & ISO Week Drilldown Ranges', () => {
	it('computes currentStreak, longestStreak, exact ISO bounds, avgStreak, totalRuns & last30Days', () => {
		const records = [
			makeRec(1, { logged: '2026-05-01' }),
			makeRec(2, { logged: '2026-05-02' }),
			makeRec(3, { logged: '2026-05-03' }),
			makeRec(4, { logged: '2026-05-04' }),
			makeRec(5, { logged: '2026-05-09' }),
			makeRec(6, { logged: '2026-05-10' }),
		];
		const today = new Date(Date.UTC(2026, 4, 11)); // May 11 (May 10 = yesterday grace)
		const s = computeDateStreaks(records, 'logged', today);
		expect(s.longestStreak).toBe(4);
		expect(s.longestStart).toBe('2026-05-01');
		expect(s.longestEnd).toBe('2026-05-04');
		expect(s.currentStreak).toBe(2);
		expect(s.currentStart).toBe('2026-05-09');
		expect(s.currentEnd).toBe('2026-05-10');
		expect(s.activeDays).toBe(6);
		expect(s.totalRuns).toBe(2);
		expect(s.avgStreak).toBe(3);
		expect(s.last30Days).toHaveLength(30);
		expect(s.last30HitRate).toBe(20); // 6 / 30 = 20%
	});

	it('computes exact Monday-Sunday ISO week ranges for weekly Timeline drilldown', () => {
		const w1 = isoWeekDateRange(2026, 1);
		expect(w1).toEqual({ start: '2025-12-29', end: '2026-01-04' });
		const w10 = isoWeekDateRange(2026, 10);
		expect(w10).toEqual({ start: '2026-03-02', end: '2026-03-08' });
	});
});

describe('Navigation Helpers, Deep Clone & EN/TR i18n Parity', () => {
	it('deep-clones nested FilterGroup without shared references', () => {
		const orig: FilterGroup = {
			logic: 'and',
			rules: [{ id: 'r1', property: 'status', operator: 'is', value: 'Done' }],
			groups: [{
				logic: 'or',
				rules: [{ id: 'r2', property: 'rating', operator: 'gte', value: '8' }],
			}],
		};
		const copy = cloneFilterGroup(orig, true);
		copy.rules[0].value = 'Mutated';
		copy.groups![0].rules[0].value = '1';
		expect(orig.rules[0].value).toBe('Done');
		expect(orig.groups![0].rules[0].value).toBe('8');
	});

	it('steps Stats periods across year boundaries and jumps to today', () => {
		const s = { activeTimeScope: 'month', activeYear: 2026, activeMonth: 1 } as CurioSettings;
		expect(stepStatsPeriod(s, -1)).toBe(true);
		expect(s.activeYear).toBe(2025);
		expect(s.activeMonth).toBe(12);
		expect(stepStatsPeriod(s, 1)).toBe(true);
		expect(s.activeYear).toBe(2026);
		expect(s.activeMonth).toBe(1);
		s.activeYear = 2020;
		expect(jumpStatsToToday(s)).toBe(true);
		expect(s.activeYear).toBe(new Date().getUTCFullYear());
	});

	it('maintains 100% EN/TR locale key parity', () => {
		const enKeys = Object.keys(en).sort();
		const trKeys = Object.keys(tr).sort();
		expect(trKeys).toEqual(enKeys);
		expect(enKeys.length).toBeGreaterThanOrEqual(790);
	});

	it('applies and clears per-widget 16M custom accent CSS variables', () => {
		const vars = new Map<string, string>();
		const fakeEl = {
			style: {
				setProperty: (k: string, v: string) => vars.set(k, v),
				removeProperty: (k: string) => { vars.delete(k); return ''; },
			},
		} as unknown as HTMLElement;

		applyWidgetAccentVars(fakeEl, '#10B981', 'dark');
		expect(vars.get('--bc-accent')).toMatch(/^#[0-9a-f]{6}$/i);
		expect(vars.get('--bc-s1')).toBe(vars.get('--bc-accent'));
		expect(vars.get('--bc-s2')).toMatch(/^#[0-9a-f]{6}$/i);
		expect(vars.get('--bc-heat-4')).toMatch(/^#[0-9a-f]{6}$/i);
		expect(vars.get('--bc-s6')).toMatch(/^#[0-9a-f]{6}$/i);

		applyWidgetAccentVars(fakeEl, undefined, 'dark');
		expect(vars.size).toBe(0);
	});

	it('resolves On This Day anniversaries strictly from past years sorted newest-first', () => {
		const space = {
			id: 'sp-1',
			name: 'Games',
			roles: { primaryDate: 'endDate' },
			features: { diaryEndDate: 'endDate' },
			formulas: {},
		} as unknown as SpaceConfig;
		const records = [
			makeRec(1, { endDate: '2026-12-14' }), // current year -> excluded
			makeRec(2, { endDate: '2024-12-14' }), // 2y ago -> included
			makeRec(3, { endDate: '2021-12-14' }), // 5y ago -> included
			makeRec(4, { endDate: '2024-12-15' }), // wrong day -> excluded
		];
		const today = new Date(2026, 11, 14, 12, 0, 0); // Dec 14, 2026 local
		const res = resolveOnThisDay({ space, records, today });
		expect(res.field).toBe('endDate');
		expect(res.hits.map(h => [h.year, h.yearsAgo])).toEqual([[2024, 2], [2021, 5]]);
	});

	it('ExtensionRegistry isolates addon space views, widgets, and inspector sections by matcher & disposes cleanly', () => {
		curioExtensions.clearAll();
		const api = curioExtensions.createPublicAPI();
		const gamesSpace = { id: 'sp-games', name: 'Alpha', source: { mode: 'folder', value: 'db/alpha' } } as unknown as SpaceConfig;
		const booksSpace = { id: 'sp-books', name: 'Beta', source: { mode: 'folder', value: 'db/beta' } } as unknown as SpaceConfig;
		const recMatch = makeRec(1, { extId: 42 });
		const recOther = makeRec(2, {});

		const unsubView = api.registerSpaceView({
			id: 'sample:view',
			addonId: 'sample',
			addonName: 'Sample',
			label: 'Sample View',
			icon: 'tag',
			matchesSpace: (sp) => sp.source.value === 'db/alpha',
			render: () => {},
		});
		const unsubWidget = api.registerWidgetType({
			id: 'addon:sample:kpi',
			addonId: 'sample',
			addonName: 'Sample',
			label: 'Sample KPI',
			description: 'Test widget',
			icon: 'activity',
			allowedSpans: [4, 6, 12],
			defaultSpan: 6,
			heightTier: 'compact',
			matchesSpace: (sp) => sp.source.value === 'db/alpha',
			render: () => {},
		});
		const unsubInsp = api.registerInspectorSection({
			id: 'sample:insp',
			addonId: 'sample',
			addonName: 'Sample',
			matchesRecord: (r) => Boolean(r.fields['extId']),
			render: () => {},
		});

		expect(curioExtensions.getSpaceViewsFor(gamesSpace, [recMatch])).toHaveLength(1);
		expect(curioExtensions.getSpaceViewsFor(booksSpace, [recOther])).toHaveLength(0);
		expect(isAddonWidgetType('addon:sample:kpi')).toBe(true);
		expect(getWidgetRule('addon:sample:kpi')?.allowedSpans).toEqual([4, 6, 12]);
		expect(curioExtensions.getWidgetsFor(gamesSpace, [recMatch])).toHaveLength(1);
		expect(curioExtensions.getWidgetsFor(booksSpace, [recOther])).toHaveLength(0);
		expect(curioExtensions.getInspectorSectionsFor(recMatch, gamesSpace)).toHaveLength(1);
		expect(curioExtensions.getInspectorSectionsFor(recOther, gamesSpace)).toHaveLength(0);

		unsubView();
		unsubWidget();
		unsubInsp();
		expect(curioExtensions.getSpaceViewsFor(gamesSpace, [recMatch])).toHaveLength(0);
		expect(curioExtensions.getWidgetsFor(gamesSpace, [recMatch])).toHaveLength(0);
		expect(curioExtensions.getInspectorSectionsFor(recMatch, gamesSpace)).toHaveLength(0);
	});

	it('ExtensionRegistry enforces Curio-owned addon enable/disable, linkedSpaceIds, and registerIndexMetric', () => {
		curioExtensions.clearAll();
		const cfgMap: Record<string, { enabled: boolean; linkedSpaceIds?: string[] }> = {};
		curioExtensions.configureHost({
			getTheme: () => ({
				mode: 'dark',
				accentHex: '#7C83F7',
				locale: 'en',
				background: { mode: 'default', colorA: '#000', colorB: '#111', style: 'top-glow', intensity: 0.3 },
			}),
			getAddonConfig: (id) => cfgMap[id],
			openAddonView: () => {},
			openAddonSettings: () => {},
			renderCollectionView: () => () => {},
		});

		const api = curioExtensions.createPublicAPI();
		const spA = { id: 'sp-a', name: 'A', source: { mode: 'folder', value: 'a' } } as unknown as SpaceConfig;
		const spB = { id: 'sp-b', name: 'B', source: { mode: 'folder', value: 'b' } } as unknown as SpaceConfig;
		const rec = makeRec(1, {});

		const unsubAddon = api.registerAddon({
			id: 'demo',
			name: 'Demo',
			version: '1.0.0',
			description: 'Demo addon',
			defaultMatchesSpace: (sp) => sp.id === 'sp-a',
		});
		const unsubMetric = api.registerIndexMetric({
			id: 'addon:demo:count',
			addonId: 'demo',
			addonName: 'Demo',
			label: 'Demo Count',
			description: 'Test metric',
			compute: () => ({ display: '42' }),
		});

		// Default matcher activates only on spA
		expect(curioExtensions.getIndexMetricsFor(spA, [rec])).toHaveLength(1);
		expect(curioExtensions.getIndexMetricsFor(spB, [rec])).toHaveLength(0);

		// Explicit linkedSpaceIds overrides default matcher -> now active on spB only
		cfgMap['demo'] = { enabled: true, linkedSpaceIds: ['sp-b'] };
		expect(curioExtensions.getIndexMetricsFor(spA, [rec])).toHaveLength(0);
		expect(curioExtensions.getIndexMetricsFor(spB, [rec])).toHaveLength(1);

		// Disabled in Curio Settings -> hidden everywhere
		cfgMap['demo'] = { enabled: false, linkedSpaceIds: ['sp-b'] };
		expect(curioExtensions.getIndexMetricsFor(spB, [rec])).toHaveLength(0);
		expect(curioExtensions.getIndexMetricById('addon:demo:count')).toBeUndefined();

		unsubMetric();
		unsubAddon();
		curioExtensions.clearAll();
	});

	it('registerRecordFields resolves virtual addon fields via FormulaEngine without mutating YAML fields', () => {
		curioExtensions.clearAll();
		const api = curioExtensions.createPublicAPI();
		const sp = { id: 'sp-1', name: 'Space', source: { mode: 'folder', value: 'db' } } as unknown as SpaceConfig;
		const rec = makeRec(1, { rawProp: 10 });

		const unsub = api.registerRecordFields({
			id: 'demo:fields',
			addonId: 'demo',
			addonName: 'Demo',
			fields: [{ key: 'demo.score', type: 'number' }],
			resolve: (r) => ({ 'demo.score': Number(r.fields.rawProp) * 2 }),
		});

		const providers = curioExtensions.getRecordFieldsFor(sp, [rec]);
		expect(providers).toHaveLength(1);
		rec.addonFields = providers[0].resolve(rec, sp) ?? undefined;
		expect(FormulaEngine.getRecordValue(rec, 'demo.score')).toBe(20);
		expect('demo.score' in rec.fields).toBe(false);
		expect(curioExtensions.isAddonFieldKey('demo.score')).toBe(true);

		unsub();
		curioExtensions.clearAll();
	});
});
