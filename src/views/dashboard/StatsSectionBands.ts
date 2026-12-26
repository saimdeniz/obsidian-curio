import type {
	CurioSettings,
	DashboardTabConfig,
	PropertyDescriptor,
	SpaceConfig,
	StatsSectionTint,
	ThemeMode,
	VaultRecord,
	WidgetConfig,
	WidgetSpan,
} from '../../types';
import type { SpaceIndex } from '../../core/SpaceIndex';
import { Aggregator } from '../../core/Aggregator';
import { extractDate } from '../../core/DateUtils';
import { FormulaEngine } from '../../core/FormulaEngine';
import { extractRecordRating, getSpaceRatingConfig } from '../../core/RatingUtils';
import { HEX_COLOR_RE } from '../../core/utils';
import {
	closePopoverForHost,
	createAnchoredPopover,
	createEditorialColorPicker,
	createEditorialDropdown,
	createIcon,
	type DropdownOption,
} from '../../ui/primitives';
import { formatLocaleNumber, t, tList } from '../../i18n';

const TECHNICAL_KEY_RE = /^(datasource|source|url|uri|link|slug|id|uuid|imdb|igdb|steam|hltb|isbn|goodreads|cover|image|poster|banner|icon|thumb|englishtitle|originaltitle|title|aliases|cssclasses|tags|ownership|playstate|status)$/i;

const TINT_DEFAULT_HEX: Record<StatsSectionTint, string> = {
	charcoal: '#475569',
	indigo: '#5b62f4',
	teal: '#1798a6',
	violet: '#8b5cf6',
	amber: '#d97706',
	rose: '#e11d48',
};

export interface SectionPalettePreset {
	id: string;
	label: string;
	hex: string | null;
	tint?: StatsSectionTint;
}

export const CURATED_SECTION_PALETTE: readonly SectionPalettePreset[] = [
	{ id: 'none',    label: 'Matte',      hex: null,      tint: 'charcoal' },
	{ id: 'indigo',  label: 'Indigo',     hex: '#5b62f4', tint: 'indigo' },
	{ id: 'teal',    label: 'Ocean Teal', hex: '#1798a6', tint: 'teal' },
	{ id: 'violet',  label: 'Violet',     hex: '#8b5cf6', tint: 'violet' },
	{ id: 'cobalt',  label: 'Cobalt',     hex: '#3b82f6' },
	{ id: 'emerald', label: 'Emerald',    hex: '#10b981' },
	{ id: 'amber',   label: 'Amber',      hex: '#d97706', tint: 'amber' },
	{ id: 'rose',    label: 'Dusk Rose',  hex: '#e11d48', tint: 'rose' },
];

/** Keeps `.bc-stats-unified-header.has-flush-body` in sync with its immediately following band without `:has()`. */
export function syncStatsUnifiedHeaderFlush(headerEl: HTMLElement | null): void {
	if (!headerEl) return;
	const next = headerEl.nextElementSibling;
	let flush = false;
	if (next?.classList.contains('bc-stats-body')) {
		const first = next.firstElementChild;
		if (first?.classList.contains('bc-stats-kpi-band')) {
			flush = true;
		} else if (first?.classList.contains('bc-stats-bands')) {
			const firstBand = first.firstElementChild as HTMLElement | null;
			flush = Boolean(
				firstBand?.classList.contains('bc-stats-band')
				&& firstBand.dataset.colored === 'true',
			);
		}
	} else if (next?.classList.contains('bc-ov-bands')) {
		const firstBand = next.firstElementChild as HTMLElement | null;
		flush = Boolean(
			firstBand?.classList.contains('bc-stats-band')
			&& firstBand.dataset.colored === 'true',
		);
	}
	headerEl.classList.toggle('has-flush-body', flush);
}

function syncAdjacentUnifiedHeader(band: HTMLElement): void {
	const bandsContainer = band.parentElement;
	const prevHost = bandsContainer?.classList.contains('bc-stats-bands')
		? bandsContainer.parentElement?.previousElementSibling
		: bandsContainer?.previousElementSibling;
	if (prevHost?.classList.contains('bc-stats-unified-header')) {
		syncStatsUnifiedHeaderFlush(prevHost as HTMLElement);
	}
}

/** Applies either a custom 16M hex top-down wash or a preset/neutral tint to a Stats band. */
export function applyStatsBandColor(
	band: HTMLElement,
	section: WidgetConfig | null,
	fallbackTint: StatsSectionTint,
): void {
	const custom = section?.sectionColor;
	if (custom === 'none') {
		delete band.dataset.customColor;
		band.dataset.colored = 'false';
		band.style.removeProperty('--bc-band-glow');
		band.style.removeProperty('--bc-band-accent');
		band.dataset.tint = 'charcoal';
		syncAdjacentUnifiedHeader(band);
		return;
	}
	if (custom && HEX_COLOR_RE.test(custom)) {
		band.dataset.customColor = 'true';
		band.dataset.colored = 'true';
		band.style.setProperty('--bc-band-glow', custom);
		band.style.setProperty('--bc-band-accent', custom);
		delete band.dataset.tint;
		syncAdjacentUnifiedHeader(band);
		return;
	}
	const resolvedTint = section?.sectionTint ?? fallbackTint;
	delete band.dataset.customColor;
	band.style.removeProperty('--bc-band-glow');
	band.dataset.tint = resolvedTint;
	if (resolvedTint === 'charcoal') {
		band.dataset.colored = 'false';
		band.style.removeProperty('--bc-band-accent');
	} else {
		band.dataset.colored = 'true';
		band.style.setProperty('--bc-band-accent', TINT_DEFAULT_HEX[resolvedTint] ?? '#5b62f4');
	}
	syncAdjacentUnifiedHeader(band);
}

