import {
	DEFAULT_OVERVIEW_BUILTINS,
	type CurioSettings,
	type OverviewBuiltinCardConfig,
	type OverviewBuiltinId,
	type SpaceConfig,
	type TimeScope,
	type WidgetSpan,
} from '../../types';
import type { SpaceIndex } from '../../core/SpaceIndex';
import { extractDate, formatDateUTC } from '../../core/DateUtils';
import { FormulaEngine } from '../../core/FormulaEngine';
import {
	attachListDragReorder,
	closePopoverForHost,
	createAnchoredPopover,
	createEditorialDropdown,
	createIcon,
	setButtonContent,
} from '../../ui/primitives';
import { t, tList } from '../../i18n';
import { renderArchiveMixPanel } from './overview/ArchiveMixPanel';
import { renderCrossActivityPanel } from './overview/CrossActivityPanel';
import { renderUnifiedHeatmapPanel } from './overview/UnifiedHeatmapPanel';

export const STATS_OVERVIEW_TAB_ID = '__overview__';

const SPACE_HUES = ['--bc-hue-1', '--bc-hue-2', '--bc-hue-3', '--bc-hue-4', '--bc-hue-5', '--bc-hue-6'] as const;
const EXCLUDE_DATE_KEY = '__none__';

export interface CrossSpaceOverviewParams {
	container: HTMLElement;
	settings: CurioSettings;
	spaceIndex: SpaceIndex;
	editMode: boolean;
	timeScope: TimeScope;
	targetYear: number;
	targetMonth: number; // 1..12
	onChangeYear: (year: number) => void;
	onSwitchSpace: (spaceId: string) => void;
	onSave: (fullRefresh?: boolean) => Promise<void>;
	onRedraw: () => void;
}

export interface SpaceSeriesSummary {
	space: SpaceConfig;
	hueVar: string;
	allTimeCount: number;
	mixCount: number;       // Scoped to All Time / Year / Month
	seriesCounts: number[]; // Dynamic bucket counts (years | 12 months | 1..31 days)
	seriesTotal: number;
	activeDateKey: string | null;
	excluded: boolean;
}

export function ensureOverviewBuiltins(settings: CurioSettings): OverviewBuiltinCardConfig[] {
	if (!settings.statsOverview) {
		settings.statsOverview = {
			builtins: DEFAULT_OVERVIEW_BUILTINS.map(b => ({ ...b })),
		};
	}
	const seen = new Set<OverviewBuiltinId>();
	const out: OverviewBuiltinCardConfig[] = [];
	for (const b of settings.statsOverview.builtins ?? []) {
		if (!seen.has(b.id)) {
			seen.add(b.id);
			out.push(b);
		}
	}
	for (const def of DEFAULT_OVERVIEW_BUILTINS) {
		if (!seen.has(def.id)) {
			out.push({ ...def });
		}
	}
	settings.statsOverview.builtins = out;
	return out;
}

function resolveSpaceDateKey(
	space: SpaceConfig,
	settings: CurioSettings,
): { key: string | null; excluded: boolean; autoKey: string | null } {
	const autoKey = space.features.diaryEndDate ?? space.roles.primaryDate ?? null;
	const override = settings.statsOverview?.dateSourceBySpace?.[space.id];
	if (override === EXCLUDE_DATE_KEY) return { key: null, excluded: true, autoKey };
	if (override && override.trim()) return { key: override.trim(), excluded: false, autoKey };
	return { key: autoKey, excluded: false, autoKey };
}

function getBuiltinTitle(id: OverviewBuiltinId, timeScope: TimeScope, year: number, monthName: string): string {
	if (id === 'archive_mix') return t('ov_space_share');
	if (id === 'cross_activity') {
		if (timeScope === 'library') return t('ov_cross_activity_all');
		if (timeScope === 'month') return t('ov_cross_activity_month', { month: monthName, year });
		return t('ov_cross_activity', { year });
	}
	return t('ov_cross_heatmap', { year });
}

