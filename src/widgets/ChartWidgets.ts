import { Aggregator, type DistributionEntry } from '../core/Aggregator';
import { formatNumberCompact } from '../core/DateUtils';
import { formatScaledNumber, resolvePropertyFormat } from '../core/NumberFormat';
import { openCategoryDirectoryModal } from '../ui/CategoryDirectoryModal';
import { bindChartTooltip, createIcon } from '../ui/primitives';
import { formatLocaleNumber, t } from '../i18n';
import type { WidgetRenderContext } from './MetricWidgets';
import { renderWidgetSummaryStrip, shouldShowSummary } from './SummaryStrip';
import { intensityBarColor, renderHorizontalBars, type ChartDatum } from './ChartPrimitives';
import { renderEditorialDonut } from './EditorialDonut';

const SERIES_VARS = ['--bc-s1', '--bc-s2', '--bc-s3', '--bc-s4', '--bc-s5', '--bc-s6'] as const;

function appendViewAllFooter(
	ctx: WidgetRenderContext,
	allEntries: DistributionEntry[],
	shownCount: number,
): void {
	const hidden = allEntries.length - shownCount;
	if (hidden <= 0 || !ctx.studioRoot || !ctx.onDrillFilter) return;

	const rail = ctx.container.querySelector<HTMLElement>(':scope > .bc-widget-footer-rail')
		?? ctx.container.createDiv('bc-widget-footer-rail');

	const btn = rail.createEl('button', {
		type: 'button',
		cls: 'bc-footer-action bc-footer-viewall bc-mono',
		attr: { title: `${t('dir_view_all')} — ${t('dir_more_count', { count: hidden, total: allEntries.length })}` },
	});
	btn.createSpan({ text: t('dir_more_compact', { count: hidden }) });
	createIcon(btn, 'arrow-up-right', 11);
	btn.onclick = (e) => {
		e.stopPropagation();
		openCategoryDirectoryModal({
			studioRoot: ctx.studioRoot!,
			title: ctx.config.title,
			field: ctx.config.field,
			entries: allEntries,
			onSelectValue: (val) => ctx.onDrillFilter?.(ctx.config.field, val),
		});
	};
}

