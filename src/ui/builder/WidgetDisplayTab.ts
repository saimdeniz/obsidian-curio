import type {
	ActivityChartStyle,
	ActivityResolution,
	DistributionChartStyle,
	WidgetType,
} from '../../types';
import { getWidgetRule } from '../../widgets/WidgetRegistry';
import { shouldShowSummary, supportsSummaryStrip } from '../../widgets/SummaryStrip';
import {
	createEditorialColorPicker,
	createEditorialSegmented,
	createEditorialToggle,
	createIcon,
} from '../primitives';
import { renderNumberFormatSection } from '../WidgetBuilderControls';
import { t } from '../../i18n';
import type { WidgetConfigTabsContext } from './WidgetConfigTabs';
import { scrollBuilderSectionIntoView } from './WidgetDataTab';

/**
 * Renders the "Display & Layout" tab inside WidgetBuilderModal
 * (Chart Style, Resolution, Column Span, Summary Strip, Top-N, Sort, Goal/Comparison, Histogram Bins, Number Formatting).
 */
export function renderWidgetDisplayTab(ctx: WidgetConfigTabsContext): void {
	const {
		formCol,
		draft,
		space,
		schema,
		themeMode,
		applyFormatToSpace,
		colorPickerExpanded,
		makeLabel,
		onToggleColorPickerExpanded,
		onLiveColorPreview,
		onToggleApplyFormatToSpace,
		onRenderForm,
		onRenderPreview,
		onSchedulePreview,
	} = ctx;

	// 1. Chart Style (Timeline: Bars/Area + Resolution; Categorical/Numeric: H-Bar/V-Bar/Donut/Pills)
	if (draft.type === 'activity') {
		const styleSec = formCol.createDiv();
		makeLabel(styleSec, t('wb_chart_style'));
		createEditorialSegmented<ActivityChartStyle>({
			parent: styleSec,
			fullWidth: true,
			value: draft.activityStyle ?? 'bar',
			options: [
				{ value: 'bar', label: t('chart_bar') },
				{ value: 'area', label: t('chart_area') },
			],
			onChange: (st) => {
				draft.activityStyle = st;
				onRenderPreview();
			},
		});

		const fieldDesc = schema.find(p => p.key === draft.field);
		if (fieldDesc?.type !== 'number') {
			const resSec = formCol.createDiv();
			makeLabel(resSec, `${t('wtype_activity')} · ${t('res_monthly')}/${t('res_yearly')}`);
			createEditorialSegmented<ActivityResolution>({
				parent: resSec,
				fullWidth: true,
				value: draft.resolution ?? 'monthly',
				options: [
					{ value: 'monthly', label: t('res_monthly') },
					{ value: 'weekly', label: t('res_weekly') },
					{ value: 'yearly', label: t('res_yearly') },
				],
				onChange: (res) => {
					draft.resolution = res;
					onRenderPreview();
				},
			});
		}
	}

	const multiStyleTypes: WidgetType[] = ['distribution', 'score_dist', 'ranking', 'histogram', 'weekday', 'funnel'];
	if (multiStyleTypes.includes(draft.type)) {
		const styleSec = formCol.createDiv();
		makeLabel(styleSec, t('wb_chart_style'));
		const hasPills = draft.type === 'distribution' || draft.type === 'score_dist' || draft.type === 'ranking';
		const defaultStyle: DistributionChartStyle = (draft.type === 'ranking' || draft.type === 'funnel')
			? 'bar-horizontal'
			: draft.type === 'distribution'
			? 'donut'
			: 'bar-vertical';
		const styleOptions: { value: DistributionChartStyle; label: string }[] = [
			{ value: 'bar-horizontal', label: t('chart_bar_h') },
			{ value: 'bar-vertical', label: t('chart_bar_v') },
			{ value: 'donut', label: t('chart_donut') },
		];
		if (hasPills) styleOptions.push({ value: 'pills', label: t('chart_pills') });
		if (draft.type === 'ranking') styleOptions.push({ value: 'spotlight', label: t('chart_spotlight') });
		if (draft.type === 'score_dist') styleOptions.push({ value: 'gauge', label: t('chart_gauge') });
		const currentStyle = styleOptions.some(o => o.value === draft.chartStyle) ? draft.chartStyle! : defaultStyle;
		createEditorialSegmented<DistributionChartStyle>({
			parent: styleSec,
			fullWidth: true,
			value: currentStyle,
			options: styleOptions,
			onChange: (st) => {
				draft.chartStyle = st;
				onRenderForm();
				onRenderPreview();
			},
		});
	}

	// 2. Column Span Presets
	const rule = getWidgetRule(draft.type);
	if (rule) {
		const spanSec = formCol.createDiv();
		const sHead = spanSec.createDiv('bc-wb-span-head');
		sHead.createSpan({ text: t('wb_span'), cls: 'bc-mono bc-wb-field-lbl' }).classList.add('bc-u-mb-0');
		const sRule = sHead.createSpan({
			text: t('allowed_spans', { spans: rule.allowedSpans.join(' · ') }),
			cls: 'bc-mono',
		});
		sRule.classList.add('bc-s-69');

		const spanRow = spanSec.createDiv('bc-wb-span-row');
		for (const sp of rule.allowedSpans) {
			const btn = spanRow.createEl('button', {
				type: 'button',
				text: t('cols_unit', { n: sp }),
				cls: 'bc-btn bc-mono',
			});
			btn.dataset.active = String(draft.span === sp);
			btn.onclick = () => {
				draft.span = sp;
				onRenderForm();
				onRenderPreview();
			};
		}
	}

	// 2b. Per-Widget 16M Custom Accent Color (reuses Studio's Editorial Color Picker)
	const colorBox = formCol.createDiv('bc-wb-subbox bc-wb-color-box');
	const colorHead = colorBox.createDiv('bc-wb-color-head');
	const colorToggle = colorHead.createEl('button', { type: 'button', cls: 'bc-wb-color-toggle' });
	const colorLeft = colorToggle.createSpan('bc-wb-color-toggle-left');
	const colorSwatch = colorLeft.createSpan('bc-wb-color-swatch');
	colorSwatch.style.background = draft.accentColor || 'var(--bc-accent)';
	colorLeft.createSpan({ text: t('wb_widget_color'), cls: 'bc-wb-color-title' });
	const colorBadge = colorLeft.createSpan({
		text: draft.accentColor ? draft.accentColor.toUpperCase() : t('wb_widget_color_default'),
		cls: 'bc-wb-color-hex bc-mono',
	});
	createIcon(colorToggle, colorPickerExpanded ? 'chevron-down' : 'chevron-right', 13);
	colorToggle.onclick = () => {
		const next = !colorPickerExpanded;
		onToggleColorPickerExpanded(next);
		onRenderForm();
		if (next) {
			scrollBuilderSectionIntoView(formCol, '.bc-wb-color-box');
		}
	};

	if (draft.accentColor) {
		const resetBtn = colorHead.createEl('button', {
			type: 'button',
			text: t('wb_widget_color_reset'),
			cls: 'bc-wb-color-reset bc-mono',
		});
		resetBtn.onclick = (e) => {
			e.stopPropagation();
			draft.accentColor = undefined;
			onLiveColorPreview(undefined);
			onRenderForm();
			onRenderPreview();
		};
	}

	if (colorPickerExpanded) {
		const pickerHost = colorBox.createDiv('bc-wb-color-picker-host');
		createEditorialColorPicker({
			parent: pickerHost,
			hex: draft.accentColor || '#627CF4',
			themeMode,
			onLiveChange: (hex) => {
				draft.accentColor = hex;
				colorSwatch.style.background = hex;
				colorBadge.setText(hex.toUpperCase());
				onLiveColorPreview(hex);
			},
			onCommit: (hex) => {
				draft.accentColor = hex;
				onRenderForm();
				onRenderPreview();
			},
		});
	}

	// 3. Summary Footer Strip Toggle
	if (supportsSummaryStrip(draft.type)) {
		const sumRow = formCol.createDiv('bc-wb-toggle-row');
		const sumLbl = sumRow.createDiv();
		sumLbl.createDiv({ text: t('wb_show_summary') }).classList.add('bc-u-text-sm');
		const sumSub = sumLbl.createDiv({ text: t('wb_show_summary_desc'), cls: 'bc-mono' });
		sumSub.classList.add('bc-u-faint-xxs');
		createEditorialToggle({
			parent: sumRow,
			checked: shouldShowSummary(draft),
			onChange: (on) => {
				draft.showSummary = on;
				onRenderPreview();
			},
		});
	}

	// 4. Top N / Limit (Distribution, Treemap, Ranking, Cross-tab rows)
	if (draft.type === 'distribution' || draft.type === 'treemap' || draft.type === 'ranking' || draft.type === 'crosstab') {
		const topSec = formCol.createDiv();
		makeLabel(topSec, t('wb_top_n'));
		const row = topSec.createDiv('bc-schema-chips');
		const isRanking = draft.type === 'ranking';
		const isCrosstab = draft.type === 'crosstab';
		const curTop = draft.topN === 0
			? 0
			: (draft.topN ?? (isRanking ? 7 : isCrosstab ? 8 : draft.chartStyle === 'pills' ? 36 : draft.chartStyle === 'donut' ? 6 : 8));
		const presets: { val: number; lbl: string }[] = isCrosstab
			? [
				{ val: 5, lbl: '5' },
				{ val: 8, lbl: '8' },
				{ val: 10, lbl: '10' },
				{ val: 15, lbl: '15' },
				{ val: 25, lbl: '25' },
			]
			: isRanking
			? [
				{ val: 5, lbl: '5' },
				{ val: 7, lbl: '7' },
				{ val: 10, lbl: '10' },
				{ val: 15, lbl: '15' },
				{ val: 25, lbl: '25' },
			]
			: [
				{ val: 6, lbl: '6' },
				{ val: 10, lbl: '10' },
				{ val: 25, lbl: '25' },
				{ val: 50, lbl: '50' },
				{ val: 0, lbl: t('wb_top_all') },
			];
		for (const p of presets) {
			const btn = row.createEl('button', { type: 'button', text: p.lbl, cls: 'bc-span-chip' });
			btn.dataset.active = String(curTop === p.val);
			btn.onclick = () => {
				draft.topN = p.val;
				onRenderForm();
				onRenderPreview();
			};
		}
	}

	// 5. Sort Order (Ranking)
	if (draft.type === 'ranking') {
		const sortSec = formCol.createDiv();
		makeLabel(sortSec, t('base_sort'));
		createEditorialSegmented<'desc' | 'asc'>({
			parent: sortSec,
			fullWidth: true,
			value: draft.sortAscending ? 'asc' : 'desc',
			options: [
				{ value: 'desc', label: t('edit_shelf_dir_desc') },
				{ value: 'asc', label: t('edit_shelf_dir_asc') },
			],
			onChange: (dir) => {
				draft.sortAscending = dir === 'asc';
				onRenderPreview();
			},
		});
	}

	// 6. Goal Target & Period Pacing (Metric, Progress) + Period Comparison (Metric)
	if (draft.type === 'metric' || draft.type === 'progress') {
		const goalSec = formCol.createDiv();
		makeLabel(goalSec, t('wb_goal'));
		const goalIn = goalSec.createEl('input', {
			type: 'number',
			cls: 'bc-input bc-mono',
			placeholder: t('wb_goal_ph'),
			value: draft.goalTarget ? String(draft.goalTarget) : '',
		});
		goalIn.classList.add('bc-w-full');
		goalIn.oninput = () => {
			const n = Number(goalIn.value);
			draft.goalTarget = n > 0 ? n : undefined;
			onSchedulePreview();
		};

		const periodSec = formCol.createDiv();
		makeLabel(periodSec, t('wb_goal_period'));
		createEditorialSegmented<'auto' | 'year' | 'month'>({
			parent: periodSec,
			fullWidth: true,
			value: draft.goalPeriod ?? 'auto',
			options: [
				{ value: 'auto', label: t('goal_period_auto') },
				{ value: 'year', label: t('goal_period_year') },
				{ value: 'month', label: t('goal_period_month') },
			],
			onChange: (gp) => {
				draft.goalPeriod = gp === 'auto' ? undefined : gp;
				onRenderPreview();
			},
		});

		if (draft.type === 'metric') {
			const cmpRow = formCol.createDiv('bc-wb-toggle-row');
			const cmpLbl = cmpRow.createDiv();
			cmpLbl.createDiv({ text: t('wb_compare_prev') }).classList.add('bc-u-text-sm');
			cmpLbl.createDiv({ text: t('wb_compare_prev_desc'), cls: 'bc-mono' }).classList.add('bc-u-faint-xxs');
			createEditorialToggle({
				parent: cmpRow,
				checked: Boolean(draft.showComparison),
				onChange: (on) => {
					draft.showComparison = on || undefined;
					onRenderForm();
					onRenderPreview();
				},
			});
		}
	}

	// 7. Histogram Bins & Outlier Trimming
	if (draft.type === 'histogram') {
		const binSec = formCol.createDiv();
		makeLabel(binSec, `${t('wtype_histogram')} · ${t('agg_count')}`);
		const binRow = binSec.createDiv('bc-schema-chips');
		const curBins = draft.bucketCount ?? 6;
		for (const b of [4, 6, 8, 10, 12]) {
			const btn = binRow.createEl('button', { type: 'button', text: String(b), cls: 'bc-span-chip' });
			btn.dataset.active = String(curBins === b);
			btn.onclick = () => {
				draft.bucketCount = b;
				onRenderForm();
				onRenderPreview();
			};
		}

		const trimRow = formCol.createDiv('bc-wb-toggle-row');
		const trimLbl = trimRow.createDiv();
		trimLbl.createDiv({ text: t('wb_trim_outliers') }).classList.add('bc-u-text-sm');
		const trimSub = trimLbl.createDiv({ text: t('wb_trim_outliers_desc'), cls: 'bc-mono' });
		trimSub.classList.add('bc-u-faint-xxs');
		createEditorialToggle({
			parent: trimRow,
			checked: Boolean(draft.trimOutliers),
			onChange: (on) => {
				draft.trimOutliers = on;
				onRenderForm();
				onRenderPreview();
			},
		});
	}

	// 8. Number / Duration Display Scaling
	const activeFieldDesc = schema.find(p => p.key === draft.field);
	const isNumericFormatApplicable =
		draft.type === 'formula' ||
		(draft.type === 'histogram' && activeFieldDesc?.type === 'number') ||
		(draft.type === 'ranking' && activeFieldDesc?.type === 'number') ||
		(draft.type === 'metric' && activeFieldDesc?.type === 'number' && !['count', 'distinct', 'percent_true'].includes(draft.aggregation ?? 'count'));

	if (isNumericFormatApplicable) {
		renderNumberFormatSection({
			parent: formCol,
			space,
			draft,
			applyToSpace: applyFormatToSpace,
			onToggleApplyToSpace: onToggleApplyFormatToSpace,
			onChange: onSchedulePreview,
			onRebuildForm: onRenderForm,
			makeLabel,
		});
	}
}
