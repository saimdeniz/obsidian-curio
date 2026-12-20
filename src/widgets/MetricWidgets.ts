import type { DrilldownFilter, FilterOperator, PropertyDescriptor, SpaceConfig, VaultRecord, WidgetConfig } from '../types';
import { Aggregator } from '../core/Aggregator';
import { FormulaEngine } from '../core/FormulaEngine';
import { formatScaledNumber, resolvePropertyFormat } from '../core/NumberFormat';
import { isValueEmpty } from '../core/QueryEngine';
import { formatNumberCompact } from '../core/DateUtils';
import { bindChartTooltip, createIcon } from '../ui/primitives';
import { openCategoryDirectoryModal } from '../ui/CategoryDirectoryModal';
import { formatLocaleNumber, t } from '../i18n';
import { renderWidgetSummaryStrip, shouldShowSummary, type SummaryStripItem } from './SummaryStrip';
import {
	renderPillCloud,
	renderVerticalBars,
	type ChartDatum,
} from './ChartPrimitives';
import { renderEditorialDonut } from './EditorialDonut';

const SERIES_VARS = ['--bc-s1', '--bc-s2', '--bc-s3', '--bc-s4', '--bc-s5', '--bc-s6'] as const;

const SVG_NS = 'http://www.w3.org/2000/svg';

export interface WidgetRenderContext {
	container: HTMLElement;
	headerMetaSlot?: HTMLElement;
	studioRoot?: HTMLElement;
	config: WidgetConfig;
	space: SpaceConfig;
	records: VaultRecord[];
	previousRecords?: VaultRecord[];
	previousPeriodLabel?: string;
	schema: PropertyDescriptor[];
	year: number;
	month: number;
	timeScope: 'library' | 'year' | 'month';
	onDrillFilter?: (field: string, value: string | null, isEmptyCheck?: boolean, operator?: FilterOperator) => void;
	onDrillRules?: (filter: DrilldownFilter) => void;
	onOpenRecord?: (filePath: string) => void;
	resolveCover?: (filePath: string) => string | null;
	onUpdateConfig?: () => Promise<void>;
}

export interface GoalPacingResult {
	period: 'year' | 'month';
	elapsedRatio: number;
	expectedSoFar: number;
	delta: number;
	remaining: number;
	remainingWeeks: number;
	neededPerWeek: number | null;
	state: 'reached' | 'ahead' | 'on' | 'behind';
}

export function computeGoalPacing(params: {
	currentVal: number;
	goalTarget: number;
	goalPeriod?: 'auto' | 'year' | 'month';
	timeScope: 'library' | 'year' | 'month';
	year: number;
	month: number;
	now?: Date;
}): GoalPacingResult | null {
	const { currentVal, goalTarget, goalPeriod, timeScope, year, month, now = new Date() } = params;
	if (!(goalTarget > 0)) return null;

	const period: 'year' | 'month' | null =
		goalPeriod === 'year' || goalPeriod === 'month'
			? goalPeriod
			: (timeScope === 'year' || timeScope === 'month' ? timeScope : null);
	if (!period) return null;

	const todayMs = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
	const targetYear = timeScope === 'library' ? now.getFullYear() : year;

	let startMs: number;
	let endMs: number;
	let totalDays: number;

	if (period === 'year') {
		const isLeap = (targetYear % 4 === 0 && targetYear % 100 !== 0) || targetYear % 400 === 0;
		totalDays = isLeap ? 366 : 365;
		startMs = Date.UTC(targetYear, 0, 1);
		endMs = Date.UTC(targetYear, 11, 31);
	} else {
		const targetMonth = timeScope === 'library' ? (now.getMonth() + 1) : month;
		totalDays = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
		startMs = Date.UTC(targetYear, targetMonth - 1, 1);
		endMs = Date.UTC(targetYear, targetMonth - 1, totalDays);
	}

	let elapsedDays: number;
	if (todayMs < startMs) {
		elapsedDays = 0;
	} else if (todayMs > endMs) {
		elapsedDays = totalDays;
	} else {
		elapsedDays = Math.min(totalDays, Math.max(1, Math.floor((todayMs - startMs) / 86400000) + 1));
	}

	const elapsedRatio = elapsedDays / Math.max(1, totalDays);
	const expectedSoFar = goalTarget * elapsedRatio;
	const delta = currentVal - expectedSoFar;
	const remaining = Math.max(0, goalTarget - currentVal);
	const remainingDays = Math.max(0, totalDays - elapsedDays);
	const remainingWeeks = remainingDays / 7;
	const neededPerWeek = remaining > 0 && remainingWeeks > 0 ? remaining / remainingWeeks : null;

	const tol = Math.max(0.45, Math.min(1, goalTarget * 0.015));
	let state: GoalPacingResult['state'];
	if (currentVal >= goalTarget) state = 'reached';
	else if (delta >= tol) state = 'ahead';
	else if (delta <= -tol) state = 'behind';
	else state = 'on';

	return {
		period,
		elapsedRatio,
		expectedSoFar,
		delta,
		remaining,
		remainingWeeks,
		neededPerWeek,
		state,
	};
}