/** 6. Distribution Widget (Donut, Horizontal Bar, Vertical Bar, or Compact Tag Pills) */
export function renderDistributionWidget(ctx: WidgetRenderContext): number {
	const { container, config, records, space, onDrillFilter } = ctx;
	const style = config.chartStyle ?? 'donut';
	const defaultTopN = style === 'pills' ? 36 : style === 'donut' ? 6 : 8;
	const topN = config.topN === 0 ? 0 : (config.topN ?? defaultTopN);
	const dist = Aggregator.distribution(records, config.field, {
		topN,
		weightField: config.weightField,
		includeValues: config.includeValues,
		excludeValues: config.excludeValues,
		formulas: space.formulas,
	});

	if (!dist.entries.length) {
		container.createDiv({ text: t('empty_chart_data'), cls: 'bc-widget-empty' });
		return dist.missingCount;
	}

	const maybeRenderDistSummary = () => {
		if (!shouldShowSummary(config) || !dist.allEntries.length) return;
		const leader = dist.allEntries[0];
		renderWidgetSummaryStrip(container, [
			{ label: t('stat_total'), value: formatNumberCompact(dist.total, 0), hue: 1 },
			{
				label: t('sum_top'),
				value: leader.label,
				sub: formatNumberCompact(leader.value, 0),
				hue: 2,
				onClick: onDrillFilter ? () => onDrillFilter(config.field, leader.label) : undefined,
			},
			{ label: t('sum_unique'), value: String(dist.allEntries.length), hue: 3 },
			{ label: t('sum_share'), value: `${leader.percent}%`, hue: 4 },
		]);
	};

	if (style === 'pills') {
		const cloud = container.createDiv('bc-tag-cloud bc-scroll');
		dist.entries.forEach((e, i) => {
			const pill = cloud.createEl('button', { type: 'button', cls: 'bc-tag-pill bc-mono' });
			if (i === 0) pill.dataset.top = 'true';
			pill.dataset.clickable = String(Boolean(onDrillFilter));
			pill.createSpan({ text: e.label, cls: 'bc-tag-pill-lbl' });
			pill.createSpan({ text: formatNumberCompact(e.value, 0), cls: 'bc-tag-pill-cnt' });
			if (onDrillFilter) {
				pill.addEventListener('click', (ev) => {
					ev.stopPropagation();
					onDrillFilter(config.field, e.label);
				});
			}
			bindChartTooltip(pill, {
				title: e.label,
				value: formatNumberCompact(e.value, 1),
				sub: `${e.percent}%`,
				hint: onDrillFilter ? t('chart_click_filter') : undefined,
			});
		});
		maybeRenderDistSummary();
		appendViewAllFooter(ctx, dist.allEntries, dist.entries.length);
		return dist.missingCount;
	}

	if (style === 'bar-horizontal') {
		const max = Math.max(...dist.entries.map(e => e.value), 1);
		const list = container.createDiv('bc-ranking-list bc-scroll');
		dist.entries.forEach((e, i) => {
			const row = list.createDiv('bc-ranking-row');
			if (onDrillFilter) row.onclick = () => onDrillFilter(config.field, e.label);
			else row.classList.add('bc-cursor-default');
			const top = row.createDiv('bc-ranking-top');
			const lbl = top.createSpan({ text: e.label });
			lbl.classList.add('bc-s-231');
			const val = top.createSpan({ text: `${formatNumberCompact(e.value, 1)} · ${e.percent}%`, cls: 'bc-mono' });
			val.classList.add('bc-s-229');

			const track = row.createDiv('bc-bar-track');
			track.classList.add('bc-s-230');
			const fill = track.createDiv('bc-bar-fill');
			fill.style.width = `${Math.max(3, Math.round((e.value / max) * 100))}%`;
			fill.style.background = `var(${SERIES_VARS[i % SERIES_VARS.length]})`;

			bindChartTooltip(row, {
				title: e.label,
				value: formatNumberCompact(e.value, 1),
				sub: `${e.percent}%`,
				hint: onDrillFilter ? t('chart_click_filter') : undefined,
			});
		});
		maybeRenderDistSummary();
		appendViewAllFooter(ctx, dist.allEntries, dist.entries.length);
		return dist.missingCount;
	}

	if (style === 'bar-vertical') {
		// Fit bars cleanly edge-to-edge for the card span (no horizontal scroll or half-cut bars)
		// and surface overflow in the searchable Category Directory modal via "+N more ↗".
		const maxVisibleBars = config.span >= 12 ? 16 : config.span >= 8 ? 12 : config.span >= 6 ? 9 : 6;
		const visible = dist.entries.slice(0, maxVisibleBars);
		const max = Math.max(...visible.map(e => e.value), 1);
		const bars = container.createDiv('bc-hist-bars bc-vbar-bars');

		visible.forEach((e, i) => {
			const col = bars.createDiv('bc-hist-col bc-vbar-col');
			if (onDrillFilter) col.onclick = () => onDrillFilter(config.field, e.label);
			else col.classList.add('bc-cursor-default');

			const track = col.createDiv('bc-vbar-track');
			const bar = track.createDiv('bc-hist-bar');
			bar.style.height = `${Math.max(4, Math.round((e.value / max) * 100))}%`;
			bar.style.background = `var(${SERIES_VARS[i % SERIES_VARS.length]})`;

			col.createDiv({ text: e.label, cls: 'bc-vbar-lbl bc-mono' });

			bindChartTooltip(col, {
				title: e.label,
				value: formatNumberCompact(e.value, 1),
				sub: `${e.percent}%`,
				hint: onDrillFilter ? t('chart_click_filter') : undefined,
			});
		});
		maybeRenderDistSummary();
		appendViewAllFooter(ctx, dist.allEntries, visible.length);
		return dist.missingCount;
	}

	// Default: Shared Responsive Editorial Donut + Adaptive Legend Grid
	const maxDonutVisible = topN === 0 ? (config.span >= 8 ? 14 : 10) : dist.entries.length;
	const donutEntries = dist.entries.slice(0, maxDonutVisible);
	renderEditorialDonut({
		parent: container,
		totalText: formatNumberCompact(dist.total, 0),
		entries: donutEntries.map((e, i) => ({
			label: e.label,
			valueText: formatNumberCompact(e.value, 1),
			percent: e.percent,
			fraction: dist.total > 0 ? e.value / dist.total : 0,
			color: `var(${SERIES_VARS[i % SERIES_VARS.length]})`,
			onClick: onDrillFilter ? () => onDrillFilter(config.field, e.label) : undefined,
		})),
	});

	maybeRenderDistSummary();
	appendViewAllFooter(ctx, dist.allEntries, donutEntries.length);
	return dist.missingCount;
}

/** 7. Swiss Proportional Treemap (Slice-and-Dice Binary Partition Layout) */
interface TreemapRect {
	label: string;
	value: number;
	percent: number;
	x: number;
	y: number;
	w: number;
	h: number;
	colorIdx: number;
}