/** Picks one stable Space-level categorical property when no explicit Hero insight property is set. */
export function resolveAutoInsightProperty(
	space: SpaceConfig,
	schema: PropertyDescriptor[],
): PropertyDescriptor | undefined {
	const candidates = schema.filter(p =>
		p.kind === 'note'
		&& (p.type === 'list' || p.type === 'text')
		&& p.key !== space.roles.coverImage
		&& !TECHNICAL_KEY_RE.test(p.key.replace(/[^a-zA-Z0-9]/g, '')),
	);
	return candidates.find(p => p.type === 'list')
		?? candidates.find(p => p.type === 'text')
		?? schema.find(p => p.kind === 'note' && p.type === 'list' && p.key !== space.roles.coverImage);
}

/** Shared dropdown options for selecting the Stats Hero summary pill property (100% zero-hardcoded). */
export function buildStatsInsightPropertyOptions(
	space: SpaceConfig,
	schema: PropertyDescriptor[],
): DropdownOption[] {
	const autoProp = resolveAutoInsightProperty(space, schema);
	const opts: DropdownOption[] = [
		{ value: '', label: autoProp ? t('ov_date_auto', { field: autoProp.key }) : t('ov_date_auto_none') },
		{ value: '__none__', label: t('none') },
	];
	const eligible = schema.filter(p =>
		(p.kind === 'note' || p.kind === 'formula')
		&& p.key !== space.roles.coverImage,
	);
	for (const p of eligible) {
		opts.push({ value: p.key, label: p.key, meta: p.type });
	}
	return opts;
}

const AUTO_BAND_CYCLE: readonly StatsSectionTint[] = [
	'charcoal',
	'indigo',
	'charcoal',
	'teal',
	'charcoal',
	'violet',
];

export interface StatsSectionGroup {
	section: WidgetConfig | null;
	widgets: WidgetConfig[];
	autoTint?: StatsSectionTint;
}

/** Splits a tab's flat widget list into sequential Full-Bleed Colored Section groups. */
export function groupWidgetsBySections(widgets: WidgetConfig[]): StatsSectionGroup[] {
	const groups: StatsSectionGroup[] = [];
	let current: StatsSectionGroup | null = null;
	for (const w of widgets) {
		if (w.isSection) {
			current = { section: w, widgets: [] };
			groups.push(current);
		} else {
			if (!current) {
				current = { section: null, widgets: [] };
				groups.push(current);
			}
			current.widgets.push(w);
		}
	}
	return groups;
}

/**
 * Automatically slices an unsectioned Stats tab's widget list into balanced 1–2 row
 * Full-Bleed Atmospheric Halo Bands so existing dashboards get seamless tonal depth.
 */
export function autoBandWidgets(widgets: WidgetConfig[]): StatsSectionGroup[] {
	const rows: WidgetConfig[][] = [];
	let curRow: WidgetConfig[] = [];
	let curSpan = 0;

	for (const w of widgets) {
		if (w.isSection) continue;
		const sp = w.span ?? 6;
		if (curRow.length > 0 && curSpan + sp > 12) {
			rows.push(curRow);
			curRow = [w];
			curSpan = sp;
		} else {
			curRow.push(w);
			curSpan += sp;
		}
	}
	if (curRow.length > 0) rows.push(curRow);

	const groups: StatsSectionGroup[] = [];
	let rowIdx = 0;
	let bandIdx = 0;
	while (rowIdx < rows.length) {
		const rowA = rows[rowIdx];
		const batch: WidgetConfig[] = [...rowA];
		rowIdx++;
		if (rowIdx < rows.length && rowA.length === 1 && rows[rowIdx].length === 1 && batch.length < 2) {
			batch.push(...rows[rowIdx]);
			rowIdx++;
		}
		groups.push({
			section: null,
			widgets: batch,
			autoTint: AUTO_BAND_CYCLE[bandIdx % AUTO_BAND_CYCLE.length],
		});
		bandIdx++;
	}
	return groups;
}

/**
 * Balances orphan single-widget rows (e.g. a lone span-6 or span-8 widget followed by a
 * span-12 widget) to span-12 in view mode so Stats bands never leave giant empty voids on the right.
 */