function formatPaceNumber(v: number): string {
	const abs = Math.abs(v);
	if (abs >= 100 || Math.abs(abs - Math.round(abs)) < 0.05) {
		return formatLocaleNumber(Math.round(abs));
	}
	return abs.toFixed(1);
}

function formatPaceRate(v: number): string {
	if (v >= 10) return formatLocaleNumber(Math.round(v));
	const rounded1 = Math.round(v * 10) / 10;
	return Number.isInteger(rounded1) ? String(rounded1) : rounded1.toFixed(1);
}

function renderGoalProgress(params: {
	parent: HTMLElement;
	currentVal: number;
	goalTarget: number;
	goalPeriod?: 'auto' | 'year' | 'month';
	timeScope: 'library' | 'year' | 'month';
	year: number;
	month: number;
	trackHeight?: number;
}): void {
	const { parent, currentVal, goalTarget, goalPeriod, timeScope, year, month, trackHeight } = params;
	const pct = Math.min(100, Math.max(0, Math.round((currentVal / goalTarget) * 100)));
	const pacing = computeGoalPacing({ currentVal, goalTarget, goalPeriod, timeScope, year, month });

	const track = parent.createDiv('bc-bar-track bc-goal-track');
	if (trackHeight) track.style.height = `${trackHeight}px`;
	const fill = track.createDiv('bc-bar-fill');
	fill.style.width = `${pct}%`;
	if (pacing?.state === 'reached') fill.dataset.reached = 'true';

	if (!pacing) return;

	if (pacing.elapsedRatio > 0 && pacing.elapsedRatio < 1) {
		const marker = track.createDiv('bc-goal-pace-marker');
		marker.style.left = `${(pacing.elapsedRatio * 100).toFixed(2)}%`;
		bindChartTooltip(marker, {
			title: pacing.period === 'year' ? t('goal_period_year') : t('goal_period_month'),
			value: `${formatPaceNumber(pacing.expectedSoFar)} / ${formatLocaleNumber(goalTarget)}`,
			sub: `${Math.round(pacing.elapsedRatio * 100)}%`,
		});
	}

	const row = parent.createDiv('bc-goal-pacing-row');
	const badgeText =
		pacing.state === 'reached'
			? t('goal_reached')
			: pacing.state === 'ahead'
			? t('goal_ahead', { n: formatPaceNumber(pacing.delta) })
			: pacing.state === 'behind'
			? t('goal_behind', { n: formatPaceNumber(pacing.delta) })
			: t('goal_on_pace');

	const badge = row.createSpan({ text: badgeText, cls: 'bc-pacing-badge bc-mono' });
	badge.dataset.state = pacing.state;

	if (pacing.state !== 'reached' && pacing.neededPerWeek !== null && pacing.neededPerWeek > 0) {
		row.createSpan({
			text: t('goal_needed_wk', { rate: formatPaceRate(pacing.neededPerWeek) }),
			cls: 'bc-pacing-rate bc-mono',
		});
	}
}

const VALID_METRIC_AGGS = new Set([
	'count', 'distinct', 'sum', 'avg', 'min', 'max', 'range', 'percent_true', 'formula',
]);