function layoutTreemap(
	entries: { label: string; value: number; percent: number }[],
	x: number,
	y: number,
	w: number,
	h: number,
	startIdx = 0,
): TreemapRect[] {
	if (!entries.length) return [];
	if (entries.length === 1) {
		return [{ ...entries[0], x, y, w, h, colorIdx: startIdx }];
	}
	const total = entries.reduce((s, e) => s + e.value, 0) || 1;
	// Partition into two roughly balanced groups
	let acc = 0;
	let splitIdx = 1;
	for (let i = 0; i < entries.length - 1; i++) {
		acc += entries[i].value;
		if (acc >= total * 0.45) { splitIdx = i + 1; break; }
	}
	const groupA = entries.slice(0, splitIdx);
	const groupB = entries.slice(splitIdx);
	const sumA = groupA.reduce((s, e) => s + e.value, 0);
	const ratioA = sumA / total;

	if (w >= h) {
		const wA = w * ratioA;
		return [
			...layoutTreemap(groupA, x, y, wA, h, startIdx),
			...layoutTreemap(groupB, x + wA, y, w - wA, h, startIdx + splitIdx),
		];
	} else {
		const hA = h * ratioA;
		return [
			...layoutTreemap(groupA, x, y, w, hA, startIdx),
			...layoutTreemap(groupB, x, y + hA, w, h - hA, startIdx + splitIdx),
		];
	}
}

export function renderTreemapWidget(ctx: WidgetRenderContext): number {
	const { container, config, records, space, studioRoot, onDrillFilter } = ctx;
	const dist = Aggregator.distribution(records, config.field, {
		topN: config.topN ?? 10,
		weightField: config.weightField,
		includeValues: config.includeValues,
		excludeValues: config.excludeValues,
		formulas: space.formulas,
	});
	if (!dist.entries.length) {
		container.createDiv({ text: t('empty_chart_data'), cls: 'bc-widget-empty' });
		return dist.missingCount;
	}

	// Group microscopic (< 2%) tail tiles into one clean clickable "Other (N)" tile
	let displayEntries: (DistributionEntry & { isOtherGroup?: boolean })[] = dist.entries;
	if (dist.entries.length > 4) {
		const major = dist.entries.filter(e => e.percent >= 2);
		const minor = dist.entries.filter(e => e.percent < 2);
		if (major.length >= 1 && minor.length >= 2) {
			const minorSum = minor.reduce((acc, e) => acc + e.value, 0);
			const minorPct = Math.max(1, minor.reduce((acc, e) => acc + e.percent, 0));
			displayEntries = [
				...major,
				{
					label: `${t('progress_other')} (${minor.length})`,
					value: Math.round(minorSum * 100) / 100,
					percent: minorPct,
					isOtherGroup: true,
				},
			];
		}
	}

	// Apply gentle minimum visual weight (2.5% floor) only for layout geometry so tiny tiles never collapse to 1px slivers
	const rawTotal = displayEntries.reduce((s, e) => s + e.value, 0) || 1;
	const layoutInput = displayEntries.map(e => ({
		...e,
		value: Math.max(e.value, rawTotal * 0.03),
	}));
	const rects = layoutTreemap(layoutInput, 0, 0, 100, 100);
	const board = container.createDiv('bc-treemap');

	rects.forEach((r, idx) => {
		const orig = displayEntries[idx] ?? r;
		const tile = board.createDiv('bc-treemap-tile');
		tile.style.left = `${r.x}%`;
		tile.style.top = `${r.y}%`;
		tile.style.width = `${r.w}%`;
		tile.style.height = `${r.h}%`;
		const isCompact = r.h <= 24;
		if (isCompact) tile.classList.add('bc-treemap-tile-compact');
		else if (r.w < 12) tile.classList.add('bc-pad-4-6');

		const colorSlot = r.colorIdx % SERIES_VARS.length;
		const cVar = SERIES_VARS[colorSlot];
		tile.style.background = `var(${cVar})`;
		// Ensure high-contrast legible ink on both accent and warm mid-tone archival tiles
		tile.style.color = colorSlot === 0 ? 'var(--bc-accent-fg)' : '#FAF8F3';
		tile.style.textShadow = colorSlot === 0 ? 'none' : '0 1px 2px rgba(0, 0, 0, 0.45)';

		const isTileClickable = Boolean(
			(orig.isOtherGroup && studioRoot && onDrillFilter) || (!orig.isOtherGroup && onDrillFilter),
		);
		if (orig.isOtherGroup && studioRoot && onDrillFilter) {
			tile.onclick = () => openCategoryDirectoryModal({
				studioRoot,
				title: config.title,
				field: config.field,
				entries: dist.allEntries,
				onSelectValue: (val) => onDrillFilter(config.field, val),
			});
		} else if (onDrillFilter) {
			tile.onclick = () => onDrillFilter(config.field, orig.label);
		}
		bindChartTooltip(tile, {
			title: orig.label,
			value: formatNumberCompact(orig.value, 1),
			sub: `${orig.percent}%`,
			hint: isTileClickable ? t('chart_click_filter') : undefined,
		});

		if (r.w > 6 && r.h > 10) {
			tile.createSpan({ text: orig.label, cls: 'bc-treemap-label' });
		}
		if (isCompact) {
			if (r.w > 16 && r.h > 10) {
				tile.createSpan({ text: `${orig.percent}%`, cls: 'bc-treemap-val' });
			}
		} else if (r.w > 12 && r.h > 24) {
			tile.createSpan({ text: `${formatNumberCompact(orig.value, 0)} · ${orig.percent}%`, cls: 'bc-treemap-val' });
		}
	});

	if (shouldShowSummary(config) && dist.allEntries.length) {
		const leader = dist.allEntries[0];
		renderWidgetSummaryStrip(container, [
			{ label: t('stat_total'), value: formatNumberCompact(dist.total, 0), hue: 1 },
			{
				label: t('sum_top'),
				value: leader.label,
				sub: formatNumberCompact(leader.value, 0),
				hue: 2,
				onClick: onDrillFilter ? () => onDrillFilter(config.field, leader.label) : undefined,
			},
			{ label: t('sum_unique'), value: String(dist.allEntries.length), hue: 3 },
			{ label: t('sum_share'), value: `${leader.percent}%`, hue: 4 },
		]);
	}

	appendViewAllFooter(ctx, dist.allEntries, dist.entries.length);
	return dist.missingCount;
}

