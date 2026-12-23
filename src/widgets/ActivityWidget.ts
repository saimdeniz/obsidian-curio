import type { ActivityMeasureMode, ActivityResolution, FilterRule } from '../types';
import { Aggregator, isoWeekDateRange } from '../core/Aggregator';
import { extractDate, formatNumberCompact, getISOWeek } from '../core/DateUtils';
import { FormulaEngine } from '../core/FormulaEngine';
import { formatScaledNumber, resolvePropertyFormat } from '../core/NumberFormat';
import { bindChartTooltip } from '../ui/primitives';
import { formatLocaleNumber, t, tList } from '../i18n';
import type { WidgetRenderContext } from './MetricWidgets';
import { intensityBarColor } from './ChartPrimitives';
import { renderWidgetSummaryStrip, shouldShowSummary } from './SummaryStrip';

const SVG_NS = 'http://www.w3.org/2000/svg';
const STACK_VARS = ['--bc-s2', '--bc-s3', '--bc-s4', '--bc-s5', '--bc-s1'] as const;

interface TrackedAreaObserver {
	host: HTMLElement;
	container: HTMLElement;
	ro: ResizeObserver;
}

const activeAreaObservers = new WeakMap<HTMLElement, ResizeObserver>();
const trackedAreaObservers = new Set<TrackedAreaObserver>();

function cleanupAreaObservers(currentContainer: HTMLElement): void {
	const prev = activeAreaObservers.get(currentContainer);
	if (prev) {
		prev.disconnect();
		activeAreaObservers.delete(currentContainer);
	}
	for (const entry of trackedAreaObservers) {
		if (entry.container === currentContainer || !entry.host.isConnected) {
			entry.ro.disconnect();
			trackedAreaObservers.delete(entry);
		}
	}
}

/** Disconnects all tracked Activity Area ResizeObservers (call on Studio leaf close). */
export function cleanupActivityObservers(): void {
	for (const entry of trackedAreaObservers) {
		entry.ro.disconnect();
		trackedAreaObservers.delete(entry);
	}
}

