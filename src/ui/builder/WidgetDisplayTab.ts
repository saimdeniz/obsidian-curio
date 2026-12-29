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
import { createBuilderGroupCard, scrollBuilderSectionIntoView } from './WidgetDataTab';

const WIDGET_ACCENT_SWATCHES: readonly string[] = [
	'#627CF4',
	'#34D399',
	'#F59E0B',
	'#EC6C80',
	'#A78BFA',
	'#38BDF8',
	'#FB7185',
];

const STYLE_ICONS: Record<DistributionChartStyle, string> = {
	'bar-horizontal': 'align-left',
	'bar-vertical': 'bar-chart-2',
	donut: 'pie-chart',
	pills: 'tags',
	spotlight: 'star',
	gauge: 'gauge',
};

const ACTIVITY_STYLE_ICONS: Record<ActivityChartStyle, string> = {
	bar: 'bar-chart-2',
	area: 'trending-up',
};

/**
 * Renders the "Display & Layout" tab inside WidgetBuilderModal using Curio Studio v3
 * grouped cards, visual icon chart-style picker, 12-col span visual bar, and 1-click accent swatches.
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

	// ── GROUP 1: Chart Style ────────────────────────────────────────────────
	const multiStyleTypes: WidgetType[] = ['distribution', 'score_dist', 'ranking', 'histogram', 'weekday', 'funnel'];
	const hasStyleControls = draft.type === 'activity' || multiStyleTypes.includes(draft.type);

	if (hasStyleControls) {
		const { body: styleBody } = createBuilderGroupCard(formCol, t('wb_grp_style'));

		if (draft.type === 'activity') {
			const curStyle: ActivityChartStyle = draft.activityStyle ?? 'bar';
			const grid = styleBody.createDiv('bc-wb3-style-grid is-2');
			const opts: { value: ActivityChartStyle; label: string }[] = [
				{ value: 'bar', label: t('chart_bar') },
				{ value: 'area', label: t('chart_area') },
			];
			for (const opt of opts) {
				const card = grid.createEl('button', { type: 'button', cls: 'bc-wb3-style-card' });
				card.dataset.active = String(curStyle === opt.value);
				createIcon(card, ACTIVITY_STYLE_ICONS[opt.value], 16);
				card.createSpan({ text: opt.label });
				card.onclick = () => {
					draft.activityStyle = opt.value;
					onRenderForm();
					onRenderPreview();
				};
			}

			const fieldDesc = schema.find(p => p.key === draft.field);
			if (fieldDesc?.type !== 'number') {
				const resSec = styleBody.createDiv();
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

		if (multiStyleTypes.includes(draft.type)) {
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
			const colsCls = styleOptions.length === 3 ? 'is-3' : styleOptions.length === 4 ? 'is-4' : 'is-5';
			const grid = styleBody.createDiv(`bc-wb3-style-grid ${colsCls}`);

			for (const opt of styleOptions) {
				const card = grid.createEl('button', { type: 'button', cls: 'bc-wb3-style-card' });
				card.dataset.active = String(currentStyle === opt.value);
				createIcon(card, STYLE_ICONS[opt.value], 16);
				card.createSpan({ text: opt.label });
				card.onclick = () => {
					draft.chartStyle = opt.value;
					onRenderForm();
					onRenderPreview();
				};
			}
		}
	}

	// ── GROUP 2: Grid Size & Density ────────────────────────────────────────
	const rule = getWidgetRule(draft.type);
	const { body: layoutBody } = createBuilderGroupCard(
		formCol,
		t('wb_grp_layout'),
		rule ? t('allowed_spans', { spans: rule.allowedSpans.join(' · ') }) : undefined,
	);

	// 2a. 12-Col Visual Span Track + Chips
	if (rule) {
		const spanSec = layoutBody.createDiv();
		const visTrack = spanSec.createDiv('bc-wb3-span-visual');
		for (let i = 1; i <= 12; i++) {
			const seg = visTrack.createDiv('bc-wb3-span-seg');
			if (i <= draft.span) seg.classList.add('is-on');
		}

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

	// 2b. Summary Footer Strip Toggle
	if (supportsSummaryStrip(draft.type)) {
		const sumRow = layoutBody.createDiv('bc-wb-toggle-row');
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

	// 2c. Top N / Limit (Distribution, Treemap, Ranking, Cross-tab rows)
	if (draft.type === 'distribution' || draft.type === 'treemap' || draft.type === 'ranking' || draft.type === 'crosstab') {
		const topSec = layoutBody.createDiv();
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

	// 2d. Sort Order (Ranking)
	if (draft.type === 'ranking') {
		const sortSec = layoutBody.createDiv();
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

	// 2e. Goal Target & Period Pacing (Metric, Progress) + Period Comparison (Metric)
	if (draft.type === 'metric' || draft.type === 'progress') {
		const goalSec = layoutBody.createDiv();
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

		const periodSec = layoutBody.createDiv();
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
			const cmpRow = layoutBody.createDiv('bc-wb-toggle-row');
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

	// 2f. Histogram Bins & Outlier Trimming
	if (draft.type === 'histogram') {
		const binSec = layoutBody.createDiv();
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

		const trimRow = layoutBody.createDiv('bc-wb-toggle-row');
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

	// 2g. Number / Duration Display Scaling
	const activeFieldDesc = schema.find(p => p.key === draft.field);
	const isNumericFormatApplicable =
		draft.type === 'formula' ||
		(draft.type === 'histogram' && activeFieldDesc?.type === 'number') ||
		(draft.type === 'ranking' && activeFieldDesc?.type === 'number') ||
		(draft.type === 'metric' && activeFieldDesc?.type === 'number' && !['count', 'distinct', 'percent_true'].includes(draft.aggregation ?? 'count'));

	if (isNumericFormatApplicable) {
		renderNumberFormatSection({
			parent: layoutBody,
			space,
			draft,
			applyToSpace: applyFormatToSpace,
			onToggleApplyToSpace: onToggleApplyFormatToSpace,
			onChange: onSchedulePreview,
			onRebuildForm: onRenderForm,
			makeLabel,
		});
	}

	// ── GROUP 3: Widget Accent Color (1-Click Swatches + Expandable 16M Picker) ──
	const curAccentUpper = draft.accentColor?.toUpperCase() ?? '';
	const { body: colorBody, hintEl: accentHintEl } = createBuilderGroupCard(
		formCol,
		t('wb_grp_accent'),
		curAccentUpper || t('wb_widget_color_default'),
	);

	const swatchRow = colorBody.createDiv('bc-wb3-swatch-row');

	const defaultBtn = swatchRow.createEl('button', {
		type: 'button',
		text: t('wb_widget_color_default'),
		cls: 'bc-wb3-swatch-default',
	});
	defaultBtn.dataset.active = String(!draft.accentColor);
	defaultBtn.onclick = () => {
		draft.accentColor = undefined;
		onLiveColorPreview(undefined);
		onRenderForm();
		onRenderPreview();
	};

	for (const hex of WIDGET_ACCENT_SWATCHES) {
		const sw = swatchRow.createEl('button', {
			type: 'button',
			cls: 'bc-wb3-swatch',
			attr: { 'aria-label': hex },
		});
		sw.setCssProps({ '--bc-sw-bg': hex });
		sw.dataset.active = String(curAccentUpper === hex.toUpperCase());
		sw.onclick = () => {
			draft.accentColor = hex;
			onLiveColorPreview(hex);
			onRenderForm();
			onRenderPreview();
		};
	}

	const customBtn = swatchRow.createEl('button', {
		type: 'button',
		cls: 'bc-wb3-swatch-custom',
	});
	const customDot = customBtn.createSpan('bc-wb3-swatch-dot');
	customDot.setCssProps({ '--bc-sw-bg': draft.accentColor || 'var(--bc-accent)' });
	customBtn.createSpan({ text: t('wb_custom_color') });
	createIcon(customBtn, colorPickerExpanded ? 'chevron-up' : 'chevron-down', 12);
	customBtn.dataset.active = String(colorPickerExpanded);
	customBtn.onclick = () => {
		const next = !colorPickerExpanded;
		onToggleColorPickerExpanded(next);
		onRenderForm();
		if (next) {
			scrollBuilderSectionIntoView(formCol, '.bc-wb3-color-picker-host');
		}
	};

	if (colorPickerExpanded) {
		const pickerHost = colorBody.createDiv('bc-wb3-color-picker-host');
		createEditorialColorPicker({
			parent: pickerHost,
			hex: draft.accentColor || '#627CF4',
			themeMode,
			onLiveChange: (hex) => {
				draft.accentColor = hex;
				customDot.setCssProps({ '--bc-sw-bg': hex });
				accentHintEl?.setText(hex.toUpperCase());
				onLiveColorPreview(hex);
			},
			onCommit: (hex) => {
				draft.accentColor = hex;
				onRenderForm();
				onRenderPreview();
			},
		});
	}
}