/**
 * Opens the shared "Date Sources" popover so users can transparently see and customize
 * which date property each Space contributes to Cross-Space Activity & Unified Heatmap.
 */
export function openOverviewDateSourcesPopover(params: {
	host: HTMLElement;
	settings: CurioSettings;
	spaceIndex: SpaceIndex;
	onSave: (fullRefresh?: boolean) => Promise<void>;
	onRedraw: () => void;
}): void {
	const { host, settings, spaceIndex, onSave, onRedraw } = params;
	if (closePopoverForHost(host, 'ov-date-sources')) return;

	const { el: pop } = createAnchoredPopover({
		host,
		key: 'ov-date-sources',
		align: 'right',
		width: '320px',
	});

	const sec = pop.createDiv('bc-pop-section');
	const title = sec.createDiv({ text: t('ov_date_sources') });
	title.classList.add('bc-s-172');
	const desc = sec.createDiv({ text: t('ov_date_sources_desc') });
	desc.classList.add('bc-s-173');

	for (let i = 0; i < settings.spaces.length; i++) {
		const sp = settings.spaces[i];
		const schema = spaceIndex.getSchema(sp);
		const dateProps = schema.filter(p => p.type === 'date').map(p => p.key);
		const { autoKey } = resolveSpaceDateKey(sp, settings);
		const currentVal = settings.statsOverview?.dateSourceBySpace?.[sp.id] ?? '';

		const row = sec.createDiv();
		row.classList.add('bc-s-174');

		const left = row.createDiv();
		left.classList.add('bc-s-175');
		const dot = left.createSpan('bc-xmix-dot');
		dot.style.background = `var(${SPACE_HUES[i % SPACE_HUES.length]})`;
		const spLbl = left.createSpan({ text: sp.name });
		spLbl.classList.add('bc-s-176');

		const autoLabel = autoKey ? t('ov_date_auto', { field: autoKey }) : t('ov_date_auto_none');
		const options = [
			{ value: '', label: autoLabel },
			...dateProps.map(k => ({ value: k, label: k })),
			{ value: EXCLUDE_DATE_KEY, label: t('ov_date_exclude') },
		];

		createEditorialDropdown({
			parent: row,
			align: 'right',
			minWidth: '148px',
			mono: true,
			searchable: dateProps.length > 6,
			value: currentVal,
			options,
			onChange: async (val) => {
				ensureOverviewBuiltins(settings);
				if (!settings.statsOverview!.dateSourceBySpace) {
					settings.statsOverview!.dateSourceBySpace = {};
				}
				if (!val) delete settings.statsOverview!.dateSourceBySpace[sp.id];
				else settings.statsOverview!.dateSourceBySpace[sp.id] = val;
				await onSave(false);
				onRedraw();
			},
		});
	}
}

/**
 * Renders the 3 native Curio-styled Cross-Space Comparative Analytics panels
 * inside `Stats -> Overview`, dynamically synced with `All Time | Year | Month`:
 *  1. Archive Mix by Space (shared EditorialDonut + Horizontal Bar toggle)
 *  2. Cross-Space Activity (full-width CSS Grid stacked bars: Yearly | 12-Month | Daily)
 *  3. Unified Activity Heatmap (native Curio heatmap + transparent Date Sources)
 */