export function computeBalancedDisplaySpans(widgets: WidgetConfig[], editMode: boolean): Map<string, WidgetSpan> {
	const out = new Map<string, WidgetSpan>();
	if (editMode) return out;

	const rows: WidgetConfig[][] = [];
	let curRow: WidgetConfig[] = [];
	let curSpan = 0;
	for (const w of widgets) {
		const sp = w.span ?? 6;
		if (curRow.length > 0 && curSpan + sp > 12) {
			rows.push(curRow);
			curRow = [w];
			curSpan = sp;
		} else {
			curRow.push(w);
			curSpan += sp;
		}
	}
	if (curRow.length > 0) rows.push(curRow);

	for (const row of rows) {
		if (row.length === 1 && (row[0].span ?? 6) < 12) {
			out.set(row[0].id, 12);
		}
	}
	return out;
}

/**
 * Renders the centered WeTrakr-style Period Selector (`< 2026 ⌄ >` / `< Aug 2026 ⌄ >` / `All Time ⌄`):
 * - Clicking `<` / `>` steps year or month immediately
 * - Clicking the centered title opens a compact popover showing All Time, Months of active year (3x4 grid),
 *   and available Years with live record counts — all visible immediately with zero chevron jump.
 */
export function renderStatsPeriodSelector(params: {
	parent: HTMLElement;
	settings: CurioSettings;
	spaceIndex: SpaceIndex;
	spaces: SpaceConfig[];
	onTimeChanged?: () => void;
	onSave: (fullRefresh?: boolean) => Promise<void>;
}): void {
	const { parent, settings, spaceIndex, spaces, onTimeChanged, onSave } = params;

	const commitChange = () => {
		if (onTimeChanged) onTimeChanged();
		else void onSave(true);
	};

	const periodRow = parent.createDiv('bc-stats-hero-period');
	const monthsShort = tList('months_short');
	const monthsFull = tList('months_full');
	const scope = settings.activeTimeScope;
	const isLib = scope === 'library';
	const now = new Date();
	const nowYear = now.getUTCFullYear();
	const activeYear = settings.activeYear || nowYear;
	const activeMonth = Math.max(1, Math.min(12, settings.activeMonth || (now.getUTCMonth() + 1)));

	const prevBtn = periodRow.createEl('button', {
		type: 'button',
		cls: 'bc-stats-hero-step',
		attr: { 'aria-label': t('cmd_period_prev') },
	});
	prevBtn.disabled = isLib;
	createIcon(prevBtn, 'chevron-left', 15);
	prevBtn.onclick = () => {
		if (settings.activeTimeScope === 'library') return;
		if (settings.activeTimeScope === 'year') {
			settings.activeYear = activeYear - 1;
		} else {
			if (activeMonth <= 1) { settings.activeMonth = 12; settings.activeYear = activeYear - 1; }
			else settings.activeMonth = activeMonth - 1;
		}
		commitChange();
	};

	const periodLabel = isLib
		? t('scope_library')
		: scope === 'year'
			? String(activeYear)
			: `${monthsFull[activeMonth - 1] ?? monthsShort[activeMonth - 1]} ${activeYear}`;

	const triggerBtn = periodRow.createEl('button', {
		type: 'button',
		cls: 'bc-stats-hero-trigger',
		attr: { 'aria-label': t('period_jump_title') },
	});
	triggerBtn.createSpan({ text: periodLabel, cls: 'bc-stats-hero-year bc-display' });
	const chevWrap = triggerBtn.createSpan('bc-stats-hero-chev');
	createIcon(chevWrap, 'chevron-down', 15);

	const nextBtn = periodRow.createEl('button', {
		type: 'button',
		cls: 'bc-stats-hero-step',
		attr: { 'aria-label': t('cmd_period_next') },
	});
	nextBtn.disabled = isLib;
	createIcon(nextBtn, 'chevron-right', 15);
	nextBtn.onclick = () => {
		if (settings.activeTimeScope === 'library') return;
		if (settings.activeTimeScope === 'year') {
			settings.activeYear = activeYear + 1;
		} else {
			if (activeMonth >= 12) { settings.activeMonth = 1; settings.activeYear = activeYear + 1; }
			else settings.activeMonth = activeMonth + 1;
		}
		commitChange();
	};

	const collectPeriodStats = () => {
		let allTimeTotal = 0;
		const yearCounts = new Map<number, number>();
		const monthCountsByYear = new Map<number, number[]>();

		for (const sp of spaces) {
			const recs = spaceIndex.getBaseRecords(sp);
			allTimeTotal += recs.length;
			const dateField = sp.roles.primaryDate || sp.roles.rangeStartDate;
			if (!dateField) continue;
			for (const rec of recs) {
				const dt = extractDate(FormulaEngine.getRecordValue(rec, dateField, sp.formulas));
				if (!dt) continue;
				const yr = dt.getUTCFullYear();
				if (yr < 1900 || yr > 2150) continue;
				yearCounts.set(yr, (yearCounts.get(yr) ?? 0) + 1);
				let arr = monthCountsByYear.get(yr);
				if (!arr) {
					arr = new Array<number>(12).fill(0);
					monthCountsByYear.set(yr, arr);
				}
				arr[dt.getUTCMonth()]++;
			}
		}

		if (!yearCounts.has(nowYear)) yearCounts.set(nowYear, 0);
		if (!yearCounts.has(activeYear)) yearCounts.set(activeYear, 0);

		const sortedYears = [...yearCounts.keys()].sort((a, b) => b - a);
		return { allTimeTotal, yearCounts, monthCountsByYear, sortedYears };
	};

	triggerBtn.onclick = (e) => {
		e.stopPropagation();
		if (closePopoverForHost(triggerBtn, 'stats-period-picker')) {
			triggerBtn.dataset.open = 'false';
			return;
		}

		triggerBtn.dataset.open = 'true';
		const { allTimeTotal, yearCounts, monthCountsByYear, sortedYears } = collectPeriodStats();

		const { el: pop, close } = createAnchoredPopover({
			host: triggerBtn,
			key: 'stats-period-picker',
			align: 'center',
			width: '236px',
			maxHeight: 490,
			onClose: () => {
				if (triggerBtn.isConnected) triggerBtn.dataset.open = 'false';
			},
		});
		pop.addClass('bc-period-picker-pop');

		// 1. All Time row
		const allBtn = pop.createEl('button', { type: 'button', cls: 'bc-pp-item' });
		allBtn.dataset.active = String(scope === 'library');
		allBtn.createSpan({ text: t('scope_library') });
		allBtn.createSpan({ text: formatLocaleNumber(allTimeTotal), cls: 'bc-pp-cnt bc-mono' });
		allBtn.onclick = () => {
			settings.activeTimeScope = 'library';
			close();
			commitChange();
		};

		pop.createDiv('bc-pp-div');

		// 2. Months of active year (3x4 grid)
		pop.createDiv({ text: `${t('scope_month').toUpperCase()} · ${activeYear}`, cls: 'bc-pp-sec bc-mono' });
		const mGrid = pop.createDiv('bc-pp-months');
		const activeYearMonths = monthCountsByYear.get(activeYear) ?? new Array<number>(12).fill(0);
		for (let m = 1; m <= 12; m++) {
			const mCnt = activeYearMonths[m - 1] ?? 0;
			const mBtn = mGrid.createEl('button', {
				type: 'button',
				text: monthsShort[m - 1] ?? String(m),
				cls: 'bc-pp-month',
				attr: { title: `${monthsFull[m - 1] ?? monthsShort[m - 1]} ${activeYear} · ${formatLocaleNumber(mCnt)}` },
			});
			mBtn.dataset.active = String(scope === 'month' && activeMonth === m);
			if (mCnt === 0) mBtn.addClass('is-empty');
			mBtn.onclick = () => {
				settings.activeTimeScope = 'month';
				settings.activeYear = activeYear;
				settings.activeMonth = m;
				close();
				commitChange();
			};
		}

		pop.createDiv('bc-pp-div');

		// 3. Years list (visible immediately without scrolling for recent years)
		pop.createDiv({ text: t('scope_year').toUpperCase(), cls: 'bc-pp-sec bc-mono' });
		const yList = pop.createDiv('bc-pp-years bc-scroll');
		for (const yr of sortedYears) {
			const cnt = yearCounts.get(yr) ?? 0;
			const yBtn = yList.createEl('button', { type: 'button', cls: 'bc-pp-item' });
			yBtn.dataset.active = String(scope === 'year' && activeYear === yr);
			yBtn.createSpan({ text: String(yr) });
			yBtn.createSpan({ text: formatLocaleNumber(cnt), cls: 'bc-pp-cnt bc-mono' });
			yBtn.onclick = () => {
				settings.activeTimeScope = 'year';
				settings.activeYear = yr;
				close();
				commitChange();
			};
		}
	};
}

