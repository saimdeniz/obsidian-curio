import type {
	ActivityMeasureMode,
	MetricAggregation,
	PropertyDescriptor,
	WidgetType,
} from '../../types';
import { Aggregator } from '../../core/Aggregator';
import { curioExtensions } from '../../core/ExtensionRegistry';
import { scrollElementInsideContainer } from '../../core/utils';
import {
	getCompatibleAggregations,
	isAddonWidgetType,
} from '../../widgets/WidgetRegistry';
import {
	createEditorialDropdown,
	createEditorialSegmented,
	createIcon,
	getPropertyTypeIcon,
} from '../primitives';
import { countFilterRules, renderFilterGroupEditor } from '../FilterGroupEditor';
import { renderCategoryToolsSection } from '../WidgetBuilderControls';
import { t, type I18nKey } from '../../i18n';
import type { WidgetConfigTabsContext } from './WidgetConfigTabs';

/** Candidate properties for the second column field of Cross-Tab Matrix (excludes the primary field). */
export function getSecondaryFieldCandidates(
	type: WidgetType,
	primaryField: string,
	getCompat: (type: WidgetType) => PropertyDescriptor[],
): PropertyDescriptor[] {
	if (type !== 'crosstab') return [];
	return getCompat(type).filter(p => p.key !== primaryField);
}

/**
 * Resolves the active scrollable ancestor for `formCol` (desktop `.bc-modal-form-col.bc-scroll`
 * vs narrow/mobile `.bc-modal-body`, or `.bc-workspace` fallback) and scrolls the matching section
 * into view without calling `Element.scrollIntoView()`.
 */
export function scrollBuilderSectionIntoView(formCol: HTMLElement, selector: string): void {
	window.requestAnimationFrame(() => {
		if (!formCol.isConnected) return;
		const target = formCol.querySelector<HTMLElement>(selector);
		if (!target) return;
		const candidates: (HTMLElement | null)[] = [
			formCol.matches('.bc-scroll') ? formCol : formCol.closest<HTMLElement>('.bc-scroll'),
			formCol.closest<HTMLElement>('.bc-modal-body'),
			formCol.closest<HTMLElement>('.bc-workspace'),
		];
		let scrollHost: HTMLElement | null = null;
		for (const host of candidates) {
			if (!host) continue;
			const oy = window.getComputedStyle(host).overflowY;
			if (oy === 'auto' || oy === 'scroll' || oy === 'overlay') {
				scrollHost = host;
				break;
			}
		}
		if (!scrollHost) {
			scrollHost = formCol.closest<HTMLElement>('.bc-modal-body, .bc-scroll, .bc-workspace');
		}
		scrollElementInsideContainer(scrollHost, target, {
			block: 'nearest',
			behavior: 'smooth',
		});
	});
}

/** Creates a Curio Studio v3 grouped settings card inside the builder form column. */
export function createBuilderGroupCard(
	parent: HTMLElement,
	title: string,
	hint?: string,
): { card: HTMLElement; body: HTMLElement; hintEl: HTMLSpanElement | null } {
	const card = parent.createDiv('bc-wb3-group');
	const head = card.createDiv('bc-wb3-group-head');
	head.createSpan({ text: title, cls: 'bc-wb3-group-title bc-mono' });
	const hintEl = hint ? head.createSpan({ text: hint, cls: 'bc-wb3-group-hint bc-mono' }) : null;
	const body = card.createDiv('bc-wb3-group-body');
	return { card, body, hintEl };
}

/**
 * Renders the "Data & Measure" tab inside WidgetBuilderModal using grouped Curio Studio v3 cards.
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

	// ── GROUP 1: Identity & Field ───────────────────────────────────────────
	const { body: idBody } = createBuilderGroupCard(formCol, t('wb_grp_identity'));

	// 1. Title
	const titleSec = idBody.createDiv();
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
		const propSec = idBody.createDiv();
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
		const secSec = idBody.createDiv();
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

	// 3. Switchable Fields (removable pills + searchable dropdown)
	if (draft.type !== 'coverage' && draft.type !== 'formula' && !isAddon && compatible.length > 1) {
		const altCandidates = compatible.filter(p => p.key !== draft.field);
		if (altCandidates.length > 0) {
			const altSec = idBody.createDiv();
			makeLabel(altSec, t('wb_alt_fields'));

			const selected = draft.alternateFields ?? [];
			if (selected.length > 0) {
				const selRow = altSec.createDiv('bc-schema-chips');
				selRow.classList.add('bc-s-22');
				for (const key of selected) {
					const pill = selRow.createEl('button', {
						type: 'button',
						cls: 'bc-span-chip',
						attr: { 'aria-label': t('remove_widget') },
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

	// ── GROUP 2: Metric & Type-Specific Options ─────────────────────────────
	const { card: optCard, body: optBody } = createBuilderGroupCard(formCol, t('wb_grp_options'));

	// Timeline Measure (Y-Axis): Count | Average | Sum + Numeric Property
	if (draft.type === 'activity') {
		const measureBox = optBody.createDiv('bc-wb-measure-box');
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

	if (draft.type === 'metric') {
		const desc = schema.find(p => p.key === draft.field);
		const allowedAggs = getCompatibleAggregations(desc?.type);
		const row = optBody.createDiv('bc-field-grid-2');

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
		const fSec = optBody.createDiv();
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
			const row = optBody.createDiv('bc-field-grid-2');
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
		const pSec = optBody.createDiv();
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
		const fSec = optBody.createDiv();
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
			const rSec = optBody.createDiv();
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
			const wSec = optBody.createDiv();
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

	const allowStackBy =
		draft.type === 'weekday' ||
		(draft.type === 'activity' && draft.activityMeasure !== 'avg');
	if (allowStackBy) {
		const catProps = schema.filter(p => p.kind === 'note' && (p.type === 'text' || p.type === 'boolean'));
		if (catProps.length) {
			const sSec = optBody.createDiv();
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

	if (optBody.childElementCount === 0) {
		optCard.remove();
	}

	// ── GROUP 3: Filtering & Values ─────────────────────────────────────────
	const ruleCount = countFilterRules(draft.filter);
	const { card: fltCard, body: fltBody } = createBuilderGroupCard(
		formCol,
		t('wb_grp_filters'),
		ruleCount > 0 ? String(ruleCount) : undefined,
	);

	// Category Value Filter (Include / Exclude) for Distribution & Treemap
	if (draft.type === 'distribution' || draft.type === 'treemap') {
		renderCategoryToolsSection({
			parent: fltBody,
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
		const fBox = fltBody.createDiv('bc-wb-subbox bc-wb-filter-box');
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
				scrollBuilderSectionIntoView(formCol, '.bc-wb-filter-box');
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
			const targetSec = fltBody.createDiv();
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

	if (fltBody.childElementCount === 0) {
		fltCard.remove();
	}
}
