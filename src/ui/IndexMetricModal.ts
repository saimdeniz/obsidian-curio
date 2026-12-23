import type {
	IndexMetricConfig,
	MetricAggregation,
	PropertyDescriptor,
	SpaceConfig,
	VaultRecord,
} from '../types';
import { Aggregator } from '../core/Aggregator';
import { curioExtensions } from '../core/ExtensionRegistry';
import { FormulaEngine } from '../core/FormulaEngine';
import { resolvePropertyFormat } from '../core/NumberFormat';
import { getCompatibleAggregations } from '../widgets/WidgetRegistry';
import {
	createEditorialDropdown,
	createEditorialToggle,
	createIcon,
	getPropertyTypeIcon,
} from './primitives';
import { createEditorialModal, createLivePreviewModalController } from './primitives/ModalShell';
import { uid } from '../settings/SettingsRenderer';
import { t, type I18nKey } from '../i18n';

export interface SmartCardOption<T extends string = string> {
	id: T;
	icon: string;
	label: string;
	previewValue: string;
	previewSub?: string;
	alreadyAdded?: boolean;
	propertyPicker?: {
		label: string;
		value: string;
		options: string[];
		resolvePreview: (prop: string) => { value: string; sub: string };
	};
	textEditor?: {
		label: string;
		value: string;
		placeholder: string;
	};
}

