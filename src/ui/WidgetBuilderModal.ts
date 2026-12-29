import type {
	PropertyDescriptor,
	SpaceConfig,
	TimeScope,
	VaultRecord,
	WidgetConfig,
	WidgetType,
} from '../types';
import {
	WIDGET_RULES,
	clampWidgetSpan,
	getCompatibleAggregations,
	getCompatibleProperties,
	getWidgetRule,
	getWidgetTypeLabel,
	isAddonWidgetType,
} from '../widgets/WidgetRegistry';
import { renderWidgetBody } from '../widgets/renderWidget';
import { Aggregator } from '../core/Aggregator';
import { applyWidgetAccentVars, hexToHsl } from '../core/ColorEngine';
import { curioExtensions } from '../core/ExtensionRegistry';
import { toNumber } from '../core/DateUtils';
import { FormulaEngine } from '../core/FormulaEngine';
import { QueryEngine } from '../core/QueryEngine';
import {
	createEditorialDropdown,
	createEditorialSegmented,
	createIcon,
	getPropertyTypeIcon,
} from './primitives';
import { createEditorialModal, createLivePreviewModalController } from './primitives/ModalShell';
import { countFilterRules } from './FilterGroupEditor';
import { getWidgetTypeMeta } from './WidgetBuilderControls';
import {
	renderActiveWidgetTypeBar,
	renderWidgetTypePicker,
	type BuilderCategory,
} from './builder/WidgetTypePicker';
import {
	getSecondaryFieldCandidates,
	renderWidgetDataTab,
	renderWidgetDisplayTab,
	type BuilderTab,
	type WidgetConfigTabsContext,
} from './builder/WidgetConfigTabs';
import { uid } from '../settings/SettingsRenderer';
import { t } from '../i18n';

function isFourDigitYear(n: number): boolean {
	return Number.isInteger(n) && n >= 1800 && n <= 2150;
}

/** Detects 4-digit numeric year properties purely from live values (zero hardcoded property names). */
function isYearLikeNumericProperty(
	prop: PropertyDescriptor,
	records: VaultRecord[],
	formulas?: Record<string, string>,
): boolean {
	if (prop.type !== 'number') return false;
	const samples = prop.sampleValues.map(s => toNumber(s, NaN)).filter(Number.isFinite);
	if (samples.length > 0) {
		return samples.every(isFourDigitYear);
	}
	let checked = 0;
	let matched = 0;
	for (const r of records) {
		const n = toNumber(FormulaEngine.getRecordValue(r, prop.key, formulas), NaN);
		if (!Number.isFinite(n)) continue;
		checked++;
		if (isFourDigitYear(n)) matched++;
		if (checked >= 30) break;
	}
	return checked > 0 && matched / checked >= 0.8;
}

/**
 * Widget Studio v3 — Unified Add / Edit Widget Builder:
 * - Frosted editorial header with live 2-step switcher (01 Type | 02 Configure)
 * - Searchable gallery with underline category tabs & untruncated 2-col cards
 * - Live Preview canvas with Quick Property & Width strip for 2-click widget creation
 * - Grouped Settings Cards, visual Chart Style picker, 12-col span bar, and 1-click accent swatches
 */