/**
 * Creates the shared full-bleed Unified Stats Header Panel (`.bc-stats-unified-header`)
 * that wraps BOTH the tab strip (`Overview | Main | Sales | ...`) and the period/metrics hero
 * inside one continuous tonal gradient surface with zero two-tone seam.
 */
export function createStatsUnifiedHeader(
	parent: HTMLElement,
	isOverview = false,
): { headerEl: HTMLElement; tabsHost: HTMLElement; heroHost: HTMLElement } {
	const headerEl = parent.createEl('section', {
		cls: isOverview
			? 'bc-stats-unified-header bc-stats-unified-header-ov bc-fullbleed-band'
			: 'bc-stats-unified-header bc-fullbleed-band',
	});
	const tabsHost = headerEl.createDiv('bc-stats-unified-tabs');
	const heroHost = headerEl.createDiv('bc-stats-unified-hero');
	return { headerEl, tabsHost, heroHost };
}

/**
 * Renders the Cross-Space Overview period selector & summary figures inside the shared
 * Unified Stats Header surface (`All Time ⌄` / `< December 2029 ⌄ >` + cross-space metrics).
 */
export function renderStatsOverviewHeroBand(params: {
	parent: HTMLElement;
	settings: CurioSettings;
	spaceIndex: SpaceIndex;
	onTimeChanged?: () => void;
	onSave: (fullRefresh?: boolean) => Promise<void>;
}): void {
	const { parent, settings, spaceIndex, onTimeChanged, onSave } = params;
	const band = parent.createDiv('bc-stats-hero-band bc-stats-hero-band-ov');

	renderStatsPeriodSelector({
		parent: band,
		settings,
		spaceIndex,
		spaces: settings.spaces,
		onTimeChanged,
		onSave,
	});

	let totalRecords = 0;
	let activeSpacesCount = 0;
	let topSpace: { name: string; count: number } | null = null;

	for (const sp of settings.spaces) {
		const count = spaceIndex.getScopedRecords(
			sp,
			settings.activeTimeScope,
			settings.activeYear,
			settings.activeMonth,
		).length;
		totalRecords += count;
		if (count > 0) activeSpacesCount++;
		if (!topSpace || count > topSpace.count) {
			topSpace = { name: sp.name, count };
		}
	}

	const figs = band.createDiv('bc-stats-hero-figs');

	const totalFig = figs.createDiv('bc-stats-hero-fig');
	totalFig.createSpan({ text: formatLocaleNumber(totalRecords), cls: 'bc-stats-hero-num bc-display' });
	totalFig.createSpan({ text: t('home_total_records'), cls: 'bc-stats-hero-lbl bc-mono' });

	const spacesFig = figs.createDiv('bc-stats-hero-fig');
	const spacesVal = settings.activeTimeScope === 'library'
		? formatLocaleNumber(settings.spaces.length)
		: `${formatLocaleNumber(activeSpacesCount)} / ${formatLocaleNumber(settings.spaces.length)}`;
	spacesFig.createSpan({ text: spacesVal, cls: 'bc-stats-hero-num bc-display' });
	spacesFig.createSpan({ text: t('set_spaces_heading'), cls: 'bc-stats-hero-lbl bc-mono' });

	if (topSpace && topSpace.count > 0) {
		const topFig = figs.createDiv('bc-stats-hero-fig');
		topFig.createSpan({ text: formatLocaleNumber(topSpace.count), cls: 'bc-stats-hero-num bc-display' });
		topFig.createSpan({ text: topSpace.name, cls: 'bc-stats-hero-lbl bc-mono' });
	}
}