/** 10. Activity Timeline (Monthly / Weekly / Yearly, Bar or Area, Count/Avg/Sum Y-axis, optional Stack By + summary strip) */
export function renderActivityWidget(ctx: WidgetRenderContext): number {
	const { container, config, records, schema, space, year, timeScope, onDrillFilter, onDrillRules, onUpdateConfig } = ctx;
	cleanupAreaObservers(container);
	const fieldDesc = schema.find(p => p.key === config.field);
	const isNumericYearField = fieldDesc?.type === 'number';
	const sameAsPrimaryDate = Boolean(space.roles.primaryDate && space.roles.primaryDate === config.field);
	const hideYearly = !isNumericYearField && timeScope !== 'library' && sameAsPrimaryDate;
	const resolutions: ActivityResolution[] = isNumericYearField
		? ['yearly']
		: hideYearly
		? ['monthly', 'weekly']
		: ['monthly', 'weekly', 'yearly'];
	const rawRes: ActivityResolution = config.resolution ?? (isNumericYearField ? 'yearly' : 'monthly');
	const res: ActivityResolution = resolutions.includes(rawRes) ? rawRes : resolutions[0];
	const style = config.activityStyle ?? 'bar';

	const rawMeasure = config.activityMeasure ?? 'count';
	const measure: ActivityMeasureMode = (rawMeasure === 'avg' || rawMeasure === 'sum') && config.activityMeasureField
		? rawMeasure
		: 'count';
	const measureField = measure === 'count' ? undefined : config.activityMeasureField;
	const propFmt = measure !== 'count' && measureField
		? resolvePropertyFormat(space, measureField, config.numberFormat, config.unit)
		: undefined;

	const formatValue = (v: number, compact = false): string => {
		if (measure === 'count') return formatLocaleNumber(v);
		if (propFmt) return formatScaledNumber(v, propFmt, { compact });
		return formatNumberCompact(v, measure === 'avg' ? 2 : 1);
	};

	const formatAxisValue = (v: number): string => {
		if (v === 0) return '0';
		if (measure === 'count') return formatNumberCompact(Math.round(v), 0);
		if (propFmt) return formatScaledNumber(v, propFmt, { compact: true });
		return formatNumberCompact(v, Math.abs(v) >= 100 ? 0 : 1);
	};

	const data = Aggregator.activitySeries(
		records,
		config.field,
		res,
		tList('months_short'),
		{
			targetYear: timeScope === 'library' ? undefined : (sameAsPrimaryDate ? year : undefined),
			stackByField: measure === 'avg' ? undefined : config.stackByField,
			formulas: space.formulas,
			measureMode: measure,
			measureField,
		},
	);

	// Sub-toolbar: resolution switch + measure badge + style switch
	const tools = container.createDiv('bc-widget-subtools');
	const resWrap = tools.createDiv('bc-act-subtools-left');

	for (const r of resolutions) {
		const btn = resWrap.createEl('button', {
			type: 'button',
			text: t(`res_${r}`),
			cls: 'bc-span-chip',
		});
		btn.dataset.active = String(res === r);
		btn.onclick = async (e) => {
			e.stopPropagation();
			config.resolution = r;
			await onUpdateConfig?.();
		};
	}

	if (measure !== 'count' && measureField) {
		const prefix = measure === 'avg' ? t('stat_avg') : t('agg_sum');
		resWrap.createSpan({
			text: `${prefix}(${measureField})`,
			cls: 'bc-act-measure-tag bc-mono',
			attr: { title: `${measure === 'avg' ? t('wb_measure_avg') : t('wb_measure_sum')} · ${measureField}` },
		});
	}

	const styleBtn = tools.createEl('button', {
		type: 'button',
		text: style === 'area' ? t('chart_area') : t('chart_bar'),
		cls: 'bc-span-chip',
	});
	styleBtn.onclick = async (e) => {
		e.stopPropagation();
		config.activityStyle = style === 'area' ? 'bar' : 'area';
		await onUpdateConfig?.();
	};

	const hasAnyRecords = (data.recordCount ?? data.total) > 0;
	if (!hasAnyRecords || data.labels.length === 0) {
		container.createDiv({ text: t('empty_chart_data'), cls: 'bc-widget-empty' });
		return data.missingCount;
	}

	let maxRaw = 0;
	for (const v of data.totals) {
		if (v > maxRaw) maxRaw = v;
	}

	const max = maxRaw > 0 ? maxRaw : 1;
	const count = data.labels.length;
	const canDrill = Boolean(onDrillFilter || onDrillRules);

	const resolveWeeklyRange = (weekIndex0: number): { start: string; end: string } | null => {
		const wk = weekIndex0 + 1;
		if (timeScope !== 'library') {
			return isoWeekDateRange(year, wk);
		}
		// All-Time scope: pick the most recent year that has data in this ISO week
		let bestYear = -1;
		for (const r of records) {
			const d = extractDate(FormulaEngine.getRecordValue(r, config.field, space.formulas));
			if (!d) continue;
			if (getISOWeek(d) === wk && d.getUTCFullYear() > bestYear) {
				bestYear = d.getUTCFullYear();
			}
		}
		return bestYear > 0 ? isoWeekDateRange(bestYear, wk) : null;
	};

	const triggerBucketDrill = (idx: number, stackKey?: string) => {
		if (res === 'weekly') {
			const range = resolveWeeklyRange(idx);
			if (range && onDrillRules) {
				const rules: FilterRule[] = [
					{ id: 'act-wk-s', property: config.field, operator: 'gte', value: range.start },
					{ id: 'act-wk-e', property: config.field, operator: 'lte', value: range.end },
				];
				if (stackKey && config.stackByField) {
					rules.push({ id: 'act-stack', property: config.stackByField, operator: 'is', value: stackKey });
				}
				onDrillRules({
					rules,
					label: stackKey ? `${data.labels[idx]} (${range.start}–${range.end}) · ${stackKey}` : `${data.labels[idx]} (${range.start} – ${range.end})`,
				});
				return;
			}
		}

		const dateToken = res === 'yearly'
			? data.labels[idx]
			: res === 'monthly'
			? (timeScope !== 'library' ? `${year}-${String(idx + 1).padStart(2, '0')}` : `-${String(idx + 1).padStart(2, '0')}-`)
			: null;
		const fieldOp = isNumericYearField && res === 'yearly' ? 'is' : 'contains';

		if (stackKey && config.stackByField && onDrillRules && dateToken) {
			onDrillRules({
				rules: [
					{ id: 'act-date', property: config.field, operator: fieldOp, value: dateToken },
					{ id: 'act-stack', property: config.stackByField, operator: 'is', value: stackKey },
				],
				label: `${data.labels[idx]} · ${stackKey}`,
			});
			return;
		}
		if (stackKey && config.stackByField && onDrillFilter) {
			onDrillFilter(config.stackByField, stackKey);
			return;
		}
		if (dateToken && onDrillFilter) {
			onDrillFilter(config.field, dateToken, false, fieldOp);
		} else if (onDrillFilter) {
			onDrillFilter(config.field, '', false, 'not_empty');
		}
	};

	if (style === 'bar' && data.stacks.length > 0) {
		const legend = container.createDiv('bc-xact-legend');
		data.stacks.forEach((st, sIdx) => {
			const pill = legend.createEl('button', { type: 'button', cls: 'bc-xact-pill bc-mono' });
			const sw = pill.createSpan('bc-xmix-dot');
			sw.style.background = `var(${STACK_VARS[sIdx % STACK_VARS.length]})`;
			pill.createSpan({ text: st.key, cls: 'bc-xact-pill-name' });
			const stackTotal = st.values.reduce((acc, n) => acc + n, 0);
			pill.createSpan({ text: formatValue(stackTotal, true), cls: 'bc-xact-pill-cnt' });
			if (config.stackByField && onDrillFilter) {
				pill.onclick = (e) => {
					e.stopPropagation();
					onDrillFilter(config.stackByField!, st.key);
				};
			} else {
				pill.classList.add('bc-u-cursor-default');
			}
		});
	}

	const midTickVal = measure === 'count' ? Math.round(max / 2) : max / 2;

	if (style === 'area') {
		const doc = container.ownerDocument;
		const win = doc.defaultView ?? window;
		const areaHost = container.createDiv('bc-act-area-host');
		const H = 156;
		const topTickLabel = formatAxisValue(max);
		const midTickLabel = formatAxisValue(midTickVal);
		const yLabelChars = Math.max(topTickLabel.length, midTickLabel.length, 1);
		const padL = Math.max(30, Math.round(yLabelChars * 6.8 + 12));
		const padR = 12;
		const padT = 10;
		const padB = 22;
		const ph = H - padT - padB;

		const drawAreaSvg = (widthPx: number) => {
			areaHost.empty();
			const W = Math.max(440, Math.round(widthPx));
			const pw = W - padL - padR;
			const step = pw / Math.max(1, count);
			const maxLabels = Math.max(4, Math.floor(pw / 44));
			const areaStride = count > maxLabels ? Math.ceil(count / maxLabels) : 1;

			const svg = doc.createElementNS(SVG_NS, 'svg');
			svg.setAttribute('class', 'bc-svg-chart');
			svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
			svg.classList.add('bc-w-full');
			svg.style.height = `${H}px`;

			const tickLabels = [topTickLabel, midTickLabel, '0'];
			for (let g = 0; g <= 2; g++) {
				const y = padT + (g / 2) * ph;
				const line = doc.createElementNS(SVG_NS, 'line');
				line.setAttribute('x1', String(padL));
				line.setAttribute('y1', y.toFixed(1));
				line.setAttribute('x2', String(W - padR));
				line.setAttribute('y2', y.toFixed(1));
				line.setAttribute('stroke', 'var(--bc-border)');
				svg.appendChild(line);

				const lbl = doc.createElementNS(SVG_NS, 'text');
				lbl.setAttribute('x', String(padL - 6));
				lbl.setAttribute('y', (y + 3.5).toFixed(1));
				lbl.setAttribute('text-anchor', 'end');
				lbl.setAttribute('fill', 'var(--bc-ink-faint)');
				lbl.setAttribute('font-size', '10.5');
				lbl.setAttribute('font-family', 'var(--bc-font-mono)');
				lbl.textContent = tickLabels[g];
				svg.appendChild(lbl);
			}

			const pts = data.totals.map((v, i) => [
				padL + i * step + step / 2,
				padT + ph - (Math.max(0, v) / max) * ph,
			]);
			if (pts.length > 1) {
				const lineD = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
				const areaD = `${lineD} L${pts[pts.length - 1][0].toFixed(1)},${(padT + ph).toFixed(1)} L${pts[0][0].toFixed(1)},${(padT + ph).toFixed(1)} Z`;

				const area = doc.createElementNS(SVG_NS, 'path');
				area.setAttribute('d', areaD);
				area.setAttribute('fill', 'var(--bc-accent-soft)');
				svg.appendChild(area);

				const path = doc.createElementNS(SVG_NS, 'path');
				path.setAttribute('d', lineD);
				path.setAttribute('fill', 'none');
				path.setAttribute('stroke', 'var(--bc-accent)');
				path.setAttribute('stroke-width', '2');
				svg.appendChild(path);
			}

			pts.forEach((p, i) => {
				const bucketCnt = data.counts?.[i] ?? (data.totals[i] > 0 ? 1 : 0);
				if (data.totals[i] > 0 || (measure !== 'count' && bucketCnt > 0)) {
					const dot = doc.createElementNS(SVG_NS, 'circle');
					dot.setAttribute('class', 'bc-act-dot');
					dot.setAttribute('cx', p[0].toFixed(1));
					dot.setAttribute('cy', p[1].toFixed(1));
					dot.setAttribute('r', '4');
					dot.setAttribute('fill', 'var(--bc-accent)');
					dot.style.cursor = canDrill ? 'pointer' : 'default';
					if (canDrill) {
						dot.addEventListener('click', () => triggerBucketDrill(i));
					}
					bindChartTooltip(dot, {
						title: data.labels[i],
						value: formatValue(data.totals[i]),
						sub: measure !== 'count' && bucketCnt > 0 ? t('notes_count', { count: bucketCnt }) : undefined,
						hint: canDrill ? t('chart_click_filter') : undefined,
					});
					svg.appendChild(dot);
				}
				if (i % areaStride === 0) {
					const tx = doc.createElementNS(SVG_NS, 'text');
					tx.setAttribute('x', p[0].toFixed(1));
					tx.setAttribute('y', String(H - 5));
					tx.setAttribute('text-anchor', 'middle');
					tx.setAttribute('fill', 'var(--bc-ink-muted)');
					tx.setAttribute('font-size', '10.5');
					tx.setAttribute('font-family', 'var(--bc-font-mono)');
					tx.textContent = data.labels[i];
					svg.appendChild(tx);
				}
			});

			areaHost.appendChild(svg);
		};

		const initialW = areaHost.clientWidth || (config.span >= 12 ? 960 : config.span >= 8 ? 680 : 480);
		let lastW = Math.round(initialW);
		drawAreaSvg(lastW);

		const RO = win.ResizeObserver ?? (typeof ResizeObserver !== 'undefined' ? ResizeObserver : undefined);
		if (RO) {
			let entry: TrackedAreaObserver | null = null;
			const ro = new RO(() => {
				if (!areaHost.isConnected) {
					ro.disconnect();
					if (activeAreaObservers.get(container) === ro) activeAreaObservers.delete(container);
					if (entry) trackedAreaObservers.delete(entry);
					return;
				}
				const nextW = Math.round(areaHost.clientWidth);
				if (nextW > 0 && Math.abs(nextW - lastW) > 12) {
					lastW = nextW;
					drawAreaSvg(nextW);
				}
			});
			entry = { host: areaHost, container, ro };
			activeAreaObservers.set(container, ro);
			trackedAreaObservers.add(entry);
			ro.observe(areaHost);
		}
	} else {
		const host = container.createDiv('bc-act-host');
		const plot = host.createDiv('bc-act-plot');

		const yAxis = plot.createDiv('bc-act-yaxis bc-mono');
		yAxis.createSpan({ text: formatAxisValue(max) });
		yAxis.createSpan({ text: formatAxisValue(midTickVal) });
		yAxis.createSpan({ text: '0' });

		const canvas = plot.createDiv('bc-act-canvas');
		const gridlines = canvas.createDiv('bc-act-gridlines');
		for (let g = 0; g < 3; g++) {
			gridlines.createDiv('bc-act-gridline');
		}

		const gridCols = `repeat(${Math.max(1, count)}, minmax(0, 1fr))`;
		const barsEl = canvas.createDiv('bc-act-bars');
		barsEl.style.gridTemplateColumns = gridCols;
		if (count > 36) barsEl.classList.add('bc-gap-2');
		else if (count > 20) barsEl.classList.add('bc-gap-3');

		data.totals.forEach((v, i) => {
			const colBtn = barsEl.createEl('button', { type: 'button', cls: 'bc-act-col' });
			colBtn.disabled = v <= 0;
			if (v <= 0) return;

			const barTotal = data.stacks.length > 0
				? data.stacks.reduce((acc, st) => acc + Math.max(0, st.values[i] ?? 0), 0)
				: v;
			if (barTotal <= 0) {
				colBtn.disabled = true;
				return;
			}

			const pct = Math.min(100, Math.max(3, (barTotal / max) * 100));
			const stackEl = colBtn.createDiv('bc-act-bar-stack');
			stackEl.style.height = `${pct.toFixed(2)}%`;

			if (data.stacks.length > 0) {
				data.stacks.forEach((st, sIdx) => {
					const sv = st.values[i] ?? 0;
					if (sv <= 0) return;
					const seg = stackEl.createDiv('bc-act-seg');
					seg.style.height = `${((sv / barTotal) * 100).toFixed(2)}%`;
					seg.style.background = `var(${STACK_VARS[sIdx % STACK_VARS.length]})`;
					seg.style.cursor = canDrill ? 'pointer' : 'default';
					if (canDrill) {
						seg.addEventListener('click', (e) => {
							e.stopPropagation();
							triggerBucketDrill(i, st.key);
						});
					}
					const share = barTotal > 0 ? Math.round((sv / barTotal) * 100) : 0;
					bindChartTooltip(seg, {
						title: `${data.labels[i]} · ${st.key}`,
						value: formatValue(sv),
						sub: `${share}%`,
						hint: canDrill ? t('chart_click_filter') : undefined,
					});
				});
			} else {
				const isPeak = v === maxRaw && maxRaw > 0;
				const seg = stackEl.createDiv('bc-act-seg bc-h-full');
				seg.style.background = intensityBarColor(v, maxRaw);
				if (isPeak) seg.dataset.peak = 'true';
				if (canDrill) {
					colBtn.onclick = () => triggerBucketDrill(i);
				} else {
					colBtn.classList.add('bc-u-cursor-default');
				}
				const bucketCnt = data.counts?.[i] ?? 0;
				bindChartTooltip(colBtn, {
					title: data.labels[i],
					value: formatValue(v),
					sub: measure !== 'count' && bucketCnt > 0 ? t('notes_count', { count: bucketCnt }) : undefined,
					hint: canDrill ? t('chart_click_filter') : undefined,
				});
			}
		});

		const maxVisibleLabels = config.span >= 12 ? 16 : config.span >= 8 ? 14 : 12;
		const labelStride = count > maxVisibleLabels ? Math.ceil(count / maxVisibleLabels) : 1;
		const xAxis = canvas.createDiv('bc-act-xaxis bc-mono');
		xAxis.style.gridTemplateColumns = gridCols;
		data.labels.forEach((lbl, i) => {
			xAxis.createSpan({
				text: i % labelStride === 0 ? lbl : '',
				cls: 'bc-act-xlbl',
			});
		});
	}

	// Optional Framed Multi-Hue Summary Strip adapted per Y-axis Measure Mode
	if (shouldShowSummary(config)) {
		const activePeriods = data.counts
			? data.counts.filter(c => c > 0).length
			: data.totals.filter(v => v > 0).length;

		if (measure === 'avg') {
			renderWidgetSummaryStrip(container, [
				{ label: t('stat_overall_avg'), value: formatValue(data.overallAvg ?? data.average, true), hue: 1 },
				{ label: t('stat_peak'), value: data.peakLabel || '—', sub: formatValue(data.peakValue, true), hue: 2 },
				{ label: t('stat_lowest'), value: data.low?.label || '—', sub: data.low ? formatValue(data.low.value, true) : undefined, hue: 3 },
				{ label: t('sum_active_periods'), value: `${activePeriods} / ${data.labels.length}`, hue: 4 },
			]);
		} else if (measure === 'sum') {
			renderWidgetSummaryStrip(container, [
				{ label: t('stat_total_sum'), value: formatValue(data.total, true), hue: 1 },
				{ label: t('stat_peak'), value: data.peakLabel || '—', sub: formatValue(data.peakValue, true), hue: 2 },
				{ label: t('stat_avg'), value: formatValue(data.average, true), hue: 3 },
				{ label: t('sum_active_periods'), value: `${activePeriods} / ${data.labels.length}`, hue: 4 },
			]);
		} else {
			renderWidgetSummaryStrip(container, [
				{ label: t('stat_total'), value: formatLocaleNumber(data.total), hue: 1 },
				{ label: t('stat_peak'), value: data.peakLabel || '—', sub: formatLocaleNumber(data.peakValue), hue: 2 },
				{ label: t('stat_avg'), value: formatNumberCompact(data.average, 1), hue: 3 },
				{ label: t('sum_active_periods'), value: `${activePeriods} / ${data.labels.length}`, hue: 4 },
			]);
		}
	}

	return data.missingCount;
}