/** 1. KPI Metric Widget v2 (Colored editorial card + responsive gradient sparkline or goal pacing panel) */
export function renderMetricWidget(ctx: WidgetRenderContext): number {
	const { container, config, records, space, onDrillFilter } = ctx;
	const rawAgg = config.aggregation ?? 'count';
	const agg = VALID_METRIC_AGGS.has(rawAgg) ? rawAgg : 'count';
	const fmt = resolvePropertyFormat(space, config.field, config.numberFormat, config.unit);
	const res = Aggregator.computeMetric(
		records,
		config.field,
		agg,
		config.formulaExpr,
		space.formulas,
		config.unit,
		fmt,
	);

	const accentVar = config.accentColor
		? 'var(--bc-accent)'
		: agg === 'percent_true'
		? 'var(--bc-s3)'
		: agg === 'avg' || agg === 'max'
		? 'var(--bc-s4)'
		: agg === 'sum'
		? 'var(--bc-s2)'
		: 'var(--bc-s1)';

	const filledCount = Math.max(0, records.length - res.missingCount);
	const hasGoal = Boolean(config.goalTarget && config.goalTarget > 0);
	const card = container.createDiv('bc-kpi-v2');
	card.style.setProperty('--kpi-accent', accentVar);

	if (onDrillFilter) {
		card.classList.add('bc-clickable-surface');
		card.onclick = () => {
			if (!config.field || config.field === 'file.name') {
				onDrillFilter('', null);
			} else if (agg === 'percent_true') {
				onDrillFilter(config.field, 'true', false, 'is');
			} else {
				onDrillFilter(config.field, '', false, 'not_empty');
			}
		};
	}

	const left = card.createDiv('bc-kpi-v2-left');
	const numRow = left.createDiv('bc-kpi-v2-num-row');
	const valEl = numRow.createDiv({ text: res.display, cls: 'bc-kpi-v2-val bc-display' });
	valEl.setAttribute('title', res.display);

	if (hasGoal && config.goalTarget) {
		numRow.createSpan({
			text: `/ ${formatLocaleNumber(config.goalTarget)}`,
			cls: 'bc-kpi-v2-unit bc-mono',
		});
	}

	if (
		config.showComparison &&
		ctx.timeScope !== 'library' &&
		ctx.previousRecords &&
		ctx.previousPeriodLabel &&
		agg !== 'range'
	) {
		const prevRes = Aggregator.computeMetric(
			ctx.previousRecords,
			config.field,
			agg,
			config.formulaExpr,
			space.formulas,
			config.unit,
			fmt,
		);
		const delta = Aggregator.computePeriodDelta(
			res.numericValue,
			prevRes.numericValue,
			ctx.previousPeriodLabel,
			agg === 'percent_true',
		);
		if (delta) {
			const dEl = numRow.createSpan({ text: delta.text, cls: 'bc-delta-badge bc-mono' });
			dEl.dataset.dir = delta.direction;
		}
	}

	const metaRow = left.createDiv('bc-kpi-v2-meta bc-mono');
	const aggLabel = t(`agg_${agg}` as Parameters<typeof t>[0]);
	const primaryMeta = hasGoal && config.goalTarget
		? `${Math.min(100, Math.round((res.numericValue / config.goalTarget) * 100))}%`
		: (config.field && config.field !== 'file.name'
			? `${t('notes_count', { count: filledCount })} · ${aggLabel}`
			: t('notes_count', { count: records.length }));
	metaRow.createSpan({ text: primaryMeta });
	if (onDrillFilter) {
		metaRow.createSpan({ text: t('ix_filter_hint'), cls: 'bc-kpi-v2-hint' });
	}

	bindChartTooltip(card, {
		title: config.title,
		value: res.display,
		sub: primaryMeta,
		hint: onDrillFilter ? t('chart_click_filter') : undefined,
	});

	// Right column: Goal progress & pacing OR responsive gradient-filled 12-month sparkline
	if (hasGoal && config.goalTarget) {
		const right = card.createDiv('bc-kpi-v2-right bc-kpi-v2-right-goal');
		renderGoalProgress({
			parent: right,
			currentVal: res.numericValue,
			goalTarget: config.goalTarget,
			goalPeriod: config.goalPeriod,
			timeScope: ctx.timeScope,
			year: ctx.year,
			month: ctx.month,
		});
	} else {
		const trendDateField = (ctx.schema.find(p => p.key === config.field)?.type === 'date' ? config.field : null)
			?? space.roles.primaryDate
			?? space.roles.rangeStartDate;
		if (trendDateField && records.length > 1) {
			const series = Aggregator.activitySeries(
				records,
				trendDateField,
				'monthly',
				['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'],
				{ targetYear: ctx.timeScope === 'library' ? undefined : ctx.year, formulas: space.formulas },
			);
			const vals = series.totals;
			const max = Math.max(...vals, 0);
			if (max > 0) {
				const right = card.createDiv('bc-kpi-v2-right');
				const doc = container.ownerDocument;
				const gradId = `bc-spk-${Math.random().toString(36).slice(2, 8)}`;
				const svg = doc.createElementNS(SVG_NS, 'svg');
				svg.setAttribute('class', 'bc-kpi-v2-spark');
				svg.setAttribute('viewBox', '0 0 180 46');
				svg.setAttribute('preserveAspectRatio', 'none');

				const defs = doc.createElementNS(SVG_NS, 'defs');
				const grad = doc.createElementNS(SVG_NS, 'linearGradient');
				grad.setAttribute('id', gradId);
				grad.setAttribute('x1', '0');
				grad.setAttribute('y1', '0');
				grad.setAttribute('x2', '0');
				grad.setAttribute('y2', '1');
				const s1 = doc.createElementNS(SVG_NS, 'stop');
				s1.setAttribute('offset', '0%');
				s1.setAttribute('stop-color', accentVar);
				s1.setAttribute('stop-opacity', '0.30');
				const s2 = doc.createElementNS(SVG_NS, 'stop');
				s2.setAttribute('offset', '100%');
				s2.setAttribute('stop-color', accentVar);
				s2.setAttribute('stop-opacity', '0');
				grad.appendChild(s1);
				grad.appendChild(s2);
				defs.appendChild(grad);
				svg.appendChild(defs);

				const pts = vals.map((v, i) => [
					2 + (i / Math.max(1, vals.length - 1)) * 176,
					40 - (v / max) * 34,
				]);
				const lineD = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
				const areaD = `${lineD} L${pts[pts.length - 1][0].toFixed(1)},44 L${pts[0][0].toFixed(1)},44 Z`;

				const area = doc.createElementNS(SVG_NS, 'path');
				area.setAttribute('d', areaD);
				area.setAttribute('fill', `url(#${gradId})`);
				svg.appendChild(area);

				const path = doc.createElementNS(SVG_NS, 'path');
				path.setAttribute('d', lineD);
				path.setAttribute('fill', 'none');
				path.setAttribute('stroke', accentVar);
				path.setAttribute('stroke-width', '2');
				path.setAttribute('stroke-linecap', 'round');
				path.setAttribute('stroke-linejoin', 'round');
				path.setAttribute('vector-effect', 'non-scaling-stroke');
				svg.appendChild(path);

				const last = pts[pts.length - 1];
				const dot = doc.createElementNS(SVG_NS, 'circle');
				dot.setAttribute('cx', last[0].toFixed(1));
				dot.setAttribute('cy', last[1].toFixed(1));
				dot.setAttribute('r', '3');
				dot.setAttribute('fill', accentVar);
				svg.appendChild(dot);

				right.appendChild(svg);
				right.createSpan({
					text: `${t('kpi_trend_lbl')} · ${trendDateField}`,
					cls: 'bc-kpi-v2-spark-lbl bc-mono',
				});
			}
		}
	}

	return res.missingCount;
}