/**
 * Renders the WeTrakr-inspired Centered Editorial Stats Hero Band (Zero-Hardcoded & Instant):
 * - Interactive `< 2026 ⌄ >` / `< August 2026 ⌄ >` / `All Time ⌄` picker using fast `onTimeChanged`
 * - Smart schema-driven insight pill (skips technical metadata keys like `dataSource` / `url` / `id`)
 * - 3 crisp headline figures from `activeTab.indexStrip`
 */
export function renderStatsHeroBand(params: {
	parent: HTMLElement;
	settings: CurioSettings;
	spaceIndex: SpaceIndex;
	space: SpaceConfig;
	tab: DashboardTabConfig;
	records: VaultRecord[];
	schema: PropertyDescriptor[];
	editMode?: boolean;
	onTimeChanged?: () => void;
	onInsightChanged?: () => void;
	onSave: (fullRefresh?: boolean) => Promise<void>;
}): void {
	const { parent, settings, spaceIndex, space, tab, records, schema, editMode, onTimeChanged, onInsightChanged, onSave } = params;
	const band = parent.createDiv('bc-stats-hero-band');

	const commitStep = () => {
		if (onTimeChanged) onTimeChanged();
		else void onSave(true);
	};

	renderStatsPeriodSelector({
		parent: band,
		settings,
		spaceIndex,
		spaces: [space],
		onTimeChanged,
		onSave,
	});

	// Stable Zero-Hardcoded Insight Pill (respects tab.insightProperty override, '__none__' to hide, or stable auto-pick)
	const insightParts: { label: string; value: string }[] = [];
	const explicitKey = tab.insightProperty;
	const activeInsightKey = explicitKey === '__none__'
		? null
		: (explicitKey || resolveAutoInsightProperty(space, schema)?.key || null);

	if (activeInsightKey && records.length > 0) {
		const dist = Aggregator.distribution(records, activeInsightKey, { topN: 2, formulas: space.formulas });
		const topNames = dist.entries.slice(0, 2).map(e => e.label).filter(Boolean);
		if (topNames.length > 0) {
			insightParts.push({ label: activeInsightKey, value: topNames.join(' · ') });
		}
	}
	const { field: ratingKey, scale: ratingScale } = getSpaceRatingConfig(space);
	if (ratingKey && records.length > 0) {
		let sum = 0;
		let cnt = 0;
		for (const r of records) {
			const rr = extractRecordRating(r, space);
			if (rr) { sum += rr.raw; cnt++; }
		}
		if (cnt > 0) {
			insightParts.push({ label: ratingKey, value: `${(sum / cnt).toFixed(2)} / ${ratingScale}` });
		}
	}
	if (insightParts.length > 0) {
		const pill = band.createDiv('bc-stats-insight-pill');
		insightParts.forEach((part, idx) => {
			if (idx > 0) pill.createSpan({ text: '·', cls: 'bc-stats-insight-sep' });
			pill.createSpan({ text: part.label, cls: 'bc-stats-insight-k bc-mono' });
			pill.createSpan({ text: part.value, cls: 'bc-stats-insight-v' });
		});
	}

	if (editMode) {
		const editRow = band.createDiv('bc-stats-hero-edit');
		editRow.createSpan({ text: t('stats_hero_insight_lbl'), cls: 'bc-stats-hero-edit-lbl bc-mono' });
		createEditorialDropdown({
			parent: editRow,
			value: tab.insightProperty ?? '',
			options: buildStatsInsightPropertyOptions(space, schema),
			searchable: true,
			mono: true,
			onChange: (val) => {
				tab.insightProperty = val || undefined;
				void onSave(false);
				if (onInsightChanged) onInsightChanged();
				else commitStep();
			},
		});
	}

	const figs = band.createDiv('bc-stats-hero-figs');
	const headlineItems = tab.indexStrip.filter(ix => !ix.addonMetricId).slice(0, 3);
	if (headlineItems.length > 0) {
		for (const ix of headlineItems) {
			const res = Aggregator.computeSpaceMetric(space, records, ix);
			const item = figs.createDiv('bc-stats-hero-fig');
			item.createSpan({ text: res.display, cls: 'bc-stats-hero-num bc-display' });
			item.createSpan({ text: ix.label, cls: 'bc-stats-hero-lbl bc-mono' });
		}
	} else {
		const item = figs.createDiv('bc-stats-hero-fig');
		item.createSpan({ text: formatLocaleNumber(records.length), cls: 'bc-stats-hero-num bc-display' });
		item.createSpan({ text: space.name, cls: 'bc-stats-hero-lbl bc-mono' });
	}
}