export function openIndexMetricModal<T extends string = string>(params: {
	studioRoot: HTMLElement;
	space: SpaceConfig;
	records: VaultRecord[];
	schema: PropertyDescriptor[];
	initial?: IndexMetricConfig;
	onSaveMetric: (cfg: IndexMetricConfig) => Promise<void>;
	smartCards?: {
		mode: 'add' | 'edit';
		initialPreset?: T;
		presets: SmartCardOption<T>[];
		onSelectPreset: (presetId: T, extra?: { field?: string; text?: string }) => Promise<void>;
	};
}): void {
	const { studioRoot, space, records, schema, initial, onSaveMetric, smartCards } = params;
	const isEdit = smartCards ? smartCards.mode === 'edit' : Boolean(initial);
	const modalTitle = smartCards
		? (isEdit ? t('card_modal_edit') : t('card_modal_new'))
		: (initial ? t('ix_edit_title') : t('ix_new_title'));

	const modal = createEditorialModal({
		studioRoot,
		boxClass: 'bc-modal-index bc-wb-v2',
		title: modalTitle,
		titleFontSize: '17px',
	});
	const { box, close } = modal;

	const body = box.createDiv('bc-modal-body');
	const formCol = body.createDiv('bc-modal-form-col bc-scroll');
	const previewCol = body.createDiv('bc-modal-preview-col');

	const foot = box.createDiv('bc-modal-foot');
	const footHint = foot.createSpan({ cls: 'bc-mono' });
	footHint.classList.add('bc-u-faint-xs');

	const footBtns = foot.createDiv();
	footBtns.classList.add('bc-s-86');

	const cBtn = footBtns.createEl('button', { type: 'button', text: t('cancel'), cls: 'bc-btn' });
	cBtn.onclick = close;

	const sBtn = footBtns.createEl('button', { type: 'button', text: t('save'), cls: 'bc-btn bc-btn-accent' });

	// Active card kind: either a Smart Card preset ID or 'custom'
	const defaultKind: string = smartCards
		? (smartCards.initialPreset
			?? (smartCards.mode === 'add'
				? (smartCards.presets.find(p => !p.alreadyAdded)?.id ?? 'custom')
				: 'custom'))
		: 'custom';
	let selectedKind: string = defaultKind;
	let pickingType = Boolean(smartCards && smartCards.mode === 'add');
	let hasPickedOnce = Boolean(!smartCards || smartCards.mode === 'edit');

	// Per-preset editable state (category field / bio text)
	const presetFields = new Map<string, string>();
	const presetTexts = new Map<string, string>();
	if (smartCards) {
		for (const p of smartCards.presets) {
			if (p.propertyPicker) presetFields.set(p.id, p.propertyPicker.value);
			if (p.textEditor) presetTexts.set(p.id, p.textEditor.value);
		}
	}

	let label = initial?.label ?? '';
	let field = initial?.field ?? '';
	let agg: MetricAggregation = initial?.aggregation ?? 'count';
	let formulaExpr = initial?.formulaExpr ?? '';
	let unit = initial?.unit ?? '';
	let showComparison = Boolean(initial?.showComparison);
	let addonMetricId = initial?.addonMetricId ?? '';
	const addonMetrics = !smartCards ? curioExtensions.getIndexMetricsFor(space, records) : [];
	let addonPickerOpen = Boolean(addonMetricId && addonMetrics.length > 0);

	const firstNum = schema.find(p => p.kind === 'note' && p.type === 'number');
	const firstCat = schema.find(p => p.kind === 'note' && (p.type === 'text' || p.type === 'list'));

	const makeLabel = (parent: HTMLElement, text: string): HTMLElement =>
		parent.createDiv({ text, cls: 'bc-mono bc-wb-field-lbl' });

	const getCustomIcon = (): string =>
		agg === 'formula' ? 'sigma'
			: agg === 'percent_true' ? 'percent'
			: 'gauge';

	const resolvePresetPreview = (p: SmartCardOption<T>): { value: string; sub: string; isBio: boolean; hasBioText: boolean } => {
		let pv = p.previewValue;
		let ps = p.previewSub ?? '';
		let hasBioText = false;
		if (p.propertyPicker) {
			const chosen = presetFields.get(p.id) ?? p.propertyPicker.value;
			const resolved = p.propertyPicker.resolvePreview(chosen);
			pv = resolved.value;
			ps = resolved.sub;
		} else if (p.textEditor) {
			const txt = (presetTexts.get(p.id) ?? p.textEditor.value).trim();
			hasBioText = Boolean(txt);
			pv = txt || p.previewValue;
		}
		return { value: pv, sub: ps, isBio: Boolean(p.textEditor), hasBioText };
	};

	let previewLabelEl: HTMLSpanElement | null = null;
	const formatPreviewLabel = () => {
		const resolvedLabel = label.trim() || field || space.name;
		return agg === 'formula' ? `${resolvedLabel} · ƒ` : resolvedLabel;
	};

	const previewCtrl = createLivePreviewModalController(previewCol, (host) => {
		previewLabelEl = null;

		const previewTop = host.createDiv('bc-wb-preview-head');
		const lbl = previewTop.createSpan({ text: t('wb_preview'), cls: 'bc-mono bc-wb-field-lbl' });
		lbl.classList.add('bc-u-mb-0');

		if (smartCards && selectedKind !== 'custom') {
			const p = smartCards.presets.find(x => x.id === selectedKind);
			if (!p) return;
			const resolved = resolvePresetPreview(p);

			previewTop.createSpan({
				text: p.label,
				cls: 'bc-wb-span-badge bc-mono',
			});

			const canvas = host.createDiv('bc-modal-preview-card bc-ix-preview-canvas');
			const card = canvas.createDiv('bc-ix-preview-card');

			const topRow = card.createDiv('bc-ix-preview-top');
			topRow.createSpan({ text: p.label, cls: 'bc-ix-preview-lbl bc-mono', attr: { title: p.label } });
			const icoWrap = topRow.createSpan('bc-ix-preview-ico');
			createIcon(icoWrap, p.icon, 13);

			if (resolved.isBio) {
				const bioEl = card.createDiv({ text: resolved.value, cls: 'bc-bento-bio' });
				if (!resolved.hasBioText) bioEl.classList.add('bc-text-faint');
			} else {
				card.createDiv({ text: resolved.value, cls: 'bc-display bc-ix-preview-val', attr: { title: resolved.value } });
			}

			if (resolved.sub) {
				card.createDiv({ text: resolved.sub, cls: 'bc-mono bc-ix-preview-sub', attr: { title: resolved.sub } });
			}

			footHint.setText(resolved.sub ? `${p.label} · ${resolved.sub}` : p.label);
			sBtn.disabled = false;
			return;
		}

		if (!smartCards && addonMetricId) {
			const am = addonMetrics.find(x => x.id === addonMetricId) ?? curioExtensions.getIndexMetricById(addonMetricId);
			const computed = am ? am.compute({ space, records }) : { display: '—', sub: t('addon_unavailable') };
			previewTop.createSpan({
				text: am ? am.addonName : t('ix_addons_preset'),
				cls: 'bc-wb-span-badge bc-mono',
			});

			const canvas = host.createDiv('bc-modal-preview-card bc-ix-preview-canvas');
			const card = canvas.createDiv('bc-ix-preview-card');
			const topRow = card.createDiv('bc-ix-preview-top');
			previewLabelEl = topRow.createSpan({
				text: label.trim() || am?.label || space.name,
				cls: 'bc-ix-preview-lbl bc-mono',
			});
			const icoWrap = topRow.createSpan('bc-ix-preview-ico');
			createIcon(icoWrap, am?.icon ?? 'puzzle', 13);

			card.createDiv({ text: computed.display, cls: 'bc-display bc-ix-preview-val', attr: { title: computed.display } });
			if (computed.sub) {
				card.createDiv({ text: computed.sub, cls: 'bc-mono bc-ix-preview-sub', attr: { title: computed.sub } });
			}
			canvas.createDiv({ text: am?.description ?? t('ix_desc'), cls: 'bc-ix-preview-caption' });
			footHint.setText(addonMetricId);
			sBtn.disabled = !am;
			return;
		}

		const fmt = resolvePropertyFormat(space, field, undefined, unit.trim() || undefined);
		const res = Aggregator.computeMetric(
			records,
			field,
			agg,
			formulaExpr,
			space.formulas,
			unit.trim() || undefined,
			fmt,
		);

		const aggLabel = t(`agg_${agg}` as I18nKey);
		previewTop.createSpan({
			text: smartCards ? `${t('card_custom_group')} · ${aggLabel}` : aggLabel,
			cls: 'bc-wb-span-badge bc-mono',
		});

		const canvas = host.createDiv('bc-modal-preview-card bc-ix-preview-canvas');
		const card = canvas.createDiv('bc-ix-preview-card');

		const topRow = card.createDiv('bc-ix-preview-top');
		previewLabelEl = topRow.createSpan({
			text: formatPreviewLabel(),
			cls: 'bc-ix-preview-lbl bc-mono',
		});
		const icoWrap = topRow.createSpan('bc-ix-preview-ico');
		createIcon(icoWrap, getCustomIcon(), 13);

		card.createDiv({ text: res.display, cls: 'bc-display bc-ix-preview-val', attr: { title: res.display } });
		card.createDiv({
			text: field || aggLabel,
			cls: 'bc-mono bc-ix-preview-sub',
			attr: { title: field || aggLabel },
		});

		if (!smartCards) {
			canvas.createDiv({ text: t('ix_desc'), cls: 'bc-ix-preview-caption' });
		}

		footHint.setText(`${field || t('ix_all_notes')} · ${aggLabel}`);
		sBtn.disabled = agg === 'formula' && !FormulaEngine.validateSyntax(formulaExpr).valid;
	}, 150);
	modal.onDispose(previewCtrl.dispose);

	const renderPreview = () => previewCtrl.renderNow();
	const schedulePreview = () => previewCtrl.schedule();

	const renderTypePicker = () => {
		if (!smartCards) return;

		const headRow = formCol.createDiv('bc-wb-picker-head');
		const heading = headRow.createSpan({ text: modalTitle, cls: 'bc-mono bc-wb-field-lbl' });
		heading.classList.add('bc-u-mb-0');

		if (hasPickedOnce) {
			const backBtn = headRow.createEl('button', { type: 'button', cls: 'bc-btn bc-wb-back-btn' });
			createIcon(backBtn, 'arrow-left', 13);
			backBtn.createSpan({ text: t('nav_back') });
			backBtn.onclick = () => {
				pickingType = false;
				formCol.scrollTop = 0;
				renderForm();
			};
		}

		const typeGrid = formCol.createDiv('bc-wb-type-grid');

		for (const p of smartCards.presets) {
			const isSelected = selectedKind === p.id;
			const isDisabled = Boolean(p.alreadyAdded && p.id !== smartCards.initialPreset);
			const resolved = resolvePresetPreview(p);
			const hasConfig = Boolean(p.propertyPicker || p.textEditor);

			const btn = typeGrid.createEl('button', {
				type: 'button',
				cls: 'bc-wb-type-card',
			});
			btn.dataset.active = String(isSelected);
			if (isDisabled) {
				btn.dataset.disabled = 'true';
				btn.disabled = true;
			}

			const topRow = btn.createDiv('bc-wb-type-top');
			const titleWrap = topRow.createDiv('bc-wb-type-title-wrap');
			createIcon(titleWrap, p.icon, 14);
			titleWrap.createSpan({ text: p.label, cls: 'bc-wb-type-name' });
			if (!resolved.isBio && resolved.value) {
				topRow.createSpan({
					text: resolved.value,
					cls: 'bc-wb-type-badge bc-mono',
					attr: { title: resolved.value },
				});
			}

			const descText = resolved.isBio ? resolved.value : (resolved.sub || resolved.value);
			if (descText) {
				btn.createDiv({ text: descText, cls: 'bc-wb-type-desc' });
			}

			btn.onclick = () => {
				if (isDisabled) return;
				selectedKind = p.id;
				hasPickedOnce = true;
				if (hasConfig || smartCards.mode === 'edit') {
					pickingType = false;
					formCol.scrollTop = 0;
				}
				renderForm();
				renderPreview();
			};
		}

		// Custom Metric card
		const customBtn = typeGrid.createEl('button', {
			type: 'button',
			cls: 'bc-wb-type-card',
		});
		customBtn.dataset.active = String(selectedKind === 'custom');

		const cTop = customBtn.createDiv('bc-wb-type-top');
		const cTitleWrap = cTop.createDiv('bc-wb-type-title-wrap');
		createIcon(cTitleWrap, 'sliders-horizontal', 14);
		cTitleWrap.createSpan({ text: t('card_custom_group'), cls: 'bc-wb-type-name' });
		cTop.createSpan({ text: t(`agg_${agg}` as I18nKey), cls: 'bc-wb-type-badge bc-mono' });
		customBtn.createDiv({ text: t('ix_desc'), cls: 'bc-wb-type-desc' });

		customBtn.onclick = () => {
			selectedKind = 'custom';
			hasPickedOnce = true;
			pickingType = false;
			formCol.scrollTop = 0;
			renderForm();
			renderPreview();
		};
	};

	const renderActiveTypeBar = () => {
		if (!smartCards) return;

		const isCustom = selectedKind === 'custom';
		const preset = !isCustom ? smartCards.presets.find(x => x.id === selectedKind) : undefined;
		const resolved = preset ? resolvePresetPreview(preset) : null;

		const typeBar = formCol.createDiv('bc-wb-type-bar');
		const iconBox = typeBar.createDiv('bc-wb-type-bar-icon');
		createIcon(iconBox, preset ? preset.icon : 'sliders-horizontal', 15);

		const info = typeBar.createDiv('bc-wb-type-bar-info');
		const infoHead = info.createDiv('bc-wb-type-bar-head');
		infoHead.createSpan({
			text: preset ? preset.label : t('card_custom_group'),
			cls: 'bc-wb-type-bar-name',
		});

		const badgeText = preset
			? (!resolved?.isBio ? (resolved?.value ?? '') : '')
			: t(`agg_${agg}` as I18nKey);
		if (badgeText) {
			infoHead.createSpan({
				text: badgeText,
				cls: 'bc-wb-type-bar-badge bc-mono',
				attr: { title: badgeText },
			});
		}

		const descText = preset
			? (resolved?.isBio ? resolved.value : (resolved?.sub || space.name))
			: (field || t('ix_all_notes'));
		info.createDiv({ text: descText, cls: 'bc-wb-type-bar-desc' });

		const changeBtn = typeBar.createEl('button', {
			type: 'button',
			text: t('wb_change_type'),
			cls: 'bc-btn bc-wb-change-type-btn',
		});
		changeBtn.onclick = () => {
			pickingType = true;
			formCol.scrollTop = 0;
			renderForm();
		};
	};

	const renderForm = () => {
		const prevScrollTop = formCol.scrollTop;
		formCol.empty();

		if (smartCards && pickingType) {
			renderTypePicker();
			if (prevScrollTop > 0) formCol.scrollTop = prevScrollTop;
			return;
		}

		if (smartCards) {
			renderActiveTypeBar();
		}

		if (smartCards && selectedKind !== 'custom') {
			const p = smartCards.presets.find(x => x.id === selectedKind);
			if (!p) return;
			if (p.propertyPicker && p.propertyPicker.options.length > 0) {
				const wrap = formCol.createDiv();
				makeLabel(wrap, p.propertyPicker.label);
				createEditorialDropdown({
					parent: wrap,
					fullWidth: true,
					mono: true,
					searchable: true,
					value: presetFields.get(p.id) ?? p.propertyPicker.value,
					options: p.propertyPicker.options.map(v => ({ value: v, label: v })),
					onChange: (v) => {
						presetFields.set(p.id, v);
						renderForm();
						renderPreview();
					},
				});
			}
			if (p.textEditor) {
				const wrap = formCol.createDiv();
				makeLabel(wrap, p.textEditor.label);
				const inp = wrap.createEl('input', {
					type: 'text',
					cls: 'bc-input',
					placeholder: p.textEditor.placeholder,
					value: presetTexts.get(p.id) ?? p.textEditor.value,
				});
				inp.classList.add('bc-w-full');
				inp.oninput = () => {
					presetTexts.set(p.id, inp.value);
					renderPreview();
				};
			}
			if (prevScrollTop > 0) formCol.scrollTop = prevScrollTop;
			return;
		}

		// Quick Presets
		const preWrap = formCol.createDiv();
		makeLabel(preWrap, t('ix_presets'));
		const preRow = preWrap.createDiv('bc-schema-chips');

		const presets: { label: string; apply: () => void }[] = [
			{
				label: t('agg_count'),
				apply: () => { field = ''; agg = 'count'; label = space.name; },
			},
			...(firstCat ? [{
				label: `${t('agg_distinct')} · ${firstCat.key}`,
				apply: () => { field = firstCat.key; agg = 'distinct'; label = firstCat.key; },
			}] : []),
			...(firstNum ? [{
				label: `${t('agg_avg')} · ${firstNum.key}`,
				apply: () => { field = firstNum.key; agg = 'avg'; label = `${t('ix_avg_prefix')} ${firstNum.key}`; },
			}] : []),
			{
				label: t('agg_formula'),
				apply: () => { field = firstNum?.key ?? ''; agg = 'formula'; label = t('ix_formula_default'); },
			},
		];

		for (const p of presets) {
			const b = preRow.createEl('button', { type: 'button', text: p.label, cls: 'bc-span-chip' });
			b.onclick = () => {
				addonPickerOpen = false;
				addonMetricId = '';
				p.apply();
				renderForm();
				renderPreview();
			};
		}

		if (addonMetrics.length > 0) {
			const addonPreBtn = preRow.createEl('button', {
				type: 'button',
				text: `${t('ix_addons_preset')} (${addonMetrics.length})`,
				cls: 'bc-span-chip',
			});
			addonPreBtn.dataset.active = String(addonPickerOpen);
			addonPreBtn.onclick = () => {
				addonPickerOpen = !addonPickerOpen;
				if (addonPickerOpen && !addonMetricId) {
					addonMetricId = addonMetrics[0].id;
					label = addonMetrics[0].label;
				} else if (!addonPickerOpen) {
					addonMetricId = '';
				}
				renderForm();
				renderPreview();
			};
		}

		if (addonPickerOpen && addonMetrics.length > 0) {
			const grid = formCol.createDiv('bc-ix-addon-grid');
			for (const am of addonMetrics) {
				const computed = am.compute({ space, records });
				const optBtn = grid.createEl('button', { type: 'button', cls: 'bc-ix-addon-opt' });
				optBtn.dataset.active = String(addonMetricId === am.id);
				const top = optBtn.createDiv('bc-ix-addon-opt-top');
				top.createSpan({ text: am.label, cls: 'bc-ix-addon-opt-lbl' });
				top.createSpan({ text: computed.display, cls: 'bc-mono bc-ix-addon-opt-val' });
				optBtn.createDiv({ text: am.description, cls: 'bc-ix-addon-opt-desc' });
				optBtn.onclick = () => {
					addonMetricId = am.id;
					label = am.label;
					renderForm();
					renderPreview();
				};
			}

			const lWrapAddon = formCol.createDiv();
			makeLabel(lWrapAddon, t('ix_label'));
			const lInAddon = lWrapAddon.createEl('input', {
				type: 'text',
				cls: 'bc-input',
				placeholder: t('ix_label_placeholder'),
				value: label,
			});
			lInAddon.classList.add('bc-w-full');
			lInAddon.oninput = () => {
				label = lInAddon.value;
				if (previewLabelEl) previewLabelEl.setText(label.trim() || addonMetrics.find(x => x.id === addonMetricId)?.label || space.name);
			};

			if (prevScrollTop > 0) formCol.scrollTop = prevScrollTop;
			return;
		}

		// Short Label
		const lWrap = formCol.createDiv();
		makeLabel(lWrap, t('ix_label'));
		const lIn = lWrap.createEl('input', {
			type: 'text',
			cls: 'bc-input',
			placeholder: t('ix_label_placeholder'),
			value: label,
		});
		lIn.classList.add('bc-w-full');
		lIn.oninput = () => {
			label = lIn.value;
			if (previewLabelEl) {
				previewLabelEl.setText(formatPreviewLabel());
			}
		};

		// Property (always searchable)
		const pWrap = formCol.createDiv();
		makeLabel(pWrap, t('wb_property'));
		createEditorialDropdown({
			parent: pWrap,
			fullWidth: true,
			mono: true,
			searchable: true,
			value: field,
			options: [
				{ value: '', label: `${t('agg_count')} (${records.length})`, icon: 'layout-grid' },
				...schema.map(p => ({ value: p.key, label: p.key, icon: getPropertyTypeIcon(p) })),
			],
			onChange: (v) => {
				field = v;
				const desc = schema.find(p => p.key === field);
				const allowed = getCompatibleAggregations(desc?.type);
				if (!allowed.includes(agg)) agg = allowed[0];
				renderForm();
				renderPreview();
			},
		});

		// Calculation + Unit in 2-col row
		const desc = schema.find(p => p.key === field);
		const allowedAggs = getCompatibleAggregations(desc?.type);
		if (!allowedAggs.includes(agg)) agg = allowedAggs[0];

		const row2 = formCol.createDiv('bc-field-grid-2');

		const aWrap = row2.createDiv();
		makeLabel(aWrap, t('wb_aggregation'));
		createEditorialDropdown({
			parent: aWrap,
			fullWidth: true,
			searchable: true,
			value: agg,
			options: allowedAggs.map(a => ({ value: a, label: t(`agg_${a}` as I18nKey) })),
			onChange: (v) => {
				agg = v;
				renderForm();
				renderPreview();
			},
		});

		const uWrap = row2.createDiv();
		makeLabel(uWrap, t('wb_unit'));
		const uIn = uWrap.createEl('input', {
			type: 'text',
			cls: 'bc-input bc-mono',
			placeholder: t('wb_unit_placeholder'),
			value: unit,
		});
		uIn.classList.add('bc-w-full');
		uIn.oninput = () => { unit = uIn.value; schedulePreview(); };

		if (agg === 'formula') {
			const fWrap = formCol.createDiv();
			makeLabel(fWrap, t('wb_formula_expr'));
			const fIn = fWrap.createEl('input', {
				type: 'text',
				cls: 'bc-input bc-mono',
				placeholder: t('wb_formula_placeholder'),
				value: formulaExpr,
			});
			fIn.classList.add('bc-w-full');
			fIn.oninput = () => {
				formulaExpr = fIn.value;
				sBtn.disabled = agg === 'formula' && !FormulaEngine.validateSyntax(formulaExpr).valid;
				schedulePreview();
			};
		}

		if (!smartCards) {
			const cmpRow = formCol.createDiv('bc-wb-toggle-row');
			const cmpLbl = cmpRow.createDiv();
			cmpLbl.createDiv({ text: t('wb_compare_prev') }).classList.add('bc-u-text-sm');
			cmpLbl.createDiv({ text: t('wb_compare_prev_desc'), cls: 'bc-mono' }).classList.add('bc-u-faint-xxs');
			createEditorialToggle({
				parent: cmpRow,
				checked: showComparison,
				onChange: (on) => { showComparison = on; renderForm(); },
			});
		}

		if (prevScrollTop > 0) {
			formCol.scrollTop = prevScrollTop;
		}
	};

	sBtn.onclick = async () => {
		if (smartCards && selectedKind !== 'custom') {
			await smartCards.onSelectPreset(selectedKind as T, {
				field: presetFields.get(selectedKind),
				text: presetTexts.get(selectedKind),
			});
			close();
			return;
		}
		if (!smartCards && addonMetricId) {
			const am = addonMetrics.find(x => x.id === addonMetricId);
			if (!am) return;
			await onSaveMetric({
				id: initial?.id ?? uid('ix'),
				label: label.trim() || am.label,
				field: '',
				aggregation: 'count',
				addonMetricId: am.id,
			});
			close();
			return;
		}
		if (agg === 'formula' && !FormulaEngine.validateSyntax(formulaExpr).valid) return;
		await onSaveMetric({
			id: initial?.id ?? uid('ix'),
			label: label.trim() || field || space.name,
			field,
			aggregation: agg,
			formulaExpr: agg === 'formula' ? formulaExpr.trim() : undefined,
			unit: unit.trim() || undefined,
			showComparison: showComparison || undefined,
		});
		close();
	};

	renderForm();
	renderPreview();
}
