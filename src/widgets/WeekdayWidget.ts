import { Aggregator } from '../core/Aggregator';
import { bindChartTooltip } from '../ui/primitives';
import { formatLocaleNumber, t, tList } from '../i18n';
import type { WidgetRenderContext } from './MetricWidgets';
import { renderWidgetSummaryStrip, shouldShowSummary } from './SummaryStrip';
import { intensityBarColor, renderHorizontalBars, type ChartDatum } from './ChartPrimitives';
import { renderEditorialDonut } from './EditorialDonut';

const STACK_VARS = ['--bc-s2', '--bc-s3', '--bc-s4', '--bc-s5', '--bc-s1'] as const;

/** 11. Weekday Pattern (Mon–Sun) + Optional Stack By toggle */
export function renderWeekdayWidget(ctx: WidgetRenderContext): number {
	const { container, config, records, schema, space, onDrillFilter, onDrillRules, onUpdateConfig } = ctx;
	const dayLabels = tList('days_short');
	const data = Aggregator.weekdaySeries(records, config.field, dayLabels, {
		stackByField: config.stackByField,
		formulas: space.formulas,
	});

	const stackableProps = schema
		.filter(p => p.kind === 'note' && (p.type === 'text' || p.type === 'boolean'))
		.map(p => p.key);

	if (stackableProps.length > 0) {
		const tools = container.createDiv('bc-widget-subtools');
		const hint = tools.createSpan({
			text: config.stackByField ? `${t('stat_peak')}: ${data.peakLabel}` : `${t('stat_total')}: ${data.total}`,
			cls: 'bc-mono',
		});
		hint.classList.add('bc-u-faint-xs');

		const stackBtn = tools.createEl('button', {
			type: 'button',
			text: config.stackByField ? t('stack_by', { field: config.stackByField }) : t('stack_off'),
			cls: 'bc-span-chip',
		});
		stackBtn.dataset.active = String(Boolean(config.stackByField));
		stackBtn.onclick = async (e) => {
			e.stopPropagation();
			const cycle = ['', ...stackableProps.slice(0, 4)];
			const next = cycle[(cycle.indexOf(config.stackByField ?? '') + 1) % cycle.length];
			config.stackByField = next || undefined;
			await onUpdateConfig?.();
		};
	}

	if (data.total === 0) {
		container.createDiv({ text: t('empty_chart_data'), cls: 'bc-widget-empty' });
		return data.missingCount;
	}

	const max = Math.max(...data.totals, 1);
	const wkStyle = config.chartStyle ?? 'bar-vertical';
	const canDrill = Boolean(onDrillRules || onDrillFilter);

	const triggerDayDrill = (dayIdx: number, lbl: string) => {
		if (onDrillRules) {
			onDrillRules({
				rules: [{ id: 'wk-day', property: config.field, operator: 'weekday', value: String(dayIdx) }],
				label: `${config.field}: ${lbl}`,
			});
		} else if (onDrillFilter) {
			onDrillFilter(config.field, String(dayIdx), false, 'weekday');
		}
	};

	if ((wkStyle === 'bar-horizontal' || wkStyle === 'donut') && data.stacks.length === 0) {
		if (wkStyle === 'donut') {
			const positiveDays = data.labels
				.map((lbl, i) => ({ lbl, i, total: data.totals[i] }))
				.filter(d => d.total > 0);
			renderEditorialDonut({
				parent: container,
				totalText: formatLocaleNumber(data.total),
				entries: positiveDays.map(({ lbl, i, total }) => {
					const pct = data.total > 0 ? Math.round((total / data.total) * 100) : 0;
					return {
						label: lbl,
						valueText: formatLocaleNumber(total),
						percent: pct,
						fraction: data.total > 0 ? total / data.total : 0,
						color: `var(${STACK_VARS[i % STACK_VARS.length]})`,
						onClick: canDrill ? () => triggerDayDrill(i, lbl) : undefined,
					};
				}),
			});
		} else {
			const items: ChartDatum[] = data.labels.map((lbl, i) => {
				const total = data.totals[i];
				const pct = data.total > 0 ? Math.round((total / data.total) * 100) : 0;
				return {
					label: lbl,
					value: total,
					valueText: `${total} · ${pct}%`,
					color: intensityBarColor(total, max),
					isPeak: total === max,
					onClick: canDrill ? () => triggerDayDrill(i, lbl) : undefined,
				};
			});
			renderHorizontalBars(container, items);
		}
	} else {
		const bars = container.createDiv('bc-hist-bars');

		data.labels.forEach((lbl, i) => {
			const col = bars.createDiv('bc-hist-col');
			const total = data.totals[i];

			const stackWrap = col.createDiv();
			stackWrap.classList.add('bc-s-238');

			if (data.stacks.length > 0) {
				col.classList.add('bc-cursor-default');
				data.stacks.forEach((st, sIdx) => {
					const sv = st.values[i] ?? 0;
					if (sv <= 0) return;
					const seg = stackWrap.createDiv('bc-wk-seg');
					seg.classList.add('bc-w-full');
					seg.style.height = `${Math.max(4, Math.round((sv / max) * 100))}%`;
					seg.style.background = `var(${STACK_VARS[sIdx % STACK_VARS.length]})`;
					seg.style.cursor = canDrill ? 'pointer' : 'default';
					if (onDrillRules && config.stackByField) {
						seg.onclick = () => onDrillRules({
							rules: [
								{ id: 'wk-day', property: config.field, operator: 'weekday', value: String(i) },
								{ id: 'wk-stack', property: config.stackByField!, operator: 'is', value: st.key },
							],
							label: `${lbl} · ${st.key}`,
						});
					} else if (onDrillFilter && config.stackByField) {
						seg.onclick = () => onDrillFilter(config.stackByField!, st.key);
					}
					const pct = total > 0 ? Math.round((sv / total) * 100) : 0;
					bindChartTooltip(seg, {
						title: `${lbl} · ${st.key}`,
						value: formatLocaleNumber(sv),
						sub: `${pct}%`,
						hint: canDrill ? t('chart_click_filter') : undefined,
					});
				});
			} else {
				const canClickDay = total > 0 && canDrill;
				col.style.cursor = canClickDay ? 'pointer' : 'default';
				if (total > 0) {
					const bar = stackWrap.createDiv('bc-hist-bar');
					bar.style.height = `${Math.max(5, Math.round((total / max) * 100))}%`;
					bar.style.background = intensityBarColor(total, max);
					if (canClickDay) {
						col.onclick = () => triggerDayDrill(i, lbl);
					}
				}
				const pct = data.total > 0 ? Math.round((total / data.total) * 100) : 0;
				bindChartTooltip(col, {
					title: lbl,
					value: formatLocaleNumber(total),
					sub: `${pct}%`,
					hint: canClickDay ? t('chart_click_filter') : undefined,
				});
			}

			const textEl = col.createSpan({ text: lbl.slice(0, 2), cls: 'bc-mono' });
			textEl.classList.add('bc-u-faint-xs');
		});
	}

	if (shouldShowSummary(config)) {
		const activeDays = data.totals.filter(v => v > 0).length;
		renderWidgetSummaryStrip(container, [
			{ label: t('stat_total'), value: formatLocaleNumber(data.total), hue: 1 },
			{ label: t('stat_peak'), value: data.peakLabel || '—', sub: String(data.peakValue), hue: 2 },
			{
				label: t('stat_avg'),
				value: formatLocaleNumber(data.total / Math.max(1, activeDays), {
					minimumFractionDigits: 1,
					maximumFractionDigits: 1,
				}),
				hue: 3,
			},
		]);
	}

	return data.missingCount;
}