/** 2. Custom Formula Widget v2 (Unified with KPI Metric v2 editorial card + trend sparkline) */
export function renderFormulaWidget(ctx: WidgetRenderContext): number {
	const { container, config, records, space, onDrillFilter } = ctx;
	const expr = config.formulaExpr ?? '';
	if (!expr.trim()) {
		container.createDiv({ text: t('empty_chart_data'), cls: 'bc-widget-empty' });
		return 0;
	}

	const stats = Aggregator.formulaStats(records, expr, Boolean(config.spreadDateRange));
	const agg = config.aggregation ?? 'sum';
	const val = agg === 'avg' ? stats.avg : agg === 'min' ? stats.min : agg === 'max' ? stats.max : stats.sum;
	const fmt = resolvePropertyFormat(space, config.field, config.numberFormat, config.unit);
	const displayVal = formatScaledNumber(val, fmt, { compact: true });

	const formulaAccent = config.accentColor ? 'var(--bc-accent)' : 'var(--bc-s4)';
	const card = container.createDiv('bc-kpi-v2');
	card.style.setProperty('--kpi-accent', formulaAccent);
	if (onDrillFilter) {
		card.classList.add('bc-clickable-surface');
		card.onclick = () => onDrillFilter('', null);
	}

	const left = card.createDiv('bc-kpi-v2-left');
	const numRow = left.createDiv('bc-kpi-v2-num-row');
	const valEl = numRow.createDiv({ text: displayVal, cls: 'bc-kpi-v2-val bc-display' });
	valEl.setAttribute('title', displayVal);

	const metaRow = left.createDiv('bc-kpi-v2-meta bc-mono');
	metaRow.createSpan({ text: `ƒ ${expr}`, cls: 'bc-formula-pill', attr: { title: expr } });
	metaRow.createSpan({ text: t('notes_count', { count: stats.count }) });

	bindChartTooltip(card, {
		title: config.title,
		value: displayVal,
		sub: `ƒ ${expr}`,
		hint: onDrillFilter ? t('chart_click_filter') : undefined,
	});

	const trendDateField = space.roles.primaryDate ?? space.roles.rangeStartDate;
	if (trendDateField && records.length > 1) {
		const series = Aggregator.activitySeries(
			records,
			trendDateField,
			'monthly',
			['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12'],
			{ targetYear: ctx.timeScope === 'library' ? undefined : ctx.year, formulas: space.formulas },
		);
		const vals = series.totals;
		const max = Math.max(...vals, 0);
		if (max > 0) {
			const right = card.createDiv('bc-kpi-v2-right');
			const doc = container.ownerDocument;
			const gradId = `bc-fspk-${Math.random().toString(36).slice(2, 8)}`;
			const svg = doc.createElementNS(SVG_NS, 'svg');
			svg.setAttribute('class', 'bc-kpi-v2-spark');
			svg.setAttribute('viewBox', '0 0 180 46');
			svg.setAttribute('preserveAspectRatio', 'none');

			const defs = doc.createElementNS(SVG_NS, 'defs');
			const grad = doc.createElementNS(SVG_NS, 'linearGradient');
			grad.setAttribute('id', gradId);
			grad.setAttribute('x1', '0');
			grad.setAttribute('y1', '0');
			grad.setAttribute('x2', '0');
			grad.setAttribute('y2', '1');
			const s1 = doc.createElementNS(SVG_NS, 'stop');
			s1.setAttribute('offset', '0%');
			s1.setAttribute('stop-color', formulaAccent);
			s1.setAttribute('stop-opacity', '0.30');
			const s2 = doc.createElementNS(SVG_NS, 'stop');
			s2.setAttribute('offset', '100%');
			s2.setAttribute('stop-color', formulaAccent);
			s2.setAttribute('stop-opacity', '0');
			grad.appendChild(s1);
			grad.appendChild(s2);
			defs.appendChild(grad);
			svg.appendChild(defs);

			const pts = vals.map((v, i) => [
				2 + (i / Math.max(1, vals.length - 1)) * 176,
				40 - (v / max) * 34,
			]);
			const lineD = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
			const areaD = `${lineD} L${pts[pts.length - 1][0].toFixed(1)},44 L${pts[0][0].toFixed(1)},44 Z`;

			const area = doc.createElementNS(SVG_NS, 'path');
			area.setAttribute('d', areaD);
			area.setAttribute('fill', `url(#${gradId})`);
			svg.appendChild(area);

			const path = doc.createElementNS(SVG_NS, 'path');
			path.setAttribute('d', lineD);
			path.setAttribute('fill', 'none');
			path.setAttribute('stroke', formulaAccent);
			path.setAttribute('stroke-width', '2');
			path.setAttribute('stroke-linecap', 'round');
			path.setAttribute('stroke-linejoin', 'round');
			path.setAttribute('vector-effect', 'non-scaling-stroke');
			svg.appendChild(path);

			const last = pts[pts.length - 1];
			const dot = doc.createElementNS(SVG_NS, 'circle');
			dot.setAttribute('cx', last[0].toFixed(1));
			dot.setAttribute('cy', last[1].toFixed(1));
			dot.setAttribute('r', '3');
			dot.setAttribute('fill', formulaAccent);
			svg.appendChild(dot);

			right.appendChild(svg);
			right.createSpan({
				text: `${t('kpi_trend_lbl')} · ${trendDateField}`,
				cls: 'bc-kpi-v2-spark-lbl bc-mono',
			});
		}
	}

	return stats.missingCount;
}