/** 8. Histogram + Optional Framed Multi-Hue Summary Strip (Total · Median · P75 · P90) */
export function renderHistogramWidget(ctx: WidgetRenderContext): number {
	const { container, config, records, space, onDrillFilter, onDrillRules } = ctx;
	const fmt = config.rangeStartField
		? undefined
		: resolvePropertyFormat(space, config.field, config.numberFormat, config.unit);
	const res = Aggregator.histogram(records, config.field, {
		rangeStartField: config.rangeStartField,
		bucketCount: config.bucketCount ?? 6,
		trimOutliers: config.trimOutliers,
		numberFormat: fmt,
		formulas: space.formulas,
	});

	if (!res.buckets.length) {
		container.createDiv({ text: t('empty_chart_data'), cls: 'bc-widget-empty' });
		return res.stats.missingCount;
	}

	const fmtStat = (v: number) => fmt
		? formatScaledNumber(v, fmt, { compact: true })
		: `${v}${res.unitSuffix}`;

	const maxCount = Math.max(...res.buckets.map(b => b.count), 1);
	const totalCount = res.buckets.reduce((s, b) => s + b.count, 0);
	const style = config.chartStyle ?? 'bar-vertical';

	const makeBucketClick = (b: typeof res.buckets[number]) => {
		if (onDrillRules && !config.rangeStartField) {
			return () => {
				const rules = b.overflow
					? [{ id: 'hist-min', property: config.field, operator: 'gte' as const, value: String(Math.floor(b.min * 100) / 100) }]
					: [
						{ id: 'hist-min', property: config.field, operator: 'gte' as const, value: String(Math.floor(b.min * 100) / 100) },
						{ id: 'hist-max', property: config.field, operator: 'lte' as const, value: String(Math.ceil(b.max * 100) / 100) },
					];
				onDrillRules({ rules, label: `${config.field}: ${b.label}` });
			};
		}
		if (onDrillFilter) return () => onDrillFilter(config.field, '', false, 'not_empty');
		return undefined;
	};

	if (style === 'donut') {
		renderEditorialDonut({
			parent: container,
			totalText: formatNumberCompact(totalCount, 0),
			entries: res.buckets
				.filter(b => b.count > 0)
				.map((b, i) => ({
					label: b.label,
					valueText: formatLocaleNumber(b.count),
					percent: totalCount > 0 ? Math.round((b.count / totalCount) * 100) : 0,
					fraction: totalCount > 0 ? b.count / totalCount : 0,
					color: `var(${SERIES_VARS[i % SERIES_VARS.length]})`,
					onClick: makeBucketClick(b),
				})),
		});
	} else if (style === 'bar-horizontal') {
		const data: ChartDatum[] = res.buckets.map((b) => ({
			label: b.label,
			value: b.count,
			valueText: `${b.count} · ${totalCount > 0 ? Math.round((b.count / totalCount) * 100) : 0}%`,
			color: intensityBarColor(b.count, maxCount),
			isPeak: b.count === maxCount,
			onClick: makeBucketClick(b),
		}));
		renderHorizontalBars(container, data);
	} else {
		const bars = container.createDiv('bc-hist-bars');
		res.buckets.forEach((b) => {
			const col = bars.createDiv('bc-hist-col');
			const clickFn = makeBucketClick(b);
			if (clickFn) col.onclick = clickFn;
			else col.classList.add('bc-cursor-default');
			const track = col.createDiv('bc-vbar-track');
			const bar = track.createDiv('bc-hist-bar');
			bar.style.height = `${Math.max(4, Math.round((b.count / maxCount) * 100))}%`;
			bar.style.background = intensityBarColor(b.count, maxCount);

			// Shorten verbose duration bucket ranges (e.g. "10h 56m–21h 7m" -> "10h–21h") so X-axis stays legible; full range stays in tooltip
			const compactLabel = b.label.length > 10
				? b.label.replace(/(\d+h)\s+\d+m/g, '$1').replace(/\s*[–-]\s*/g, '–')
				: b.label;
			col.createDiv({ text: compactLabel, cls: 'bc-vbar-lbl bc-mono' });

			const pct = totalCount > 0 ? Math.round((b.count / totalCount) * 100) : 0;
			bindChartTooltip(col, {
				title: b.label,
				value: formatLocaleNumber(b.count),
				sub: `${pct}%`,
				hint: clickFn ? t('chart_click_filter') : undefined,
			});
		});
	}

	if (shouldShowSummary(config)) {
		renderWidgetSummaryStrip(container, [
			{ label: t('stat_total'),  value: formatLocaleNumber(totalCount), hue: 1 },
			{ label: t('stat_median'), value: fmtStat(res.stats.median),   hue: 2 },
			{ label: t('stat_p75'),    value: fmtStat(res.stats.p75),      hue: 3 },
			{ label: t('stat_p90'),    value: fmtStat(res.stats.p90),      hue: 4 },
		]);
	}

	return res.stats.missingCount;
}

