import { Aggregator } from '../core/Aggregator';
import { extractDate, formatDateUTC } from '../core/DateUtils';
import { FormulaEngine } from '../core/FormulaEngine';
import { heatmapLevelFor } from '../core/utils';
import { bindChartTooltip, createIcon } from '../ui/primitives';
import { formatLocaleNumber, t, tList } from '../i18n';
import type { WidgetRenderContext } from './MetricWidgets';
import { renderWidgetSummaryStrip, shouldShowSummary } from './SummaryStrip';

const libraryHeatmapYears = new Map<string, number>();

/** 12. 52-Week Archival Heatmap Matrix (or Monthly Calendar Heatmap in Month Scope) */
export function renderHeatmapWidget(ctx: WidgetRenderContext): number {
	const { container, config, records, space, year, month, timeScope, onDrillFilter } = ctx;
	const stateKey = `${space.id}:${config.id}:${config.field}`;

	// Collect available data years for Library-mode inline year stepping
	const yearSet = new Set<number>([year]);
	const rangeStartKey = config.spreadDateRange ? (config.rangeStartField ?? space.roles.rangeStartDate) : undefined;
	if (timeScope === 'library') {
		for (const r of records) {
			const d = extractDate(FormulaEngine.getRecordValue(r, config.field, space.formulas));
			if (d) yearSet.add(d.getUTCFullYear());
			if (rangeStartKey) {
				const ds = extractDate(FormulaEngine.getRecordValue(r, rangeStartKey, space.formulas));
				if (ds) yearSet.add(ds.getUTCFullYear());
			}
		}
	}
	const availableYears = [...yearSet].sort((a, b) => a - b);
	const targetYear = timeScope === 'library'
		? (libraryHeatmapYears.get(stateKey) ?? year)
		: year;

	const data = Aggregator.heatmap(records, config.field, targetYear, {
		weightField: config.weightField,
		rangeStartField: config.rangeStartField ?? space.roles.rangeStartDate,
		spreadDateRange: Boolean(config.spreadDateRange),
		formulas: space.formulas,
	});

	const appendHeatFooter = (leftText: string) => {
		const foot = container.createDiv('bc-heat-footer');
		foot.createSpan({ text: leftText });
		const legend = foot.createDiv();
		legend.classList.add('bc-u-flex-row-tight');
		legend.createSpan({ text: t('heat_less') });
		for (let lvl = 0; lvl <= 4; lvl++) {
			const sw = legend.createSpan();
			sw.style.cssText = `width:10px;height:10px;border-radius:1px;background:var(--bc-heat-${lvl});`;
		}
		legend.createSpan({ text: t('heat_more') });
	};

	// Month scope -> clean 7-column monthly heatmap sized to match the 52-week card height (~150px grid)
	if (timeScope === 'month') {
		const daysInMonth = new Date(Date.UTC(targetYear, month, 0)).getUTCDate();
		const firstW = (new Date(Date.UTC(targetYear, month - 1, 1)).getUTCDay() + 6) % 7;
		const weekRows = Math.ceil((firstW + daysInMonth) / 7);
		const cellH = weekRows >= 6 ? 20 : 24;

		const grid = container.createDiv('bc-heat-month-grid');
		grid.classList.add('bc-s-236');

		for (const d of tList('days_short')) {
			const h = grid.createDiv({ text: d.slice(0, 2), cls: 'bc-mono' });
			h.classList.add('bc-s-237');
		}
		for (let i = 0; i < firstW; i++) grid.createDiv();
		let monthActive = 0;
		for (let day = 1; day <= daysInMonth; day++) {
			const iso = `${targetYear}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
			const val = data.daily[iso] ?? 0;
			if (val > 0) monthActive++;
			const lvl = heatmapLevelFor(val, data.max);
			const cell = grid.createDiv('bc-heat-cell bc-mono');
			cell.style.cssText = `height:${cellH}px;aspect-ratio:auto;display:flex;align-items:center;justify-content:center;font-size:11px;background:var(--bc-heat-${lvl});color:${lvl >= 3 ? 'var(--bc-accent-fg)' : 'var(--bc-ink-muted)'};`;
			cell.setText(String(day));
			if (val > 0 && onDrillFilter) cell.onclick = () => onDrillFilter(config.field, iso);
			else cell.classList.add('bc-cursor-default');
			bindChartTooltip(cell, {
				title: iso,
				value: formatLocaleNumber(val),
				hint: (val > 0 && onDrillFilter) ? t('chart_click_filter') : undefined,
			});
		}
		appendHeatFooter(`${tList('months_short')[month - 1]} ${targetYear} · ${monthActive}${t('unit_day_short')}`);
		return 0;
	}

	// Year / Library scope -> 52-week horizontal matrix
	const wrap = container.createDiv('bc-heat-wrap bc-scroll');
	const inner = wrap.createDiv('bc-heat-inner');

	const monthsRow = inner.createDiv('bc-heat-months');
	for (const m of tList('months_short')) monthsRow.createSpan({ text: m });

	const matrixRow = inner.createDiv('bc-heat-matrix-row');
	const dayLabels = matrixRow.createDiv('bc-heat-days');
	const shortDays = tList('days_short');
	dayLabels.createSpan({ text: shortDays[0].slice(0, 1) });
	dayLabels.createSpan({ text: shortDays[2].slice(0, 1) });
	dayLabels.createSpan({ text: shortDays[4].slice(0, 1) });

	const colsEl = matrixRow.createDiv('bc-heat-cols');
	const jan1 = new Date(Date.UTC(targetYear, 0, 1));
	const dec31 = new Date(Date.UTC(targetYear, 11, 31));
	const offsetMon = (jan1.getUTCDay() + 6) % 7;
	let cur = new Date(jan1.getTime() - offsetMon * 86400000);
	let weekGuard = 0;

	while (cur <= dec31 && ++weekGuard <= 54) {
		const col = colsEl.createDiv('bc-heat-col');
		for (let d = 0; d < 7; d++) {
			const iso = formatDateUTC(cur);
			const inYear = cur.getUTCFullYear() === targetYear;
			const cell = col.createDiv('bc-heat-cell');
			if (!inYear) {
				cell.classList.add('bc-heatmap-out');
			} else {
				const val = data.daily[iso] ?? 0;
				cell.style.background = `var(--bc-heat-${heatmapLevelFor(val, data.max)})`;
				if (val > 0 && onDrillFilter) {
					cell.onclick = () => onDrillFilter(config.field, iso);
				} else {
					cell.classList.add('bc-cursor-default');
				}
				bindChartTooltip(cell, {
					title: iso,
					value: formatLocaleNumber(val),
					hint: (val > 0 && onDrillFilter) ? t('chart_click_filter') : undefined,
				});
			}
			cur = new Date(cur.getTime() + 86400000);
		}
	}

	// Mount borderless inline year switcher inside the locked 26px widget header when in Library scope (0px layout shift!)
	if (ctx.headerMetaSlot) {
		ctx.headerMetaSlot.empty();
		if (timeScope === 'library') {
			const yearNav = ctx.headerMetaSlot.createDiv('bc-heat-year-nav');
			const curIdx = availableYears.indexOf(targetYear);
			const prevYear = curIdx > 0 ? availableYears[curIdx - 1] : targetYear - 1;
			const nextYear = curIdx >= 0 && curIdx < availableYears.length - 1 ? availableYears[curIdx + 1] : targetYear + 1;

			const redrawForYear = (nextYr: number) => {
				libraryHeatmapYears.set(stateKey, nextYr);
				container.empty();
				renderHeatmapWidget(ctx);
			};

			const prevBtn = yearNav.createEl('button', { type: 'button', cls: 'bc-heat-yr-btn' });
			createIcon(prevBtn, 'chevron-left', 11);
			prevBtn.disabled = curIdx <= 0;
			prevBtn.onclick = (e) => { e.stopPropagation(); redrawForYear(prevYear); };

			const yrLbl = yearNav.createEl('button', {
				type: 'button',
				text: String(targetYear),
				cls: 'bc-heat-yr-lbl bc-mono',
				attr: { title: String(year) },
			});
			yrLbl.onclick = (e) => { e.stopPropagation(); if (targetYear !== year) redrawForYear(year); };

			const nextBtn = yearNav.createEl('button', { type: 'button', cls: 'bc-heat-yr-btn' });
			createIcon(nextBtn, 'chevron-right', 11);
			nextBtn.disabled = curIdx < 0 || curIdx >= availableYears.length - 1;
			nextBtn.onclick = (e) => { e.stopPropagation(); redrawForYear(nextYear); };
		}
	}

	// Pixel-locked bottom-left / bottom-right footer directly at card bottom
	appendHeatFooter(t('heat_active_days', { days: data.activeDays, streak: data.longestStreak }));
	if (shouldShowSummary(config)) {
		const totalHeat = Object.values(data.daily).reduce((s, v) => s + v, 0);
		renderWidgetSummaryStrip(container, [
			{ label: t('stat_total'), value: formatLocaleNumber(Math.round(totalHeat)), hue: 1 },
			{ label: t('l30_active_days'), value: `${data.activeDays}${t('unit_day_short')}`, hue: 2 },
			{ label: t('sum_streak'), value: `${data.longestStreak}${t('unit_day_short')}`, hue: 3 },
			{ label: t('stat_peak'), value: String(data.max), hue: 4 },
		]);
	}
	return 0;
}