export function renderCrossSpaceOverviewPanels(params: CrossSpaceOverviewParams): void {
	const {
		container, settings, spaceIndex, editMode, timeScope, targetYear, targetMonth,
		onChangeYear, onSwitchSpace, onSave, onRedraw,
	} = params;

	const spaces = settings.spaces;
	if (!spaces.length) return;

	const builtins = ensureOverviewBuiltins(settings);
	const monthsShort = tList('months_short');
	const daysShort = tList('days_short');
	const monthLabelShort = monthsShort[Math.max(0, Math.min(11, targetMonth - 1))];
	const daysInTargetMonth = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();

	const perSpaceDates: {
		space: SpaceConfig;
		hueVar: string;
		allTimeCount: number;
		dates: Date[];
		activeDateKey: string | null;
		excluded: boolean;
	}[] = [];

	const dailyTotals: Record<string, number> = {};
	const dailyBySpace: Record<string, Map<string, number>> = {};
	const allYearsSet = new Set<number>();

	spaces.forEach((sp, idx) => {
		const recs = spaceIndex.getBaseRecords(sp);
		const { key: dateKey, excluded } = resolveSpaceDateKey(sp, settings);
		const dates: Date[] = [];

		if (!excluded && dateKey) {
			for (const rec of recs) {
				const d = extractDate(FormulaEngine.getRecordValue(rec, dateKey, sp.formulas));
				if (!d) continue;
				dates.push(d);
				const dy = d.getUTCFullYear();
				if (dy >= 1900 && dy <= 2150) allYearsSet.add(dy);
				if (dy === targetYear) {
					const iso = formatDateUTC(d);
					dailyTotals[iso] = (dailyTotals[iso] ?? 0) + 1;
					let spMap = dailyBySpace[iso];
					if (!spMap) {
						spMap = new Map<string, number>();
						dailyBySpace[iso] = spMap;
					}
					spMap.set(sp.name, (spMap.get(sp.name) ?? 0) + 1);
				}
			}
		}

		perSpaceDates.push({
			space: sp,
			hueVar: SPACE_HUES[idx % SPACE_HUES.length],
			allTimeCount: recs.length,
			dates,
			activeDateKey: dateKey,
			excluded,
		});
	});

	let bucketLabels: string[] = [];
	let bucketTooltipPrefix: string[] = [];
	let yearsAxis: number[] = [];

	if (timeScope === 'library') {
		const sortedYears = [...allYearsSet].sort((a, b) => a - b);
		yearsAxis = sortedYears.length > 18 ? sortedYears.slice(-18) : sortedYears;
		bucketLabels = yearsAxis.map(String);
		bucketTooltipPrefix = yearsAxis.map(String);
	} else if (timeScope === 'month') {
		for (let day = 1; day <= daysInTargetMonth; day++) {
			bucketLabels.push(day === 1 || day === daysInTargetMonth || day % 5 === 0 ? String(day) : '');
			bucketTooltipPrefix.push(`${monthLabelShort} ${day}, ${targetYear}`);
		}
	} else {
		bucketLabels = [...monthsShort];
		bucketTooltipPrefix = monthsShort.map(ms => `${ms} ${targetYear}`);
	}

	const yearIndexMap = new Map<number, number>(yearsAxis.map((yr, i) => [yr, i]));
	const summaries: SpaceSeriesSummary[] = [];
	let totalMixRecords = 0;

	for (const entry of perSpaceDates) {
		const seriesCounts = new Array<number>(bucketLabels.length).fill(0);
		let seriesTotal = 0;
		let mixCount = timeScope === 'library' ? entry.allTimeCount : 0;

		for (const d of entry.dates) {
			const dy = d.getUTCFullYear();
			const dm = d.getUTCMonth() + 1;
			if (timeScope === 'library') {
				const yi = yearIndexMap.get(dy);
				if (yi !== undefined) {
					seriesCounts[yi]++;
					seriesTotal++;
				}
			} else if (timeScope === 'year') {
				if (dy === targetYear) {
					seriesCounts[dm - 1]++;
					seriesTotal++;
					mixCount++;
				}
			} else if (dy === targetYear && dm === targetMonth) {
				const dayIdx = d.getUTCDate() - 1;
				if (dayIdx >= 0 && dayIdx < seriesCounts.length) {
					seriesCounts[dayIdx]++;
					seriesTotal++;
					mixCount++;
				}
			}
		}

		totalMixRecords += mixCount;
		summaries.push({
			space: entry.space,
			hueVar: entry.hueVar,
			allTimeCount: entry.allTimeCount,
			mixCount,
			seriesCounts,
			seriesTotal,
			activeDateKey: entry.activeDateKey,
			excluded: entry.excluded,
		});
	}

	const scopeBadgeText = timeScope === 'library'
		? t('scope_library')
		: timeScope === 'year'
			? String(targetYear)
			: `${monthLabelShort} ${targetYear}`;

	const hiddenBuiltins = builtins.filter(b => b.hidden);
	if (editMode && hiddenBuiltins.length > 0) {
		const restoreBar = container.createDiv('bc-ov-restore-bar');
		restoreBar.createSpan({ text: t('ov_hidden_panels'), cls: 'bc-mono' });
		for (const hb of hiddenBuiltins) {
			const chip = restoreBar.createEl('button', { type: 'button', cls: 'bc-btn bc-mono' });
			setButtonContent(chip, 'plus', getBuiltinTitle(hb.id, timeScope, targetYear, monthLabelShort), 12);
			chip.onclick = async () => {
				hb.hidden = false;
				await onSave(false);
				onRedraw();
			};
		}
	}

	const visibleBuiltins = builtins.filter(b => !b.hidden);
	if (!visibleBuiltins.length) return;

	const bandsHost = container.createDiv('bc-ov-bands');
	let draggedId: OverviewBuiltinId | null = null;

	const attachEditChrome = (cell: HTMLElement, head: HTMLElement, cfg: OverviewBuiltinCardConfig) => {
		if (!editMode) return;
		attachListDragReorder({
			el: cell,
			container: bandsHost,
			id: cfg.id,
			getDraggedId: () => draggedId,
			setDraggedId: (id) => { draggedId = id as OverviewBuiltinId | null; },
			onReorder: async (fromId, toId) => {
				const fi = builtins.findIndex(x => x.id === fromId);
				const ti = builtins.findIndex(x => x.id === toId);
				if (fi >= 0 && ti >= 0) {
					const [moved] = builtins.splice(fi, 1);
					builtins.splice(ti, 0, moved);
					await onSave(false);
					onRedraw();
				}
			},
		});

		const controls = head.createDiv('bc-cell-edit-tools');
		const spans: WidgetSpan[] = cfg.id === 'unified_heatmap' ? [6, 8, 12] : [4, 5, 6, 7, 8, 12];
		for (const sp of spans) {
			const sBtn = controls.createEl('button', {
				type: 'button',
				text: `${sp}`,
				cls: 'bc-span-chip',
				attr: { 'aria-label': t('cols_unit', { n: sp }) },
			});
			sBtn.dataset.active = String(cfg.span === sp);
			sBtn.onclick = async () => {
				if (cfg.span === sp) return;
				cfg.span = sp;
				await onSave(false);
				onRedraw();
			};
		}

		const hideBtn = controls.createEl('button', {
			type: 'button',
			cls: 'bc-btn bc-btn-ghost bc-btn-icon',
			attr: { 'aria-label': t('ov_hide_panel') },
		});
		createIcon(hideBtn, 'eye-off', 13);
		hideBtn.onclick = async () => {
			cfg.hidden = true;
			await onSave(false);
			onRedraw();
		};
	};

	const renderYearNav = (parent: HTMLElement) => {
		const nav = parent.createDiv('bc-heat-year-nav');
		const prev = nav.createEl('button', { type: 'button', cls: 'bc-heat-yr-btn', attr: { 'aria-label': String(targetYear - 1) } });
		createIcon(prev, 'chevron-left', 11);
		prev.onclick = (e) => { e.stopPropagation(); onChangeYear(targetYear - 1); };

		const nowYr = new Date().getUTCFullYear();
		const yrLbl = nav.createEl('button', {
			type: 'button',
			text: String(targetYear),
			cls: 'bc-heat-yr-lbl bc-mono',
			attr: { 'aria-label': String(nowYr) },
		});
		yrLbl.onclick = (e) => { e.stopPropagation(); if (targetYear !== nowYr) onChangeYear(nowYr); };

		const next = nav.createEl('button', { type: 'button', cls: 'bc-heat-yr-btn', attr: { 'aria-label': String(targetYear + 1) } });
		createIcon(next, 'chevron-right', 11);
		next.onclick = (e) => { e.stopPropagation(); onChangeYear(targetYear + 1); };
	};

	// Band 1 (Soft Indigo Full-Bleed): Archive Mix + Cross-Space Activity balanced to 12 cols (zero right void!)
	const topCards = visibleBuiltins.filter(b => b.id !== 'unified_heatmap');
	const heatCard = visibleBuiltins.find(b => b.id === 'unified_heatmap');

	const effectiveTopSpans = new Map<OverviewBuiltinId, WidgetSpan>();
	if (topCards.length === 1) {
		effectiveTopSpans.set(topCards[0].id, 12);
	} else if (topCards.length === 2) {
		const [a, b] = topCards;
		if (a.span === 12 || b.span === 12) {
			effectiveTopSpans.set(a.id, a.span);
			effectiveTopSpans.set(b.id, b.span);
		} else if (a.span + b.span === 12) {
			effectiveTopSpans.set(a.id, a.span);
			effectiveTopSpans.set(b.id, b.span);
		} else {
			const clampedA = Math.max(4, Math.min(8, a.span)) as WidgetSpan;
			const clampedB = Math.max(4, Math.min(8, 12 - clampedA)) as WidgetSpan;
			effectiveTopSpans.set(a.id, clampedA);
			effectiveTopSpans.set(b.id, clampedB);
		}
	}

	if (topCards.length > 0) {
		const band1 = bandsHost.createEl('section', { cls: 'bc-stats-band bc-fullbleed-band bc-ov-band' });
		band1.dataset.tint = 'indigo';
		const grid1 = band1.createDiv('bc-grid bc-xanalytics-grid');
		for (const cfg of topCards) {
			const effectiveSpan = effectiveTopSpans.get(cfg.id) ?? cfg.span;
			const renderCfg: OverviewBuiltinCardConfig = effectiveSpan === cfg.span ? cfg : { ...cfg, span: effectiveSpan };
			const boundEditChrome = (cell: HTMLElement, head: HTMLElement) => attachEditChrome(cell, head, cfg);
			if (cfg.id === 'archive_mix') {
				renderArchiveMixPanel({
					grid: grid1,
					cfg: renderCfg,
					editMode,
					timeScope,
					scopeBadgeText,
					summaries,
					totalMixRecords,
					attachEditChrome: boundEditChrome,
					onSwitchSpace,
					onSave,
					onRedraw,
				});
			} else {
				renderCrossActivityPanel({
					grid: grid1,
					cfg: renderCfg,
					title: getBuiltinTitle('cross_activity', timeScope, targetYear, monthLabelShort),
					editMode,
					timeScope,
					summaries,
					bucketLabels,
					bucketTooltipPrefix,
					renderYearNav,
					attachEditChrome: boundEditChrome,
					onSwitchSpace,
				});
			}
		}
	}

	// Band 2 (Charcoal Full-Bleed): Unified Activity Heatmap full 12-col width
	if (heatCard) {
		const band2 = bandsHost.createEl('section', { cls: 'bc-stats-band bc-fullbleed-band bc-ov-band' });
		band2.dataset.tint = 'charcoal';
		const grid2 = band2.createDiv('bc-grid bc-xanalytics-grid');
		renderUnifiedHeatmapPanel({
			grid: grid2,
			cfg: heatCard,
			editMode,
			timeScope,
			targetYear,
			targetMonth,
			monthsShort,
			daysShort,
			dailyTotals,
			dailyBySpace,
			renderYearNav,
			attachEditChrome,
		});
	}
}