/**
 * Renders the header & Edit-Mode Band Tint / Rename / Move / Delete controls for a
 * Full-Bleed Colored Stats Section Band (WeTrakr-inspired, 100% zero-hardcoded!).
 */
export function renderStatsSectionHeader(params: {
	band: HTMLElement;
	section: WidgetConfig;
	tab: DashboardTabConfig;
	editMode: boolean;
	themeMode: ThemeMode;
	onSave: (fullRefresh?: boolean) => Promise<void>;
}): void {
	const { band, section, tab, editMode, themeMode, onSave } = params;
	const head = band.createDiv('bc-stats-band-head');
	const leftWrap = head.createDiv('bc-stats-band-l-wrap');
	leftWrap.createDiv('bc-stats-band-accent-bar');
	const left = leftWrap.createDiv('bc-stats-band-l');

	if (editMode) {
		const titleIn = left.createEl('input', {
			type: 'text',
			cls: 'bc-input bc-stats-sec-title-in',
			value: section.title || t('sec_default_title'),
			placeholder: t('sec_default_title'),
		});
		titleIn.addEventListener('change', () => {
			section.title = titleIn.value.trim() || t('sec_default_title');
			void onSave(false);
		});

		const subIn = left.createEl('input', {
			type: 'text',
			cls: 'bc-input bc-stats-sec-sub-in',
			value: section.sectionSubtitle ?? '',
			placeholder: t('sec_sub_ph'),
		});
		subIn.addEventListener('change', () => {
			section.sectionSubtitle = subIn.value.trim() || undefined;
			void onSave(false);
		});
	} else {
		left.createEl('h2', { text: section.title || t('sec_default_title'), cls: 'bc-stats-band-title' });
		if (section.sectionSubtitle) {
			left.createDiv({ text: section.sectionSubtitle, cls: 'bc-stats-band-sub' });
		}
	}

	if (!editMode) return;

	const right = head.createDiv('bc-stats-band-r');

	// Shared Editorial 2D Color Palette Picker trigger (replaces fixed preset dots)
	const resolveCurrentHex = (): string => {
		if (section.sectionColor && HEX_COLOR_RE.test(section.sectionColor)) return section.sectionColor;
		const fallbackTint: StatsSectionTint = section.sectionTint ?? 'indigo';
		return TINT_DEFAULT_HEX[fallbackTint] ?? '#6366f1';
	};
	const isNeutral = () => section.sectionColor === 'none' || (!section.sectionColor && section.sectionTint === 'charcoal');

	const colorBtn = right.createEl('button', {
		type: 'button',
		cls: 'bc-btn bc-sec-color-btn bc-mono',
		attr: { title: t('set_accent'), 'aria-label': t('set_accent') },
	});
	const swatch = colorBtn.createSpan('bc-sec-color-swatch');
	const colorLbl = colorBtn.createSpan('bc-sec-color-hex');

	const syncColorBtn = () => {
		if (isNeutral()) {
			swatch.dataset.empty = 'true';
			swatch.style.removeProperty('--bc-sec-swatch');
			colorLbl.setText(t('none'));
		} else {
			const hex = resolveCurrentHex();
			delete swatch.dataset.empty;
			swatch.style.setProperty('--bc-sec-swatch', hex);
			colorLbl.setText(hex.toUpperCase());
		}
	};
	syncColorBtn();

	colorBtn.onclick = (ev) => {
		ev.stopPropagation();
		const popKey = `sec-color-${section.id}`;
		if (closePopoverForHost(colorBtn, popKey)) return;
		const { el: pop, close } = createAnchoredPopover({
			host: colorBtn,
			key: popKey,
			align: 'right',
			width: '296px',
		});
		pop.addClass('bc-sec-color-pop');

		// 1. Curated 8-swatch WeTrakr-harmonized Section Palette
		pop.createDiv({ text: t('sec_palette_label'), cls: 'bc-sec-pal-lbl bc-mono' });
		const palGrid = pop.createDiv('bc-sec-pal-grid');
		const pickerHost = pop.createDiv('bc-sec-picker-host');

		const mountPicker = (hex: string) => {
			pickerHost.empty();
			createEditorialColorPicker({
				parent: pickerHost,
				hex,
				themeMode,
				onLiveChange: (nextHex) => {
					section.sectionColor = nextHex;
					applyStatsBandColor(band, section, 'indigo');
					syncColorBtn();
					syncPaletteSelection();
				},
				onCommit: (nextHex) => {
					section.sectionColor = nextHex;
					applyStatsBandColor(band, section, 'indigo');
					syncColorBtn();
					syncPaletteSelection();
					void onSave(false);
				},
			});
		};

		const palButtons: { btn: HTMLButtonElement; preset: SectionPalettePreset }[] = [];
		const syncPaletteSelection = () => {
			const neutralNow = isNeutral();
			const curHex = neutralNow ? null : resolveCurrentHex().toLowerCase();
			for (const { btn, preset } of palButtons) {
				const selected = preset.hex === null
					? neutralNow
					: curHex === preset.hex.toLowerCase();
				btn.dataset.active = String(selected);
			}
		};

		for (const preset of CURATED_SECTION_PALETTE) {
			const pBtn = palGrid.createEl('button', { type: 'button', cls: 'bc-sec-pal-btn bc-mono' });
			const chip = pBtn.createSpan('bc-sec-pal-chip');
			if (preset.hex) {
				chip.style.setProperty('--bc-pal-c', preset.hex);
			} else {
				chip.dataset.empty = 'true';
			}
			pBtn.createSpan({ text: preset.hex ? preset.label : t('sec_palette_matte') });
			pBtn.onclick = () => {
				if (preset.hex === null) {
					section.sectionColor = 'none';
					section.sectionTint = 'charcoal';
					applyStatsBandColor(band, section, 'charcoal');
				} else {
					section.sectionColor = preset.hex;
					if (preset.tint) section.sectionTint = preset.tint;
					applyStatsBandColor(band, section, preset.tint ?? 'indigo');
					mountPicker(preset.hex);
				}
				syncColorBtn();
				syncPaletteSelection();
				void onSave(false);
			};
			palButtons.push({ btn: pBtn, preset });
		}
		syncPaletteSelection();
		mountPicker(resolveCurrentHex());

		const foot = pop.createDiv('bc-sec-color-foot');
		const clearBtn = foot.createEl('button', {
			type: 'button',
			text: t('sec_color_clear'),
			cls: 'bc-btn bc-btn-ghost bc-mono',
		});
		clearBtn.onclick = () => {
			section.sectionColor = 'none';
			section.sectionTint = 'charcoal';
			applyStatsBandColor(band, section, 'charcoal');
			syncColorBtn();
			syncPaletteSelection();
			close();
			void onSave(false);
		};
	};

	const idx = tab.widgets.findIndex(w => w.id === section.id);
	const moveSection = async (delta: -1 | 1) => {
		if (idx < 0) return;
		const nextIdx = idx + delta;
		if (nextIdx < 0 || nextIdx >= tab.widgets.length) return;
		const [item] = tab.widgets.splice(idx, 1);
		tab.widgets.splice(nextIdx, 0, item);
		await onSave(true);
	};

	const upBtn = right.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-ghost bc-btn-icon', attr: { 'aria-label': 'Move up' } });
	createIcon(upBtn, 'arrow-up', 12);
	upBtn.disabled = idx <= 0;
	upBtn.onclick = () => void moveSection(-1);

	const dnBtn = right.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-ghost bc-btn-icon', attr: { 'aria-label': 'Move down' } });
	createIcon(dnBtn, 'arrow-down', 12);
	dnBtn.disabled = idx < 0 || idx >= tab.widgets.length - 1;
	dnBtn.onclick = () => void moveSection(1);

	const delBtn = right.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-ghost bc-btn-icon bc-btn-danger-ghost', attr: { 'aria-label': t('remove_widget') } });
	createIcon(delBtn, 'trash-2', 12);
	delBtn.onclick = () => {
		tab.widgets = tab.widgets.filter(w => w.id !== section.id);
		void onSave(true);
	};
}

