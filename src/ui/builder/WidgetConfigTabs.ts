import type {
	ActivityChartStyle,
	ActivityMeasureMode,
	ActivityResolution,
	DistributionChartStyle,
	MetricAggregation,
	PropertyDescriptor,
	SpaceConfig,
	ThemeMode,
	VaultRecord,
	WidgetConfig,
	WidgetType,
} from '../../types';
import { Aggregator } from '../../core/Aggregator';
import { curioExtensions } from '../../core/ExtensionRegistry';
import {
	getWidgetRule,
	getCompatibleAggregations,
	isAddonWidgetType,
} from '../../widgets/WidgetRegistry';
import { shouldShowSummary, supportsSummaryStrip } from '../../widgets/SummaryStrip';
import {
	createEditorialColorPicker,
	createEditorialDropdown,
	createEditorialSegmented,
	createEditorialToggle,
	createIcon,
	getPropertyTypeIcon,
} from '../primitives';
import { countFilterRules, renderFilterGroupEditor } from '../FilterGroupEditor';
import {
	renderCategoryToolsSection,
	renderNumberFormatSection,
} from '../WidgetBuilderControls';
import { t, type I18nKey } from '../../i18n';

export type BuilderTab = 'data' | 'display';

/** Candidate properties for the second column field of Cross-Tab Matrix (excludes the primary field). */
export function getSecondaryFieldCandidates(
	type: WidgetType,
	primaryField: string,
	getCompat: (type: WidgetType) => PropertyDescriptor[],
): PropertyDescriptor[] {
	if (type !== 'crosstab') return [];
	return getCompat(type).filter(p => p.key !== primaryField);
}

export interface WidgetConfigTabsContext {
	formCol: HTMLElement;
	draft: WidgetConfig;
	space: SpaceConfig;
	records: VaultRecord[];
	schema: PropertyDescriptor[];
	numericProps: PropertyDescriptor[];
	themeMode: ThemeMode;
	applyFormatToSpace: boolean;
	filterExpanded: boolean;
	colorPickerExpanded: boolean;
	filterSuggestionCache: Map<string, string[]>;
	tabDrillTarget?: string;
	getCompatibleProperties: (type: WidgetType) => PropertyDescriptor[];
	makeLabel: (parent: HTMLElement, text: string) => HTMLElement;
	onTitleInput: (nextTitle: string) => void;
	onSyncCompatibleField: () => void;
	onSyncSaveState: () => void;
	onToggleFilterExpanded: (expanded: boolean) => void;
	onToggleColorPickerExpanded: (expanded: boolean) => void;
	onLiveColorPreview: (hex: string | undefined) => void;
	onToggleApplyFormatToSpace: (apply: boolean) => void;
	onRenderForm: () => void;
	onRenderPreview: () => void;
	onSchedulePreview: () => void;
}

/**
 * Renders the "Data & Measure" tab inside WidgetBuilderModal
 * (Title, Property, Activity Measure, Alternate Fields, Type-Specific Data, Category Tools & Widget Filter).
 */