/** 9. Property Completeness / Coverage Matrix (Clicks jump to Records filtered 'is empty' or 'not empty') */
export function renderCoverageWidget(ctx: WidgetRenderContext): number {
	const { container, records, schema, onDrillFilter } = ctx;
	const entries = Aggregator.coverage(records, schema, 12);
	if (!entries.length) {
		container.createDiv({ text: t('empty_chart_data'), cls: 'bc-widget-empty' });
		return 0;
	}

	const grid = container.createDiv('bc-coverage-grid');
	for (const e of entries) {
		const incomplete = e.percent < 100;
		const item = grid.createDiv(`bc-coverage-item ${onDrillFilter ? 'bc-clickable' : ''}`);
		if (onDrillFilter) {
			if (incomplete) {
				item.onclick = () => onDrillFilter(e.key, null, true);
			} else {
				item.onclick = () => onDrillFilter(e.key, '', false, 'not_empty');
			}
		}
		bindChartTooltip(item, {
			title: e.key,
			value: `${e.percent}%`,
			sub: incomplete
				? t('missing_footnote', { count: e.total - e.filled, field: e.key })
				: `${e.filled} / ${e.total}`,
			hint: onDrillFilter ? t('chart_click_filter') : undefined,
		});

		const top = item.createDiv();
		top.classList.add('bc-s-233');
		top.addClass('bc-mono');

		const kEl = top.createSpan({ text: e.key });
		kEl.classList.add('bc-s-234');

		const pEl = top.createSpan({ text: `${e.percent}%` });
		pEl.style.color = e.percent < 70 ? 'var(--bc-accent)' : 'var(--bc-ink)';

		const track = item.createDiv('bc-bar-track');
		track.classList.add('bc-s-235');
		const fill = track.createDiv('bc-bar-fill');
		const lvl = e.percent === 100 ? 4 : e.percent >= 80 ? 3 : e.percent >= 60 ? 2 : 1;
		fill.style.width = `${e.percent}%`;
		fill.style.background = `var(--bc-heat-${lvl})`;
	}

	return 0;
}