/**
 * Anchored Section creation popover with title, optional subtitle, and Curated Color Palette
 * (plus custom hex) so users pick the band's visual identity right when adding a section.
 */
export function openCreateSectionPopover(params: {
	host: HTMLElement;
	suggestedTint: StatsSectionTint;
	onCreate: (opts: { title: string; subtitle?: string; tint: StatsSectionTint; color?: string }) => Promise<void>;
}): void {
	const { host, suggestedTint, onCreate } = params;
	if (closePopoverForHost(host, 'create-stats-section')) return;
	const { el: pop, close } = createAnchoredPopover({
		host,
		key: 'create-stats-section',
		align: 'right',
		width: '308px',
	});
	pop.addClass('bc-sec-create-pop');

	pop.createDiv({ text: t('sec_create_title'), cls: 'bc-sec-create-head' });

	const titleIn = pop.createEl('input', {
		type: 'text',
		cls: 'bc-input bc-w-full',
		placeholder: t('sec_default_title'),
		value: '',
	});
	const subIn = pop.createEl('input', {
		type: 'text',
		cls: 'bc-input bc-w-full',
		placeholder: t('sec_sub_ph'),
		value: '',
	});

	pop.createDiv({ text: t('sec_palette_label'), cls: 'bc-sec-pal-lbl bc-mono' });
	const palGrid = pop.createDiv('bc-sec-pal-grid');

	let selectedTint: StatsSectionTint = suggestedTint;
	let selectedColor: string | undefined = suggestedTint === 'charcoal' ? 'none' : TINT_DEFAULT_HEX[suggestedTint];

	const palButtons: { btn: HTMLButtonElement; preset: SectionPalettePreset }[] = [];
	const syncSelection = () => {
		for (const { btn, preset } of palButtons) {
			const active = preset.hex === null
				? selectedColor === 'none'
				: selectedColor?.toLowerCase() === preset.hex.toLowerCase();
			btn.dataset.active = String(active);
		}
	};

	const customRow = pop.createDiv('bc-sec-custom-row');
	const colorInput = customRow.createEl('input', {
		type: 'color',
		cls: 'bc-sec-native-color',
		value: (selectedColor && HEX_COLOR_RE.test(selectedColor)) ? selectedColor : '#5b62f4',
	});
	const hexInput = customRow.createEl('input', {
		type: 'text',
		cls: 'bc-input bc-mono bc-sec-hex-in',
		value: ((selectedColor && HEX_COLOR_RE.test(selectedColor)) ? selectedColor : '#5b62f4').toUpperCase(),
		placeholder: '#5B62F4',
	});

	for (const preset of CURATED_SECTION_PALETTE) {
		const pBtn = palGrid.createEl('button', { type: 'button', cls: 'bc-sec-pal-btn bc-mono' });
		const chip = pBtn.createSpan('bc-sec-pal-chip');
		if (preset.hex) {
			chip.style.setProperty('--bc-pal-c', preset.hex);
		} else {
			chip.dataset.empty = 'true';
		}
		pBtn.createSpan({ text: preset.hex ? preset.label : t('sec_palette_matte') });
		pBtn.onclick = () => {
			if (preset.hex === null) {
				selectedTint = 'charcoal';
				selectedColor = 'none';
			} else {
				selectedTint = preset.tint ?? 'indigo';
				selectedColor = preset.hex;
				colorInput.value = preset.hex;
				hexInput.value = preset.hex.toUpperCase();
			}
			syncSelection();
		};
		palButtons.push({ btn: pBtn, preset });
	}
	syncSelection();

	colorInput.addEventListener('input', () => {
		selectedColor = colorInput.value;
		hexInput.value = colorInput.value.toUpperCase();
		syncSelection();
	});
	hexInput.addEventListener('change', () => {
		const val = hexInput.value.trim();
		if (HEX_COLOR_RE.test(val)) {
			selectedColor = val;
			colorInput.value = val;
			hexInput.value = val.toUpperCase();
			syncSelection();
		}
	});

	const submit = async () => {
		const title = titleIn.value.trim() || t('sec_default_title');
		const subtitle = subIn.value.trim() || undefined;
		close();
		await onCreate({ title, subtitle, tint: selectedTint, color: selectedColor });
	};

	const foot = pop.createDiv('bc-sec-color-foot');
	const cancelBtn = foot.createEl('button', { type: 'button', text: t('cancel'), cls: 'bc-btn bc-btn-ghost bc-mono' });
	cancelBtn.onclick = close;
	const okBtn = foot.createEl('button', { type: 'button', text: t('sec_create_submit'), cls: 'bc-btn bc-btn-accent bc-mono' });
	okBtn.onclick = () => void submit();

	titleIn.addEventListener('keydown', (e) => {
		if (e.key === 'Enter') { e.preventDefault(); void submit(); }
	});
	subIn.addEventListener('keydown', (e) => {
		if (e.key === 'Enter') { e.preventDefault(); void submit(); }
	});

	window.requestAnimationFrame(() => { if (titleIn.isConnected) titleIn.focus(); });
}