export function renderWidgetDataTab(ctx: WidgetConfigTabsContext): void {
	const {
		formCol,
		draft,
		space,
		records,
		schema,
		numericProps,
		filterExpanded,
		filterSuggestionCache,
		getCompatibleProperties,
		makeLabel,
		onTitleInput,
		onSyncCompatibleField,
		onSyncSaveState,
		onToggleFilterExpanded,
		onRenderForm,
		onRenderPreview,
		onSchedulePreview,
	} = ctx;

	// 1. Title
	const titleSec = formCol.createDiv();
	makeLabel(titleSec, t('wb_title'));
	const titleInput = titleSec.createEl('input', {
		type: 'text',
		cls: 'bc-input',
		placeholder: t('wb_title_placeholder'),
		value: draft.title,
	});
	titleInput.classList.add('bc-w-full');
	titleInput.addEventListener('input', () => {
		onTitleInput(titleInput.value);
	});

	// 2. Target Property (always searchable; Activity includes 4-digit numeric years after date props)
	const isAddon = isAddonWidgetType(draft.type);
	const compatible = draft.type !== 'coverage' && draft.type !== 'formula' && !isAddon
		? getCompatibleProperties(draft.type)
		: [];

	if (draft.type !== 'coverage' && draft.type !== 'formula' && !isAddon) {
		const propSec = formCol.createDiv();
		makeLabel(propSec, t('wb_property'));

		if (!compatible.length) {
			const noneEl = propSec.createDiv({ text: t('wb_property_none'), cls: 'bc-mono' });
			noneEl.classList.add('bc-s-65');
		} else {
			createEditorialDropdown({
				parent: propSec,
				fullWidth: true,
				mono: true,
				searchable: true,
				value: draft.field,
				options: compatible.map(p => ({
					value: p.key,
					label: p.key,
					icon: getPropertyTypeIcon(p),
					meta: `${Math.round(p.coverage * 100)}%`,
				})),
				onChange: (val) => {
					draft.field = val;
					onSyncCompatibleField();
					onRenderForm();
					onRenderPreview();
				},
			});
		}
	}

	// 2b. Cross-tab second field (columns: category or date)
	if (draft.type === 'crosstab') {
		const secondary = getSecondaryFieldCandidates(draft.type, draft.field, getCompatibleProperties);
		const secSec = formCol.createDiv();
		makeLabel(secSec, t('wb_secondary_field'));
		if (!secondary.length) {
			const noneEl = secSec.createDiv({ text: t('wb_no_compat_props'), cls: 'bc-mono' });
			noneEl.classList.add('bc-s-65');
		} else {
			createEditorialDropdown({
				parent: secSec,
				fullWidth: true,
				mono: true,
				searchable: true,
				value: draft.secondaryField ?? secondary[0].key,
				options: secondary.map(p => ({
					value: p.key,
					label: p.key,
					icon: getPropertyTypeIcon(p),
					meta: `${Math.round(p.coverage * 100)}%`,
				})),
				onChange: (val) => {
					draft.secondaryField = val;
					onSyncSaveState();
					onRenderForm();
					onRenderPreview();
				},
			});
		}
	}

	// 3. Timeline Measure (Y-Axis): Count | Average | Sum + Numeric Property
	if (draft.type === 'activity') {
		const measureBox = formCol.createDiv('bc-wb-measure-box');
		makeLabel(measureBox, t('wb_measure'));

		const curMeasure: ActivityMeasureMode = draft.activityMeasure ?? 'count';
		createEditorialSegmented<ActivityMeasureMode>({
			parent: measureBox,
			fullWidth: true,
			value: curMeasure,
			options: [
				{ value: 'count', label: t('wb_measure_count') },
				{ value: 'avg', label: t('wb_measure_avg') },
				{ value: 'sum', label: t('wb_measure_sum') },
			],
			onChange: (nextMode) => {
				if (nextMode === 'count') {
					draft.activityMeasure = undefined;
					draft.activityMeasureField = undefined;
				} else {
					draft.activityMeasure = nextMode;
					if (!draft.activityMeasureField || !numericProps.some(p => p.key === draft.activityMeasureField)) {
						draft.activityMeasureField = numericProps[0]?.key;
					}
					if (nextMode === 'avg') {
						draft.stackByField = undefined;
					}
				}
				onRenderForm();
				onRenderPreview();
			},
		});

		if (curMeasure !== 'count') {
			const fieldWrap = measureBox.createDiv();
			makeLabel(fieldWrap, t('wb_measure_field'));
			if (!numericProps.length) {
				const noneEl = fieldWrap.createDiv({ text: t('wb_property_none'), cls: 'bc-mono' });
				noneEl.classList.add('bc-s-66');
			} else {
				createEditorialDropdown({
					parent: fieldWrap,
					fullWidth: true,
					mono: true,
					searchable: true,
					value: draft.activityMeasureField ?? numericProps[0].key,
					options: numericProps.map(p => ({
						value: p.key,
						label: p.key,
						icon: getPropertyTypeIcon(p),
						meta: `${Math.round(p.coverage * 100)}%`,
					})),
					onChange: (val) => {
						draft.activityMeasureField = val;
						onRenderPreview();
					},
				});
			}
		}
	}

	// 4. Switchable Fields (removable pills + searchable dropdown)
	if (draft.type !== 'coverage' && draft.type !== 'formula' && !isAddon && compatible.length > 1) {
		const altCandidates = compatible.filter(p => p.key !== draft.field);
		if (altCandidates.length > 0) {
			const altSec = formCol.createDiv();
			makeLabel(altSec, t('wb_alt_fields'));

			const selected = draft.alternateFields ?? [];
			if (selected.length > 0) {
				const selRow = altSec.createDiv('bc-schema-chips');
				selRow.classList.add('bc-s-22');
				for (const key of selected) {
					const pill = selRow.createEl('button', {
						type: 'button',
						cls: 'bc-span-chip',
						attr: { title: t('remove_widget') },
					});
					pill.dataset.active = 'true';
					pill.classList.add('bc-u-inline-row');
					pill.createSpan({ text: key });
					createIcon(pill, 'x', 11);
					pill.onclick = () => {
						const next = selected.filter(k => k !== key);
						draft.alternateFields = next.length ? next : undefined;
						onRenderForm();
						onRenderPreview();
					};
				}
			}

			const remaining = altCandidates.filter(c => !selected.includes(c.key));
			if (selected.length < 4 && remaining.length > 0) {
				createEditorialDropdown({
					parent: altSec,
					fullWidth: true,
					mono: true,
					searchable: true,
					value: '',
					placeholder: t('wb_alt_add'),
					options: remaining.map(p => ({
						value: p.key,
						label: p.key,
						icon: getPropertyTypeIcon(p),
						meta: `${Math.round(p.coverage * 100)}%`,
					})),
					onChange: (val) => {
						if (!val) return;
						draft.alternateFields = [...selected, val].slice(0, 4);
						onRenderForm();
						onRenderPreview();
					},
				});
			}
		}
	}

	// 5. Type-Specific Data Controls
	if (draft.type === 'metric') {
		const desc = schema.find(p => p.key === draft.field);
		const allowedAggs = getCompatibleAggregations(desc?.type);
		const row = formCol.createDiv('bc-field-grid-2');

		const aggCol = row.createDiv();
		makeLabel(aggCol, t('wb_aggregation'));
		createEditorialDropdown({
			parent: aggCol,
			fullWidth: true,
			value: draft.aggregation ?? allowedAggs[0],
			options: allowedAggs.map(a => ({ value: a, label: t(`agg_${a}` as I18nKey) })),
			onChange: (v) => {
				draft.aggregation = v;
				onRenderForm();
				onRenderPreview();
			},
		});

		const unitCol = row.createDiv();
		makeLabel(unitCol, t('wb_unit'));
		const unitIn = unitCol.createEl('input', {
			type: 'text',
			cls: 'bc-input bc-mono',
			placeholder: t('wb_unit_placeholder'),
			value: draft.unit ?? '',
		});
		unitIn.classList.add('bc-w-full');
		unitIn.oninput = () => { draft.unit = unitIn.value.trim() || undefined; onSchedulePreview(); };
	}

	if (draft.type === 'formula' || (draft.type === 'metric' && draft.aggregation === 'formula')) {
		const fSec = formCol.createDiv();
		makeLabel(fSec, t('wb_formula_expr'));
		const fIn = fSec.createEl('input', {
			type: 'text',
			cls: 'bc-input bc-mono',
			placeholder: t('wb_formula_placeholder'),
			value: draft.formulaExpr ?? '',
		});
		fIn.classList.add('bc-w-full');
		fIn.oninput = () => {
			draft.formulaExpr = fIn.value;
			onSyncSaveState();
			onSchedulePreview();
		};

		const numVars = schema.filter(p => p.kind === 'note' && (p.type === 'number' || p.type === 'date'));
		if (numVars.length) {
			const chips = fSec.createDiv('bc-schema-chips');
			chips.classList.add('bc-s-67');
			for (const nv of numVars.slice(0, 10)) {
				const c = chips.createEl('button', { type: 'button', text: nv.key, cls: 'bc-span-chip' });
				c.onclick = () => {
					fIn.value = (fIn.value ? `${fIn.value} ` : '') + nv.key;
					draft.formulaExpr = fIn.value;
					fIn.focus();
					onRenderPreview();
				};
			}
		}

		if (draft.type === 'formula') {
			const row = formCol.createDiv('bc-field-grid-2');
			const aggCol = row.createDiv();
			makeLabel(aggCol, t('wb_aggregation'));
			createEditorialDropdown({
				parent: aggCol,
				fullWidth: true,
				value: draft.aggregation ?? 'sum',
				options: (['sum', 'avg', 'min', 'max'] as MetricAggregation[]).map(a => ({
					value: a,
					label: t(`agg_${a}` as I18nKey),
				})),
				onChange: (v) => { draft.aggregation = v; onRenderPreview(); },
			});

			const uCol = row.createDiv();
			makeLabel(uCol, t('wb_unit'));
			const uIn = uCol.createEl('input', {
				type: 'text',
				cls: 'bc-input bc-mono',
				placeholder: t('wb_unit_placeholder'),
				value: draft.unit ?? '',
			});
			uIn.classList.add('bc-w-full');
			uIn.oninput = () => { draft.unit = uIn.value.trim() || undefined; onSchedulePreview(); };
		}
	}

	if (draft.type === 'progress') {
		const pSec = formCol.createDiv();
		makeLabel(pSec, t('wb_target_value'));
		const fieldDesc = schema.find(p => p.key === draft.field);
		const entries = draft.field
			? Aggregator.distribution(records, draft.field, { topN: 0, formulas: space.formulas }).allEntries
			: [];
		const curTarget = draft.targetValue ?? 'true';

		if (fieldDesc?.type === 'boolean') {
			const countFor = (lbl: string) =>
				entries.find(e => e.label.toLowerCase() === lbl)?.value ?? 0;
			const boolVal: 'true' | 'false' = curTarget.toLowerCase() === 'false' ? 'false' : 'true';
			createEditorialSegmented<'true' | 'false'>({
				parent: pSec,
				fullWidth: true,
				value: boolVal,
				options: [
					{ value: 'true', label: `true · ${countFor('true')}` },
					{ value: 'false', label: `false · ${countFor('false')}` },
				],
				onChange: (v) => {
					draft.targetValue = v;
					onRenderPreview();
				},
			});
		} else if (entries.length > 0) {
			const opts = entries.map(e => ({
				value: e.label,
				label: e.label,
				meta: String(e.value),
			}));
			if (curTarget && !opts.some(o => o.value.toLowerCase() === curTarget.toLowerCase())) {
				opts.unshift({ value: curTarget, label: curTarget, meta: '0' });
			}
			const matchedVal = opts.find(o => o.value.toLowerCase() === curTarget.toLowerCase())?.value ?? opts[0].value;
			createEditorialDropdown({
				parent: pSec,
				fullWidth: true,
				mono: true,
				searchable: true,
				value: matchedVal,
				options: opts,
				onChange: (v) => {
					draft.targetValue = v;
					onRenderPreview();
				},
			});
		} else {
			const pIn = pSec.createEl('input', {
				type: 'text',
				cls: 'bc-input bc-mono',
				placeholder: t('wb_target_ph'),
				value: curTarget,
			});
			pIn.classList.add('bc-w-full');
			pIn.oninput = () => { draft.targetValue = pIn.value.trim() || 'true'; onSchedulePreview(); };
		}
	}

	if (draft.type === 'funnel') {
		const fSec = formCol.createDiv();
		makeLabel(fSec, t('wb_funnel_stages'));
		const fIn = fSec.createEl('input', {
			type: 'text',
			cls: 'bc-input bc-mono',
			placeholder: t('wb_stages_ph'),
			value: (draft.funnelStages ?? []).join(', '),
		});
		fIn.classList.add('bc-w-full');
		fIn.oninput = () => {
			const list = fIn.value.split(',').map(s => s.trim()).filter(Boolean);
			draft.funnelStages = list.length ? list : undefined;
			onSchedulePreview();
		};
	}

	if (draft.type === 'histogram') {
		const fieldDesc = schema.find(p => p.key === draft.field);
		if (fieldDesc?.type === 'date') {
			const dateProps = schema.filter(p => p.type === 'date');
			const rSec = formCol.createDiv();
			makeLabel(rSec, t('wb_range_start'));
			createEditorialDropdown({
				parent: rSec,
				fullWidth: true,
				mono: true,
				searchable: true,
				value: draft.rangeStartField ?? space.roles.rangeStartDate ?? '',
				options: [
					{ value: '', label: t('none') },
					...dateProps.map(p => ({ value: p.key, label: p.key, icon: getPropertyTypeIcon(p) })),
				],
				onChange: (v) => { draft.rangeStartField = v || undefined; onRenderPreview(); },
			});
		}
	}

	if (draft.type === 'treemap' || draft.type === 'heatmap') {
		if (numericProps.length) {
			const wSec = formCol.createDiv();
			makeLabel(wSec, t('wb_weight_field'));
			createEditorialDropdown({
				parent: wSec,
				fullWidth: true,
				mono: true,
				searchable: true,
				value: draft.weightField ?? '',
				options: [
					{ value: '', label: t('agg_count') },
					...numericProps.map(p => ({ value: p.key, label: p.key, icon: getPropertyTypeIcon(p) })),
				],
				onChange: (v) => { draft.weightField = v || undefined; onRenderPreview(); },
			});
		}
	}

	// Stack By (hidden for Activity when Measure === 'avg' because averages don't stack linearly)
	const allowStackBy =
		draft.type === 'weekday' ||
		(draft.type === 'activity' && draft.activityMeasure !== 'avg');
	if (allowStackBy) {
		const catProps = schema.filter(p => p.kind === 'note' && (p.type === 'text' || p.type === 'boolean'));
		if (catProps.length) {
			const sSec = formCol.createDiv();
			makeLabel(sSec, t('wb_stack_by'));
			createEditorialDropdown({
				parent: sSec,
				fullWidth: true,
				mono: true,
				searchable: true,
				value: draft.stackByField ?? '',
				options: [
					{ value: '', label: t('none') },
					...catProps.map(p => ({ value: p.key, label: p.key, icon: getPropertyTypeIcon(p) })),
				],
				onChange: (v) => { draft.stackByField = v || undefined; onRenderPreview(); },
			});
		}
	}

	// Category Value Filter (Include / Exclude) for Distribution & Treemap
	if (draft.type === 'distribution' || draft.type === 'treemap') {
		renderCategoryToolsSection({
			parent: formCol,
			draft,
			records,
			space,
			showTopN: false,
			onChange: onRenderPreview,
			onRebuildForm: onRenderForm,
			makeLabel,
		});
	}

	// Collapsible Widget-Level Filter
	if (schema.length > 0) {
		const ruleCount = countFilterRules(draft.filter);
		const fBox = formCol.createDiv('bc-wb-subbox bc-wb-filter-box');
		const fHead = fBox.createEl('button', { type: 'button', cls: 'bc-wb-filter-toggle' });
		const fLeft = fHead.createSpan('bc-wb-filter-toggle-left');
		createIcon(fLeft, 'filter', 13);
		fLeft.createSpan({ text: t('base_filter'), cls: 'bc-mono' });
		if (ruleCount > 0) {
			fLeft.createSpan({ text: String(ruleCount), cls: 'bc-wb-filter-count bc-mono' });
		}
		createIcon(fHead, filterExpanded ? 'chevron-down' : 'chevron-right', 13);
		fHead.onclick = () => {
			const next = !filterExpanded;
			onToggleFilterExpanded(next);
			if (next && !draft.filter) {
				draft.filter = { logic: 'and', rules: [] };
			}
			onRenderForm();
			if (next) {
				window.requestAnimationFrame(() => {
					if (!formCol.isConnected) return;
					formCol.querySelector('.bc-wb-filter-box')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
				});
			}
		};

		if (filterExpanded) {
			if (!draft.filter) draft.filter = { logic: 'and', rules: [] };
			const editorHost = fBox.createDiv('bc-wb-filter-editor-host');
			renderFilterGroupEditor({
				host: editorHost,
				title: t('base_filter'),
				group: draft.filter,
				schema,
				records,
				formulas: space.formulas,
				suggestionCache: filterSuggestionCache,
				onChanged: async () => {
					onRenderPreview();
				},
				onRedraw: () => {
					onRenderForm();
					onRenderPreview();
				},
			});
		}
	}

	// Optional Drilldown Target (only shown when active Space has >=1 linked Addon Space View)
	if (!isAddon) {
		const addonViews = curioExtensions.getSpaceViewsFor(space, records);
		if (addonViews.length > 0) {
			const targetSec = formCol.createDiv();
			makeLabel(targetSec, t('wb_click_opens'));
			const tabView = ctx.tabDrillTarget ? addonViews.find(v => v.id === ctx.tabDrillTarget) : undefined;
			if (tabView) {
				const validVal = draft.drillTarget === undefined
					? ''
					: draft.drillTarget === 'records' || addonViews.some(v => v.id === draft.drillTarget)
					? draft.drillTarget
					: '';
				createEditorialDropdown({
					parent: targetSec,
					fullWidth: true,
					value: validVal,
					options: [
						{ value: '', label: t('wb_click_opens_tab_default', { target: `${tabView.addonName} · ${tabView.label}` }) },
						{ value: 'records', label: t('nav_records') },
						...addonViews.map(v => ({
							value: v.id,
							label: `${v.addonName} · ${v.label}`,
						})),
					],
					onChange: (val) => {
						draft.drillTarget = val === '' ? undefined : val;
					},
				});
			} else {
				const validTarget = draft.drillTarget && addonViews.some(v => v.id === draft.drillTarget)
					? draft.drillTarget
					: 'records';
				createEditorialDropdown({
					parent: targetSec,
					fullWidth: true,
					value: validTarget,
					options: [
						{ value: 'records', label: t('wb_click_opens_library') },
						...addonViews.map(v => ({
							value: v.id,
							label: `${v.addonName} · ${v.label}`,
						})),
					],
					onChange: (val) => {
						draft.drillTarget = val === 'records' ? undefined : val;
					},
				});
			}
		}
	}
}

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
			window.requestAnimationFrame(() => {
				if (!formCol.isConnected) return;
				formCol.querySelector('.bc-wb-color-box')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
			});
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