/** 3. Archival Progress Meter v2 (Multi-segment bar + accurate boolean/other/empty breakdown) */
export function renderProgressWidget(ctx: WidgetRenderContext): number {
	const { container, config, records, schema, space, onDrillFilter, onDrillRules } = ctx;
	if (!records.length) {
		container.createDiv({ text: t('empty_chart_data'), cls: 'bc-widget-empty' });
		return 0;
	}

	const fieldDesc = schema.find(p => p.key === config.field);
	const isBoolField = fieldDesc?.type === 'boolean';
	const targetRaw = (config.targetValue ?? 'true').trim() || 'true';
	const target = targetRaw.toLowerCase();
	let matched = 0;
	let empty = 0;

	for (const r of records) {
		const raw = FormulaEngine.getRecordValue(r, config.field, space.formulas);
		if (isValueEmpty(raw)) { empty++; continue; }
		const vals = Array.isArray(raw) ? raw.map(v => String(v).trim().toLowerCase()) : [String(raw).trim().toLowerCase()];
		if (vals.includes(target)) matched++;
	}
	const hasGoal = Boolean(config.goalTarget && config.goalTarget > 0);
	const denom = hasGoal ? config.goalTarget! : records.length;
	const other = Math.max(0, records.length - matched - empty);
	const pct = Math.min(100, Math.max(0, Math.round((matched / Math.max(1, denom)) * 100)));
	const libPct = Math.round((matched / records.length) * 100);
	const otherPct = Math.round((other / records.length) * 100);
	const emptyPct = Math.max(0, 100 - libPct - otherPct);

	const isBoolFalseTarget = isBoolField && target === 'false';
	const otherBoolVal = isBoolFalseTarget ? 'true' : 'false';
	const matchedLabel = isBoolField
		? (isBoolFalseTarget ? t('bool_false_label') : t('bool_true_label'))
		: targetRaw;
	const otherLabel = isBoolField
		? (isBoolFalseTarget ? t('bool_true_label') : t('bool_false_label'))
		: t('progress_other');

	const drillMatched = () => onDrillFilter?.(config.field, targetRaw, false, 'is');
	const drillOther = () => {
		if (isBoolField) {
			onDrillFilter?.(config.field, otherBoolVal, false, 'is');
			return;
		}
		if (onDrillRules) {
			onDrillRules({
				rules: [
					{ id: 'prg-not', property: config.field, operator: 'is_not', value: targetRaw },
					{ id: 'prg-ne', property: config.field, operator: 'not_empty', value: '' },
				],
				label: `${config.field} ≠ ${targetRaw}`,
			});
			return;
		}
		onDrillFilter?.(config.field, targetRaw, false, 'is_not');
	};
	const drillEmpty = () => onDrillFilter?.(config.field, null, true);

	const wrap = container.createDiv('bc-progress-v2');
	const heroWrap = wrap.createDiv('bc-progress-v2-hero');
	if (onDrillFilter) {
		heroWrap.classList.add('bc-clickable-surface');
		heroWrap.onclick = drillMatched;
	}
	const top = heroWrap.createDiv('bc-progress-v2-top');
	const valGroup = top.createDiv('bc-progress-v2-val-group');
	valGroup.createSpan({ text: `${pct}%`, cls: 'bc-progress-v2-pct bc-display' });
	valGroup.createSpan({ text: matchedLabel, cls: 'bc-progress-v2-tag bc-mono' });

	const subText = `${formatLocaleNumber(matched)} / ${formatLocaleNumber(denom)}`;
	top.createSpan({ text: subText, cls: 'bc-progress-v2-ratio bc-mono' });

	if (hasGoal) {
		renderGoalProgress({
			parent: heroWrap,
			currentVal: matched,
			goalTarget: config.goalTarget!,
			goalPeriod: config.goalPeriod,
			timeScope: ctx.timeScope,
			year: ctx.year,
			month: ctx.month,
			trackHeight: 8,
		});
	} else {
		// Multi-segment editorial progress track (matched + other + empty)
		const track = heroWrap.createDiv('bc-progress-v2-track');
		if (libPct > 0) {
			const segM = track.createDiv('bc-progress-v2-seg is-matched');
			segM.style.width = `${libPct}%`;
		}
		if (otherPct > 0) {
			const segO = track.createDiv('bc-progress-v2-seg is-other');
			segO.style.width = `${otherPct}%`;
		}
		if (emptyPct > 0 && empty > 0) {
			const segE = track.createDiv('bc-progress-v2-seg is-empty');
			segE.style.width = `${emptyPct}%`;
		}
	}

	bindChartTooltip(heroWrap, {
		title: config.title,
		value: `${pct}%`,
		sub: `${matchedLabel}: ${subText}`,
		hint: onDrillFilter ? t('chart_click_filter') : undefined,
	});

	if (shouldShowSummary(config)) {
		const summaryItems: SummaryStripItem[] = [
			{
				label: matchedLabel,
				value: formatLocaleNumber(matched),
				sub: `${libPct}%`,
				hue: 1,
				onClick: onDrillFilter ? drillMatched : undefined,
			},
			{
				label: otherLabel,
				value: formatLocaleNumber(other),
				sub: `${otherPct}%`,
				hue: 2,
				onClick: (onDrillFilter || onDrillRules) ? drillOther : undefined,
			},
		];
		if (empty > 0 || !isBoolField) {
			summaryItems.push({
				label: t('base_empty_group'),
				value: formatLocaleNumber(empty),
				sub: `${Math.round((empty / records.length) * 100)}%`,
				hue: 3 as const,
				onClick: onDrillFilter ? drillEmpty : undefined,
			});
		}
		renderWidgetSummaryStrip(wrap, summaryItems);
	}

	return 0;
}

