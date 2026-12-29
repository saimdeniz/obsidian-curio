import type { FilterOperator, FilterRule } from '../types';
import { crosstabKey, crosstabMatrix } from '../core/aggregation/BivariateAggregator';
import { heatmapLevelFor } from '../core/utils';
import { bindChartTooltip } from '../ui/primitives';
import { formatLocaleNumber, t } from '../i18n';
import type { WidgetRenderContext } from './MetricWidgets';
import { renderWidgetSummaryStrip, shouldShowSummary } from './SummaryStrip';

const OTHER_LABEL = 'Other';

/** Cross-tab Matrix: heat-shaded row × column counts (auto year-bucketing dates on BOTH axes) with 2-rule AND drilldown. */
export function renderCrosstabWidget(ctx: WidgetRenderContext): number {
	const { container, config, records, schema, onDrillRules, onDrillFilter } = ctx;
	const rowField = config.field;
	const colField = config.secondaryField;

	if (!colField) {
		container.createDiv({ text: t('empty_chart_data'), cls: 'bc-widget-empty' });
		return 0;
	}

	const rowDesc = schema.find(p => p.key === rowField);
	const colDesc = schema.find(p => p.key === colField);
	const rowIsDate = rowDesc?.type === 'date' ? true : undefined;
	const colIsDate = colDesc?.type === 'date' ? true : undefined;
	const maxRows = config.topN === 0 ? 50 : (config.topN ?? 8);

	const res = crosstabMatrix(records, rowField, colField, { maxRows, maxCols: 10, rowIsDate, colIsDate });
	if (!res.rows.length || !res.cols.length) {
		container.createDiv({ text: t('empty_chart_data'), cls: 'bc-widget-empty' });
		return res.missingCount;
	}

	const canDrill = Boolean(onDrillRules || onDrillFilter);
	const rowOp: FilterOperator = res.rowIsYear || rowDesc?.type === 'list' ? 'contains' : 'is';
	const colOp: FilterOperator = res.colIsYear || colDesc?.type === 'list' ? 'contains' : 'is';

	const wrap = container.createDiv('bc-xtab-wrap bc-scroll');
	const grid = wrap.createDiv('bc-xtab-grid');
	const isWide = res.cols.length >= 5;
	const table = grid.createEl('table', {
		cls: `bc-xtab-table${isWide ? ' is-wide' : ''}`,
	});
	if (!isWide) {
		const colW = res.cols.length === 1 ? 168 : res.cols.length <= 3 ? 130 : 108;
		table.style.setProperty('--xtab-col-w', `${colW}px`);
	}

	const headRow = table.createEl('thead').createEl('tr');
	headRow.createEl('th', { cls: 'bc-xtab-th bc-xtab-corner' });
	const colHeads = new Map<string, HTMLElement>();
	for (const col of res.cols) {
		colHeads.set(col, headRow.createEl('th', { text: col, cls: 'bc-xtab-th', attr: { 'aria-label': col } }));
	}

	const body = table.createEl('tbody');
	const rowHeads = new Map<string, HTMLElement>();
	const setHl = (row: string, col: string, on: boolean): void => {
		for (const el of [rowHeads.get(row), colHeads.get(col)]) {
			if (!el) continue;
			el.style.color = on ? 'var(--bc-ink)' : '';
			el.style.fontWeight = on ? '700' : '';
		}
	};

	// Compute heat scale from non-folded cells so an oversized "Other" bucket never flattens real row contrasts
	let scaleMax = 0;
	for (const row of res.rows) {
		if (!res.rowIsYear && row === OTHER_LABEL) continue;
		for (const col of res.cols) {
			if (!res.colIsYear && col === OTHER_LABEL) continue;
			const c = res.matrix.get(crosstabKey(row, col)) ?? 0;
			if (c > scaleMax) scaleMax = c;
		}
	}
	if (scaleMax <= 0) scaleMax = res.maxCell;

	for (const row of res.rows) {
		const tr = body.createEl('tr');
		rowHeads.set(row, tr.createEl('th', { text: row, cls: 'bc-xtab-row-lbl', attr: { 'aria-label': row } }));
		for (const col of res.cols) {
			const count = res.matrix.get(crosstabKey(row, col)) ?? 0;
			const folded = (!res.rowIsYear && row === OTHER_LABEL) || (!res.colIsYear && col === OTHER_LABEL);
			const level = heatmapLevelFor(count, folded ? res.maxCell : scaleMax);
			const td = tr.createEl('td', {
				text: count > 0 ? formatLocaleNumber(count) : '',
				cls: `bc-xtab-cell is-lv-${level}`,
			});
			td.addEventListener('mouseenter', () => setHl(row, col, true));
			td.addEventListener('mouseleave', () => setHl(row, col, false));
			if (count <= 0) {
				td.classList.add('bc-u-cursor-default');
				continue;
			}

			const drillable = canDrill && !folded;
			if (!drillable) td.classList.add('bc-cursor-default');
			else {
				td.addEventListener('click', (e) => {
					e.stopPropagation();
					if (onDrillRules) {
						const rules: FilterRule[] = [
							{ id: 'xt-row', property: rowField, operator: rowOp, value: row },
							{ id: 'xt-col', property: colField, operator: colOp, value: col },
						];
						onDrillRules({ rules, label: `${row} × ${col}` });
					} else {
						onDrillFilter?.(rowField, row, false, rowOp);
					}
				});
			}
			bindChartTooltip(td, {
				title: `${row} × ${col}`,
				value: formatLocaleNumber(count),
				sub: `${res.total ? Math.round((count / res.total) * 100) : 0}%`,
				hint: drillable ? t('chart_click_filter') : undefined,
			});
		}
	}

	let nonEmptyCells = 0;
	for (const v of res.matrix.values()) if (v > 0) nonEmptyCells++;
	container.createDiv({
		text: t('crosstab_total', { n: formatLocaleNumber(nonEmptyCells) }),
		cls: 'bc-xtab-meta',
	});

	if (shouldShowSummary(config)) {
		let topRow = '';
		let topRowVal = -1;
		for (const [k, v] of res.rowTotals) if (v > topRowVal) { topRow = k; topRowVal = v; }
		let topCol = '';
		let topColVal = -1;
		for (const [k, v] of res.colTotals) if (v > topColVal) { topCol = k; topColVal = v; }
		renderWidgetSummaryStrip(container, [
			{ label: t('stat_total'), value: formatLocaleNumber(res.total), hue: 1 },
			{ label: rowField, value: topRow || '—', sub: formatLocaleNumber(Math.max(0, topRowVal)), hue: 2 },
			{ label: colField, value: topCol || '—', sub: formatLocaleNumber(Math.max(0, topColVal)), hue: 3 },
			{ label: t('stat_peak'), value: formatLocaleNumber(res.maxCell), hue: 4 },
		]);
	}

	return res.missingCount;
}
