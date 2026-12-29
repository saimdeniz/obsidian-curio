import type { OverviewBuiltinCardConfig, TimeScope } from '../../../types';
import { formatDateUTC } from '../../../core/DateUtils';
import { heatmapLevelFor } from '../../../core/utils';
import { bindChartTooltip, createIcon } from '../../../ui/primitives';
import { formatLocaleNumber, t } from '../../../i18n';

export interface UnifiedHeatmapPanelParams {
	grid: HTMLElement;
	cfg: OverviewBuiltinCardConfig;
	editMode: boolean;
	timeScope: TimeScope;
	targetYear: number;
	targetMonth: number;
	monthsShort: readonly string[];
	daysShort: readonly string[];
	dailyTotals: Record<string, number>;
	dailyBySpace: Record<string, Map<string, number>>;
	renderYearNav: (parent: HTMLElement) => void;
	attachEditChrome: (cell: HTMLElement, head: HTMLElement, cfg: OverviewBuiltinCardConfig) => void;
}

export function renderUnifiedHeatmapPanel(params: UnifiedHeatmapPanelParams): void {
	const {
		grid,
		cfg,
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
	} = params;

	const cell = grid.createEl('article', { cls: `bc-cell bc-span-${cfg.span} bc-h-standard` });
	const head = cell.createDiv('bc-cell-header');
	const titleGroup = head.createDiv('bc-cell-title-group');
	if (editMode) createIcon(titleGroup, 'grip-vertical', 13);
	const heatTitle = t('ov_cross_heatmap', { year: targetYear });
	titleGroup.createSpan({ text: heatTitle, cls: 'bc-cell-title', attr: { 'aria-label': heatTitle } });

	const rightHead = head.createDiv('bc-ov-head-right');
	renderYearNav(rightHead);
	attachEditChrome(cell, head, cfg);

	const heatBody = cell.createDiv('bc-cell-body');

	const jan1 = new Date(Date.UTC(targetYear, 0, 1));
	const dec31 = new Date(Date.UTC(targetYear, 11, 31));
	let activeDays = 0;
	let longestStreak = 0;
	let curStreak = 0;
	let maxDaily = 0;

	for (let ts = jan1.getTime(); ts <= dec31.getTime(); ts += 86400000) {
		const iso = formatDateUTC(new Date(ts));
		const val = dailyTotals[iso] ?? 0;
		if (val > 0) {
			activeDays++;
			curStreak++;
			if (curStreak > longestStreak) longestStreak = curStreak;
			if (val > maxDaily) maxDaily = val;
		} else {
			curStreak = 0;
		}
	}

	const wrap = heatBody.createDiv('bc-heat-wrap bc-scroll');
	const inner = wrap.createDiv('bc-heat-inner');

	const monthsRow = inner.createDiv('bc-heat-months');
	monthsShort.forEach((m, idx) => {
		const ms = monthsRow.createSpan({ text: m });
		if (timeScope === 'month' && idx + 1 === targetMonth) {
			ms.classList.add('bc-s-184');
		}
	});

	const matrixRow = inner.createDiv('bc-heat-matrix-row');
	const dayLabels = matrixRow.createDiv('bc-heat-days');
	dayLabels.createSpan({ text: daysShort[0].slice(0, 1) });
	dayLabels.createSpan({ text: daysShort[2].slice(0, 1) });
	dayLabels.createSpan({ text: daysShort[4].slice(0, 1) });

	const colsEl = matrixRow.createDiv('bc-heat-cols');
	const offsetMon = (jan1.getUTCDay() + 6) % 7;
	let cur = new Date(jan1.getTime() - offsetMon * 86400000);
	let weekGuard = 0;

	while (cur <= dec31 && ++weekGuard <= 54) {
		const col = colsEl.createDiv('bc-heat-col');
		for (let d = 0; d < 7; d++) {
			const iso = formatDateUTC(cur);
			const inYear = cur.getUTCFullYear() === targetYear;
			const hCell = col.createDiv('bc-heat-cell');
			if (!inYear) {
				hCell.classList.add('bc-s-185');
			} else {
				const val = dailyTotals[iso] ?? 0;
				hCell.style.background = `var(--bc-heat-${heatmapLevelFor(val, maxDaily)})`;
				hCell.classList.add('bc-u-cursor-default');
				if (timeScope === 'month' && cur.getUTCMonth() + 1 !== targetMonth) {
					hCell.classList.add('bc-s-186');
				}
				let sub: string | undefined;
				if (val > 0 && dailyBySpace[iso]) {
					const parts = [...dailyBySpace[iso].entries()]
						.sort((a, b) => b[1] - a[1])
						.slice(0, 4)
						.map(([name, cnt]) => `${name}: ${cnt}`);
					sub = parts.join(' · ');
				}
				bindChartTooltip(hCell, {
					title: iso,
					value: formatLocaleNumber(val),
					sub,
				});
			}
			cur = new Date(cur.getTime() + 86400000);
		}
	}

	const foot = heatBody.createDiv('bc-heat-footer');
	foot.createSpan({ text: t('heat_active_days', { days: activeDays, streak: longestStreak }) });
	const heatLegend = foot.createDiv();
	heatLegend.classList.add('bc-u-flex-row-tight');
	heatLegend.createSpan({ text: t('heat_less') });
	for (let lvl = 0; lvl <= 4; lvl++) {
		const sw = heatLegend.createSpan('bc-heat-legend-swatch');
		sw.style.setProperty('--bc-heat-swatch-bg', `var(--bc-heat-${lvl})`);
	}
	heatLegend.createSpan({ text: t('heat_more') });
}