/** 4. Stage Progression Funnel */
export function renderFunnelWidget(ctx: WidgetRenderContext): number {
	const { container, config, records, space, onDrillFilter } = ctx;
	const { stages, missingCount } = Aggregator.funnel(
		records,
		config.field,
		config.funnelStages,
		space.formulas,
	);
	if (!stages.length) {
		container.createDiv({ text: t('empty_chart_data'), cls: 'bc-widget-empty' });
		return missingCount;
	}

	const palette = ['--bc-ink-muted', '--bc-s2', '--bc-s3', '--bc-s4', '--bc-accent'];
	const style = config.chartStyle ?? 'bar-horizontal';
	const totalSt = stages.reduce((s, st) => s + st.count, 0);

	if (style === 'donut') {
		renderEditorialDonut({
			parent: container,
			totalText: formatNumberCompact(totalSt, 0),
			entries: stages
				.map((st, idx) => ({ st, idx }))
				.filter(({ st }) => st.count > 0)
				.map(({ st, idx }) => ({
					label: st.label,
					valueText: formatLocaleNumber(st.count),
					percent: st.percent,
					fraction: totalSt > 0 ? st.count / totalSt : 0,
					color: `var(${idx === stages.length - 1 ? '--bc-accent' : palette[idx % palette.length]})`,
					onClick: onDrillFilter ? () => onDrillFilter(config.field, st.label) : undefined,
				})),
		});
	} else if (style === 'bar-vertical') {
		const data: ChartDatum[] = stages.map((st, idx) => ({
			label: st.label,
			value: st.count,
			valueText: `${st.count} · ${st.percent}%`,
			color: `var(${idx === stages.length - 1 ? '--bc-accent' : palette[idx % palette.length]})`,
			isPeak: idx === stages.length - 1,
			onClick: onDrillFilter ? () => onDrillFilter(config.field, st.label) : undefined,
		}));
		renderVerticalBars(container, data);
	} else {
		const list = container.createDiv('bc-funnel-v2');
		stages.forEach((st, idx) => {
			const colorVar = idx === stages.length - 1 ? '--bc-accent' : palette[idx % palette.length];
			const row = list.createDiv('bc-funnel-step');
			row.style.setProperty('--st-c', `var(${colorVar})`);
			row.style.cursor = onDrillFilter ? 'pointer' : 'default';
			if (onDrillFilter) row.onclick = () => onDrillFilter(config.field, st.label);

			const head = row.createDiv('bc-funnel-head');
			const lblSpan = head.createSpan({ text: st.label, cls: 'bc-funnel-lbl' });
			lblSpan.setAttribute('title', st.label);
			head.createSpan({
				text: `${formatLocaleNumber(st.count)} · ${st.percent}%`,
				cls: 'bc-funnel-badge bc-mono',
			});

			const bg = row.createDiv('bc-funnel-bar');
			const fill = bg.createDiv('bc-funnel-fill');
			fill.style.width = `${Math.max(4, st.percent)}%`;
			fill.style.background = `var(${colorVar})`;

			bindChartTooltip(row, {
				title: st.label,
				value: formatLocaleNumber(st.count),
				sub: `${st.percent}%`,
				hint: onDrillFilter ? t('chart_click_filter') : undefined,
			});
		});
	}

	if (shouldShowSummary(config)) {
		const topSt = [...stages].sort((a, b) => b.count - a.count)[0];
		renderWidgetSummaryStrip(container, [
			{ label: t('stat_total'), value: formatLocaleNumber(totalSt), hue: 1 },
			{ label: t('sum_top'), value: topSt?.label ?? '—', sub: topSt ? `${topSt.count} (${topSt.percent}%)` : undefined, hue: 2 },
			{ label: t('sum_stages'), value: String(stages.length), hue: 3 },
		]);
	}

	return missingCount;
}