export function openWidgetBuilderModal(params: {
	studioRoot: HTMLElement;
	space: SpaceConfig;
	records: VaultRecord[];
	schema: PropertyDescriptor[];
	year: number;
	month: number;
	timeScope: TimeScope;
	editing?: WidgetConfig;
	tabDrillTarget?: string;
	onSave: (cfg: WidgetConfig) => Promise<void>;
}): void {
	const { studioRoot, space, records, schema, year, month, timeScope, editing, tabDrillTarget, onSave } = params;

	const draft: WidgetConfig = editing
		? JSON.parse(JSON.stringify(editing)) as WidgetConfig
		: {
			id: uid('w'),
			type: 'distribution',
			title: '',
			field: '',
			span: WIDGET_RULES.distribution.defaultSpan,
			aggregation: 'count',
			chartStyle: 'donut',
			resolution: 'monthly',
			activityStyle: 'bar',
			topN: 8,
		};

	let pickingType = !editing;
	let activeCategory: BuilderCategory = 'all';
	let searchQuery = '';
	let activeTab: BuilderTab = 'data';
	let filterExpanded = countFilterRules(draft.filter) > 0;
	let colorPickerExpanded = false;
	const filterSuggestionCache = new Map<string, string[]>();
	const themeMode = studioRoot.dataset.mode === 'light' ? 'light' : 'dark';

	const modalTitle = editing ? t('wb_edit_title') : t('wb_new_title');
	const modal = createEditorialModal({
		studioRoot,
		boxClass: 'bc-modal-builder bc-wb-v2 bc-wb-v3',
		showHead: false,
	});
	const { box, close } = modal;

	// ── Studio v3 Header (Icon + Title/Subtitle | 01 Type / 02 Configure | Close) ──
	const head = box.createDiv('bc-wb3-head');
	const headLeft = head.createDiv('bc-wb3-head-left');
	const headIco = headLeft.createDiv('bc-wb3-head-ico');
	const headTitles = headLeft.createDiv('bc-wb3-head-titles');
	const headTitleEl = headTitles.createDiv({ text: modalTitle, cls: 'bc-wb3-head-title' });
	const headTitleId = `bc-wb3-title-${draft.id}`;
	headTitleEl.id = headTitleId;
	box.setAttribute('aria-labelledby', headTitleId);
	const headSub = headTitles.createDiv({ cls: 'bc-wb3-head-sub' });

	const stepToggle = head.createDiv('bc-wb3-steps');
	const stepPickBtn = stepToggle.createEl('button', { type: 'button', cls: 'bc-wb3-step-pill' });
	stepPickBtn.createSpan({ text: '01', cls: 'bc-wb3-step-num bc-mono' });
	stepPickBtn.createSpan({ text: t('wb_step_type') });

	const stepConfigBtn = stepToggle.createEl('button', { type: 'button', cls: 'bc-wb3-step-pill' });
	stepConfigBtn.createSpan({ text: '02', cls: 'bc-wb3-step-num bc-mono' });
	stepConfigBtn.createSpan({ text: t('wb_step_configure') });

	const closeBtn = head.createEl('button', {
		type: 'button',
		cls: 'bc-wb3-close-btn',
		attr: { 'aria-label': 'Esc' },
	});
	createIcon(closeBtn, 'x', 16);
	closeBtn.onclick = close;

	// ── Split Body ──────────────────────────────────────────────────────────
	const body = box.createDiv('bc-modal-body bc-wb3-body');
	const formCol = body.createDiv('bc-modal-form-col bc-wb3-left bc-scroll');
	const previewCol = body.createDiv('bc-modal-preview-col bc-wb3-right bc-scroll');

	// ── Footer ──────────────────────────────────────────────────────────────
	const foot = box.createDiv('bc-modal-foot bc-wb3-foot');
	const footMeta = foot.createSpan({ cls: 'bc-mono bc-u-faint-xs' });

	const footActions = foot.createDiv('bc-s-86');

	const cancelBtn = footActions.createEl('button', { type: 'button', text: t('cancel'), cls: 'bc-btn bc-btn-ghost' });
	cancelBtn.onclick = close;

	const customizeBtn = footActions.createEl('button', { type: 'button', cls: 'bc-btn bc-wb3-customize-btn' });
	customizeBtn.createSpan({ text: t('wb_customize_btn') });
	createIcon(customizeBtn, 'arrow-right', 13);

	const saveBtn = footActions.createEl('button', {
		type: 'button',
		text: editing ? t('wb_save_update') : t('wb_save_add'),
		cls: 'bc-btn bc-btn-accent',
	});

	let applyFormatToSpace = Boolean(
		draft.field && space.propertyFormats?.[draft.field] && space.propertyFormats[draft.field].mode !== 'raw',
	);

	const getBuilderCompatibleProperties = (type: WidgetType): PropertyDescriptor[] => {
		const base = getCompatibleProperties(type, schema);
		if (type !== 'activity') return base;
		const seen = new Set(base.map(p => p.key));
		const yearNumeric = schema.filter(
			p => !seen.has(p.key) && isYearLikeNumericProperty(p, records, space.formulas),
		);
		return [...base, ...yearNumeric];
	};

	const numericProps = schema.filter(p => p.type === 'number');

	const resolveTitle = () =>
		draft.title.trim() || `${getWidgetTypeLabel(draft.type)}${draft.field && draft.field !== '__schema__' ? ` · ${draft.field}` : ''}`;

	const isActivityMeasureMissingField = () =>
		draft.type === 'activity' &&
		(draft.activityMeasure === 'avg' || draft.activityMeasure === 'sum') &&
		!draft.activityMeasureField;

	const isBivariateMissingSecondary = () =>
		draft.type === 'crosstab' && !draft.secondaryField;

	const applyDefaultStyleForType = (wt: WidgetType) => {
		if (editing) return;
		if (wt === 'score_dist' || wt === 'histogram' || wt === 'weekday') draft.chartStyle = 'bar-vertical';
		else if (wt === 'ranking' || wt === 'funnel') draft.chartStyle = 'bar-horizontal';
		else if (wt === 'distribution') draft.chartStyle = 'donut';
		else if (wt === 'activity') {
			draft.activityStyle = draft.activityStyle ?? 'bar';
			draft.resolution = draft.resolution ?? 'monthly';
		}
	};

	saveBtn.onclick = async () => {
		if (draft.type === 'formula' && !FormulaEngine.validateSyntax(draft.formulaExpr ?? '').valid) {
			return;
		}
		if (draft.type !== 'coverage' && draft.type !== 'formula' && !isAddonWidgetType(draft.type) && !draft.field) {
			return;
		}
		if (isActivityMeasureMissingField() || isBivariateMissingSecondary()) {
			return;
		}
		if (applyFormatToSpace && draft.field && draft.numberFormat) {
			if (!space.propertyFormats) space.propertyFormats = {};
			if (draft.numberFormat.mode === 'raw' && !draft.numberFormat.unit) {
				delete space.propertyFormats[draft.field];
			} else {
				space.propertyFormats[draft.field] = { ...draft.numberFormat };
			}
		}

		const cleaned: WidgetConfig = {
			...draft,
			title: resolveTitle(),
			span: clampWidgetSpan(draft.type, draft.span),
		};
		if (cleaned.filter && countFilterRules(cleaned.filter) === 0) {
			cleaned.filter = undefined;
		}
		if (!cleaned.accentColor || !hexToHsl(cleaned.accentColor)) {
			cleaned.accentColor = undefined;
		}
		if (cleaned.type !== 'crosstab') {
			cleaned.secondaryField = undefined;
		}
		if (cleaned.type !== 'activity') {
			cleaned.activityMeasure = undefined;
			cleaned.activityMeasureField = undefined;
		} else {
			if (!cleaned.activityMeasure || cleaned.activityMeasure === 'count') {
				cleaned.activityMeasure = undefined;
				cleaned.activityMeasureField = undefined;
			} else if (cleaned.activityMeasure === 'avg') {
				cleaned.stackByField = undefined;
			}
		}

		await onSave(cleaned);
		close();
	};

	const makeLabel = (parent: HTMLElement, text: string): HTMLElement =>
		parent.createDiv({ text, cls: 'bc-mono bc-wb-field-lbl' });

	const syncCompatibleField = () => {
		if (draft.type === 'coverage' || isAddonWidgetType(draft.type)) {
			draft.field = '__schema__';
			draft.alternateFields = undefined;
			draft.span = clampWidgetSpan(draft.type, draft.span);
			return;
		}
		const compatible = getBuilderCompatibleProperties(draft.type);
		if (compatible.length > 0 && !compatible.some(p => p.key === draft.field)) {
			draft.field = compatible[0].key;
		} else if (!compatible.length && draft.type !== 'formula') {
			draft.field = '';
		}
		if (draft.alternateFields?.length) {
			const compatKeys = new Set(compatible.map(p => p.key));
			const filtered = draft.alternateFields.filter(k => k !== draft.field && compatKeys.has(k));
			draft.alternateFields = filtered.length ? filtered : undefined;
		}
		if (draft.type === 'metric') {
			const desc = schema.find(p => p.key === draft.field);
			const allowedAggs = getCompatibleAggregations(desc?.type);
			if (!draft.aggregation || !allowedAggs.includes(draft.aggregation)) {
				draft.aggregation = allowedAggs[0];
			}
		}
		if (draft.type === 'formula') {
			draft.aggregation = 'sum';
		}
		if (draft.type === 'progress' && draft.field) {
			const desc = schema.find(p => p.key === draft.field);
			if (desc?.type === 'boolean') {
				const cur = (draft.targetValue ?? '').toLowerCase();
				if (cur !== 'true' && cur !== 'false') draft.targetValue = 'true';
			} else {
				const entries = Aggregator.distribution(records, draft.field, { topN: 0, formulas: space.formulas }).allEntries;
				if (entries.length > 0) {
					const cur = (draft.targetValue ?? '').toLowerCase();
					const match = entries.find(e => e.label.toLowerCase() === cur);
					draft.targetValue = match ? match.label : entries[0].label;
				}
			}
		}
		if (draft.type === 'crosstab') {
			const secondary = getSecondaryFieldCandidates(draft.type, draft.field, getBuilderCompatibleProperties);
			if (!secondary.some(p => p.key === draft.secondaryField)) {
				draft.secondaryField = secondary[0]?.key;
			}
		}
		if (draft.type === 'activity') {
			const desc = schema.find(p => p.key === draft.field);
			if (desc?.type === 'number') {
				draft.resolution = 'yearly';
			}
			if (draft.activityMeasure === 'avg' || draft.activityMeasure === 'sum') {
				if (!draft.activityMeasureField || !numericProps.some(p => p.key === draft.activityMeasureField)) {
					draft.activityMeasureField = numericProps[0]?.key;
				}
				if (draft.activityMeasure === 'avg') {
					draft.stackByField = undefined;
				}
			}
		}
		draft.span = clampWidgetSpan(draft.type, draft.span);
	};

	syncCompatibleField();

	let previewTitleEl: HTMLSpanElement | null = null;
	let previewCardEl: HTMLElement | null = null;

	const syncSaveState = () => {
		const isFormulaInvalid = draft.type === 'formula' && !FormulaEngine.validateSyntax(draft.formulaExpr ?? '').valid;
		const isFieldMissing = draft.type !== 'coverage' && draft.type !== 'formula' && !isAddonWidgetType(draft.type) && !draft.field;
		saveBtn.disabled = isFormulaInvalid || isFieldMissing || isActivityMeasureMissingField() || isBivariateMissingSecondary();
	};

	const syncHeaderAndFooterChrome = () => {
		stepPickBtn.dataset.active = String(pickingType);
		stepConfigBtn.dataset.active = String(!pickingType);
		customizeBtn.classList.toggle('bc-hidden', !pickingType);

		headIco.empty();
		const icoName = pickingType ? 'layout-grid' : getWidgetTypeMeta(draft.type).icon;
		createIcon(headIco, icoName, 16);

		headSub.setText(
			pickingType
				? t('wb_sub_pick', { space: space.name, count: records.length.toLocaleString() })
				: t('wb_sub_config', { type: getWidgetTypeLabel(draft.type) }),
		);
	};

	const previewCtrl = createLivePreviewModalController(previewCol, (host) => {
		previewTitleEl = null;
		previewCardEl = null;

		const previewTop = host.createDiv('bc-wb3-preview-top');
		const kicker = previewTop.createSpan('bc-wb3-preview-kicker bc-mono');
		kicker.createSpan('bc-wb3-live-dot');
		kicker.createSpan({ text: t('wb_preview') });

		previewTop.createSpan({
			text: t('cols_unit', { n: `${draft.span} / 12` }),
			cls: 'bc-wb-span-badge bc-mono',
		});

		const stage = host.createDiv('bc-wb3-preview-stage');
		const card = stage.createDiv('bc-modal-preview-card bc-wb3-preview-card bc-scroll');
		previewCardEl = card;
		applyWidgetAccentVars(card, draft.accentColor, themeMode);

		const previewHeader = card.createDiv('bc-cell-header');
		const resolvedTitle = resolveTitle();
		previewTitleEl = previewHeader.createSpan({ text: resolvedTitle, cls: 'bc-cell-title' });
		const allPreviewFields = draft.alternateFields?.length
			? [draft.field, ...draft.alternateFields].filter(Boolean)
			: [];
		if (allPreviewFields.length > 1) {
			const tabRow = previewHeader.createDiv('bc-cell-field-tabs');
			allPreviewFields.forEach((f, idx) => {
				const tSpan = tabRow.createSpan({ text: f, cls: 'bc-cell-field-tab' });
				tSpan.dataset.active = String(idx === 0);
			});
		} else {
			const addonExt = isAddonWidgetType(draft.type) ? curioExtensions.getWidgetById(draft.type) : undefined;
			previewHeader.createSpan({
				text: addonExt ? addonExt.addonName : draft.field === '__schema__' ? t('prop_schema_label') : (draft.field || '—'),
				cls: 'bc-cell-field',
			});
		}

		const previewRecords = draft.filter && countFilterRules(draft.filter) > 0
			? QueryEngine.filterRecords(records, { viewFilters: draft.filter, formulas: space.formulas })
			: records;

		const previewBody = card.createDiv('bc-cell-body');
		renderWidgetBody({
			container: previewBody,
			config: { ...draft, title: resolvedTitle },
			space,
			records: previewRecords,
			schema,
			year,
			month,
			timeScope,
		}, false);

		// Quick-Setup Strip while in Type Gallery step (2-click Add to Grid!)
		if (pickingType) {
			const isAddon = isAddonWidgetType(draft.type);
			const compat = draft.type !== 'coverage' && draft.type !== 'formula' && !isAddon
				? getBuilderCompatibleProperties(draft.type)
				: [];
			const rule = getWidgetRule(draft.type);

			if (compat.length > 0 || (rule && rule.allowedSpans.length > 1)) {
				const qStrip = host.createDiv('bc-wb3-quick-strip');
				const qGrid = qStrip.createDiv(compat.length > 0 ? 'bc-wb3-quick-grid' : 'bc-wb3-quick-grid is-single');

				if (compat.length > 0) {
					const propCol = qGrid.createDiv();
					propCol.createDiv({ text: t('wb_quick_property'), cls: 'bc-wb3-quick-kicker bc-mono' });
					createEditorialDropdown({
						parent: propCol,
						fullWidth: true,
						mono: true,
						searchable: true,
						value: draft.field,
						options: compat.map(p => ({
							value: p.key,
							label: p.key,
							icon: getPropertyTypeIcon(p),
							meta: `${Math.round(p.coverage * 100)}%`,
						})),
						onChange: (val) => {
							draft.field = val;
							syncCompatibleField();
							renderPreview();
						},
					});
				}

				if (rule && rule.allowedSpans.length > 0) {
					const widthCol = qGrid.createDiv();
					widthCol.createDiv({ text: t('wb_quick_width'), cls: 'bc-wb3-quick-kicker bc-mono' });
					const chips = widthCol.createDiv('bc-wb3-quick-spans');
					for (const sp of rule.allowedSpans) {
						const btn = chips.createEl('button', {
							type: 'button',
							text: String(sp),
							cls: 'bc-wb3-quick-span-btn bc-mono',
							attr: { 'aria-label': t('cols_unit', { n: sp }) },
						});
						btn.dataset.active = String(draft.span === sp);
						btn.onclick = () => {
							draft.span = sp;
							renderPreview();
						};
					}
				}
			}
		}

		syncSaveState();
		footMeta.setText(`${getWidgetTypeLabel(draft.type)} · ${t('cols_unit', { n: `${draft.span} / 12` })}`);
	}, 150);
	modal.onDispose(previewCtrl.dispose);

	const renderPreview = () => previewCtrl.renderNow();
	const schedulePreview = () => previewCtrl.schedule();

	const switchStep = (nextPicking: boolean) => {
		if (pickingType === nextPicking) return;
		pickingType = nextPicking;
		formCol.scrollTop = 0;
		renderForm();
		renderPreview();
	};

	stepPickBtn.onclick = () => switchStep(true);
	stepConfigBtn.onclick = () => switchStep(false);
	customizeBtn.onclick = () => switchStep(false);

	const renderForm = () => {
		const prevScrollTop = formCol.scrollTop;
		formCol.empty();
		syncHeaderAndFooterChrome();

		if (pickingType) {
			const addonWidgets = curioExtensions.getWidgetsFor(space, records);
			renderWidgetTypePicker({
				parent: formCol,
				activeType: draft.type,
				activeCategory,
				searchQuery,
				addonWidgets,
				getCompatibleProperties: getBuilderCompatibleProperties,
				onSelectCategory: (cat) => {
					activeCategory = cat;
					renderForm();
				},
				onSearchChange: (q) => {
					searchQuery = q;
				},
				onSelectType: (wt) => {
					draft.type = wt;
					applyDefaultStyleForType(wt);
					const defRule = getWidgetRule(wt);
					if (!editing && defRule) {
						draft.span = defRule.defaultSpan;
					}
					syncCompatibleField();
					renderForm();
					renderPreview();
				},
				onCommitType: (wt) => {
					draft.type = wt;
					applyDefaultStyleForType(wt);
					const defRule = getWidgetRule(wt);
					if (!editing && defRule) {
						draft.span = defRule.defaultSpan;
					}
					pickingType = false;
					activeTab = 'data';
					formCol.scrollTop = 0;
					syncCompatibleField();
					renderForm();
					renderPreview();
				},
			});
			if (prevScrollTop > 0) formCol.scrollTop = prevScrollTop;
			return;
		}

		// Compact Active Type Card
		renderActiveWidgetTypeBar({
			parent: formCol,
			type: draft.type,
			onChangeType: () => switchStep(true),
		});

		// Clean 2-Tab Config Switcher (Data & Measure | Display & Layout)
		const tabHost = formCol.createDiv('bc-wb-tab-host');
		createEditorialSegmented<BuilderTab>({
			parent: tabHost,
			fullWidth: true,
			value: activeTab,
			options: [
				{ value: 'data', label: t('wb_tab_data'), icon: 'layers' },
				{ value: 'display', label: t('wb_tab_display'), icon: 'sliders-horizontal' },
			],
			onChange: (nextTab) => {
				activeTab = nextTab;
				formCol.scrollTop = 0;
				renderForm();
			},
		});

		const tabCtx: WidgetConfigTabsContext = {
			formCol,
			draft,
			space,
			records,
			schema,
			numericProps,
			themeMode,
			applyFormatToSpace,
			filterExpanded,
			colorPickerExpanded,
			filterSuggestionCache,
			tabDrillTarget,
			getCompatibleProperties: getBuilderCompatibleProperties,
			makeLabel,
			onTitleInput: (nextTitle) => {
				draft.title = nextTitle;
				if (previewTitleEl) {
					previewTitleEl.setText(resolveTitle());
				}
			},
			onSyncCompatibleField: syncCompatibleField,
			onSyncSaveState: syncSaveState,
			onToggleFilterExpanded: (expanded) => { filterExpanded = expanded; },
			onToggleColorPickerExpanded: (expanded) => { colorPickerExpanded = expanded; },
			onLiveColorPreview: (hex) => {
				if (previewCardEl) applyWidgetAccentVars(previewCardEl, hex, themeMode);
			},
			onToggleApplyFormatToSpace: (apply) => { applyFormatToSpace = apply; },
			onRenderForm: renderForm,
			onRenderPreview: renderPreview,
			onSchedulePreview: schedulePreview,
		};

		if (activeTab === 'data') {
			renderWidgetDataTab(tabCtx);
		} else {
			renderWidgetDisplayTab(tabCtx);
		}

		if (prevScrollTop > 0) {
			formCol.scrollTop = prevScrollTop;
		}
	};

	renderForm();
	renderPreview();
}