/** 5. Top-N Ranking List (H-Bar · V-Bar · Donut · Pills — Numeric, Formula, OR Categorical Frequency) */
export function renderRankingWidget(ctx: WidgetRenderContext): number {
	const { container, config, records, schema, space, onDrillFilter, onOpenRecord } = ctx;
	const propDesc = schema.find(p => p.key === config.field);
	const isCategorical = propDesc ? (propDesc.type === 'text' || propDesc.type === 'list') : false;

	const { items, allItems, missingCount } = Aggregator.ranking(records, config.field, {
		topN: config.topN ?? 7,
		ascending: config.sortAscending ?? false,
		formulaExpr: config.aggregation === 'formula' ? config.formulaExpr : undefined,
		isCategorical,
		formulas: space.formulas,
	});

	if (!items.length) {
		container.createDiv({ text: t('empty_chart_data'), cls: 'bc-widget-empty' });
		return missingCount;
	}

	const fmt = isCategorical ? undefined : resolvePropertyFormat(space, config.field, config.numberFormat, config.unit);
	const suffix = !fmt && config.unit ? (config.unit.length <= 2 ? config.unit : ` ${config.unit}`) : '';
	const fmtV = (v: number) => fmt ? formatScaledNumber(v, fmt, { compact: true }) : `${formatNumberCompact(v, 1)}${suffix}`;
	const style = config.chartStyle ?? 'bar-horizontal';
	const sumVal = items.reduce((s, i) => s + i.value, 0);

	if (style === 'spotlight') {
		const top1 = items[0];
		const runners = items.slice(1, 5);
		const spotWrap = container.createDiv('bc-spot-widget');
		const hero = spotWrap.createDiv('bc-spot-hero');
		const coverSrc = top1.filePath && ctx.resolveCover ? ctx.resolveCover(top1.filePath) : null;
		if (coverSrc) {
			const bg = hero.createEl('img', { cls: 'bc-spot-bg', attr: { src: coverSrc, alt: '' } });
			bg.decoding = 'async';
		}
		hero.createDiv('bc-spot-scrim');
		const topRow = hero.createDiv('bc-spot-top');
		const poster = topRow.createDiv('bc-spot-poster');
		if (coverSrc) {
			const img = poster.createEl('img', { attr: { src: coverSrc, alt: top1.label, loading: 'lazy' } });
			img.decoding = 'async';
		} else {
			poster.createSpan({ text: top1.label.slice(0, 2).toUpperCase(), cls: 'bc-display' });
		}
		const info = topRow.createDiv('bc-spot-info');
		info.createDiv({ text: '#1', cls: 'bc-spot-rank bc-mono' });
		info.createDiv({ text: top1.label, cls: 'bc-spot-name', attr: { title: top1.label } });
		const pct = sumVal > 0 && isCategorical ? ` · ${Math.round((top1.value / sumVal) * 100)}%` : '';
		info.createDiv({ text: `${fmtV(top1.value)}${pct}`, cls: 'bc-spot-val bc-mono' });

		if ((top1.filePath && onOpenRecord) || onDrillFilter) {
			hero.classList.add('bc-clickable');
			hero.onclick = () => {
				if (top1.filePath && onOpenRecord) onOpenRecord(top1.filePath);
				else if (onDrillFilter) onDrillFilter(config.field, top1.label);
			};
		}

		if (runners.length) {
			const runRow = spotWrap.createDiv('bc-spot-runners');
			runners.forEach((item, idx) => {
				const cell = runRow.createEl('button', { type: 'button', cls: 'bc-spot-runner' });
				cell.createSpan({ text: `#${idx + 2}`, cls: 'bc-spot-rnum bc-mono' });
				cell.createDiv({ text: item.label, cls: 'bc-spot-rname', attr: { title: item.label } });
				cell.createDiv({ text: fmtV(item.value), cls: 'bc-spot-rval bc-mono' });
				if ((item.filePath && onOpenRecord) || onDrillFilter) {
					cell.onclick = () => {
						if (item.filePath && onOpenRecord) onOpenRecord(item.filePath);
						else if (onDrillFilter) onDrillFilter(config.field, item.label);
					};
				} else {
					cell.disabled = true;
				}
			});
		}
	} else if (style === 'donut') {
		const positive = items.filter(i => i.value > 0);
		const posTotal = positive.reduce((s, i) => s + i.value, 0) || 1;
		renderEditorialDonut({
			parent: container,
			totalText: fmtV(sumVal),
			entries: positive.map((item, idx) => {
				const frac = item.value / posTotal;
				const canOpen = Boolean(item.filePath && onOpenRecord);
				const canDrill = Boolean(onDrillFilter);
				return {
					label: item.label,
					valueText: fmtV(item.value),
					percent: Math.round(frac * 100),
					fraction: frac,
					color: `var(${SERIES_VARS[idx % SERIES_VARS.length]})`,
					tooltipHint: canOpen ? t('inspect_action') : (canDrill ? t('chart_click_filter') : undefined),
					onClick: (canOpen || canDrill)
						? () => {
							if (item.filePath && onOpenRecord) onOpenRecord(item.filePath);
							else if (onDrillFilter) onDrillFilter(config.field, item.label);
						}
						: undefined,
				};
			}),
		});
	} else {
		const data: ChartDatum[] = items.map((item, idx) => {
			const pct = sumVal > 0 && isCategorical ? `${Math.round((item.value / sumVal) * 100)}%` : undefined;
			const canOpen = Boolean(item.filePath && onOpenRecord);
			const canDrill = Boolean(onDrillFilter);
			return {
				label: item.label,
				value: item.value,
				valueText: fmtV(item.value),
				sub: pct,
				hint: canOpen ? t('inspect_action') : (canDrill ? t('chart_click_filter') : undefined),
				rankPrefix: String(idx + 1).padStart(2, '0'),
				color: idx === 0 ? 'var(--bc-accent)' : 'var(--bc-s2)',
				isPeak: idx === 0,
				onClick: (canOpen || canDrill)
					? () => {
						if (item.filePath && onOpenRecord) onOpenRecord(item.filePath);
						else if (onDrillFilter) onDrillFilter(config.field, item.label);
					}
					: undefined,
			};
		});

		if (style === 'bar-vertical') {
			renderVerticalBars(container, data);
		} else if (style === 'pills') {
			renderPillCloud(container, data);
		} else {
			// Editorial Ranked List v2 with #1-#3 accented rank badges
			const maxVal = Math.max(...items.map(i => Math.abs(i.value)), 1);
			const list = container.createDiv('bc-rank-list bc-scroll');
			items.forEach((item, idx) => {
				const canOpen = Boolean(item.filePath && onOpenRecord);
				const canDrill = Boolean(onDrillFilter);
				const row = list.createDiv('bc-rank-item');
				if (canOpen || canDrill) {
					row.onclick = () => {
						if (item.filePath && onOpenRecord) onOpenRecord(item.filePath);
						else if (onDrillFilter) onDrillFilter(config.field, item.label);
					};
				} else {
					row.classList.add('bc-cursor-default');
				}

				const badgeCls = idx === 0 ? 'top1' : idx === 1 ? 'top2' : idx === 2 ? 'top3' : '';
				row.createSpan({ text: String(idx + 1), cls: `bc-rank-num bc-mono${badgeCls ? ` ${badgeCls}` : ''}` });

				const main = row.createDiv('bc-rank-main');
				const top = main.createDiv('bc-rank-top');
				const lbl = top.createSpan({ text: item.label, cls: 'bc-rank-lbl' });
				lbl.setAttribute('title', item.label);
				const pct = sumVal > 0 && isCategorical ? ` · ${Math.round((item.value / sumVal) * 100)}%` : '';
				top.createSpan({ text: `${fmtV(item.value)}${pct}`, cls: 'bc-rank-val bc-mono' });

				const track = main.createDiv('bc-rank-track');
				const fill = track.createDiv('bc-rank-fill');
				fill.style.width = `${Math.max(4, Math.round((Math.abs(item.value) / maxVal) * 100))}%`;
				fill.style.background = `var(${SERIES_VARS[idx % SERIES_VARS.length]})`;

				bindChartTooltip(row, {
					title: item.label,
					value: fmtV(item.value),
					sub: sumVal > 0 && isCategorical ? `${Math.round((item.value / sumVal) * 100)}%` : undefined,
					hint: canOpen ? t('inspect_action') : (canDrill ? t('chart_click_filter') : undefined),
				});
			});
		}
	}

	if (shouldShowSummary(config)) {
		const avgVal = sumVal / Math.max(1, items.length);
		renderWidgetSummaryStrip(container, [
			{ label: t('sum_top'), value: items[0].label, sub: fmtV(items[0].value), hue: 1 },
			{ label: t('stat_total'), value: fmtV(sumVal), hue: 2 },
			{ label: t('stat_avg'), value: fmtV(avgVal), hue: 3 },
		]);
	}

	const hiddenCount = allItems.length - items.length;
	if (hiddenCount > 0 && ctx.studioRoot && (onOpenRecord || onDrillFilter)) {
		const allTotal = allItems.reduce((s, i) => s + Math.abs(i.value), 0) || 1;
		const pathByLabel = new Map<string, string>();
		const dirEntries = allItems.map(i => {
			if (i.filePath && !pathByLabel.has(i.label)) pathByLabel.set(i.label, i.filePath);
			return {
				label: i.label,
				value: i.value,
				percent: Math.round((Math.abs(i.value) / allTotal) * 100),
			};
		});
		const rail = container.querySelector<HTMLElement>(':scope > .bc-widget-footer-rail')
			?? container.createDiv('bc-widget-footer-rail');
		const moreBtn = rail.createEl('button', {
			type: 'button',
			cls: 'bc-footer-action bc-footer-viewall bc-mono',
			attr: { title: `${t('dir_view_all')} — ${t('dir_more_count', { count: hiddenCount, total: allItems.length })}` },
		});
		moreBtn.createSpan({ text: t('dir_more_compact', { count: hiddenCount }) });
		createIcon(moreBtn, 'arrow-up-right', 11);
		moreBtn.onclick = (e) => {
			e.stopPropagation();
			openCategoryDirectoryModal({
				studioRoot: ctx.studioRoot!,
				title: config.title,
				field: config.field,
				entries: dirEntries,
				onSelectValue: (val) => {
					const fp = pathByLabel.get(val);
					if (fp && onOpenRecord) onOpenRecord(fp);
					else onDrillFilter?.(config.field, val);
				},
			});
		};
	}

	return missingCount;
}
