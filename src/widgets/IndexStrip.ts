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
import { safeStr } from '../core/utils';
import { attachListDragReorder, createIcon } from '../ui/primitives';
import { openIndexMetricModal, type SmartCardOption } from '../ui/IndexMetricModal';
import { formatLocaleNumber, t } from '../i18n';

export { openIndexMetricModal, type SmartCardOption };

const INDEX_ACCENTS = ['var(--bc-s1)', 'var(--bc-s2)', 'var(--bc-s3)', 'var(--bc-s4)', 'var(--bc-s5)'] as const;

function iconForAggregation(agg: MetricAggregation): string {
	switch (agg) {
		case 'percent_true': return 'check';
		case 'sum':          return 'sigma';
		case 'avg':          return 'star';
		case 'min':          return 'arrow-down';
		case 'max':          return 'arrow-up';
		case 'range':        return 'calendar';
		case 'distinct':     return 'layers';
		case 'formula':      return 'function-square';
		default:             return 'layout-grid';
	}
}

export function renderIndexStrip(params: {
	parent: HTMLElement;
	studioRoot: HTMLElement;
	space: SpaceConfig;
	items: IndexMetricConfig[];
	records: VaultRecord[];
	previousRecords?: VaultRecord[];
	previousPeriodLabel?: string;
	schema: PropertyDescriptor[];
	editMode: boolean;
	onSave: () => Promise<void>;
	onInspectField?: (field: string) => void;
	onInspectMetric?: (ix: IndexMetricConfig) => void;
}): void {
	const {
		parent,
		studioRoot,
		space,
		items,
		records,
		previousRecords,
		previousPeriodLabel,
		schema,
		editMode,
		onSave,
		onInspectField,
		onInspectMetric,
	} = params;
	if (!items.length && !editMode) return;

	const strip = parent.createDiv('bc-index-strip');
	let draggedMetricId: string | null = null;

	items.forEach((ix, ixIdx) => {
		const isAddonMetric = Boolean(ix.addonMetricId);
		const addonExt = isAddonMetric ? curioExtensions.getIndexMetricById(ix.addonMetricId) : undefined;
		if (isAddonMetric && !addonExt && !editMode) return;

		let displayVal: string;
		let numericVal = 0;
		let addonSub: string | undefined;
		let addonAccent = false;

		if (isAddonMetric) {
			if (addonExt) {
				try {
					const computed = addonExt.compute({ space, records });
					displayVal = computed.display;
					addonSub = computed.sub;
					addonAccent = Boolean(computed.accent);
				} catch {
					displayVal = '—';
				}
			} else {
				displayVal = '—';
				addonSub = t('addon_unavailable');
			}
		} else {
			const fmt = resolvePropertyFormat(space, ix.field, undefined, ix.unit);
			const res = Aggregator.computeMetric(
				records,
				ix.field,
				ix.aggregation,
				ix.formulaExpr,
				space.formulas,
				ix.unit,
				fmt,
			);
			displayVal = res.display;
			numericVal = res.numericValue;
		}

		const accent = INDEX_ACCENTS[ixIdx % INDEX_ACCENTS.length];
		const cell = strip.createDiv('bc-index-cell');
		cell.style.setProperty('--ix-accent', accent);
		if (addonAccent) cell.addClass('is-addon-accent');

		const topRow = cell.createDiv('bc-index-label-row');
		const titleGroup = topRow.createDiv('bc-index-title-group');
		if (editMode) {
			const grip = titleGroup.createSpan({ cls: 'bc-drag-grip' });
			createIcon(grip, 'grip-vertical', 12);
		}
		const labelText = !isAddonMetric && ix.aggregation === 'formula' ? `${ix.label} · ƒ` : ix.label;
		titleGroup.createSpan({ text: labelText, cls: 'bc-index-label', attr: { title: ix.label } });

		if (editMode) {
			attachListDragReorder({
				el: cell,
				container: strip,
				id: ix.id,
				getDraggedId: () => draggedMetricId,
				setDraggedId: (id) => { draggedMetricId = id; },
				onReorder: async (fromId, toId) => {
					const fromIdx = items.findIndex(x => x.id === fromId);
					const toIdx = items.findIndex(x => x.id === toId);
					if (fromIdx < 0 || toIdx < 0) return;
					const [moved] = items.splice(fromIdx, 1);
					items.splice(toIdx, 0, moved);
					await onSave();
				},
			});

			const openEdit = () => {
				openIndexMetricModal({
					studioRoot,
					space,
					records,
					schema,
					initial: ix,
					onSaveMetric: async (updated) => {
						const idx = items.findIndex(x => x.id === ix.id);
						if (idx >= 0) items[idx] = updated;
						await onSave();
					},
				});
			};

			const actions = topRow.createDiv('bc-index-actions');
			const editBtn = actions.createEl('button', {
				type: 'button',
				cls: 'bc-span-chip',
				attr: { 'aria-label': t('ix_edit_btn') },
			});
			createIcon(editBtn, 'pencil', 12);
			editBtn.classList.add('bc-s-208');
			editBtn.onclick = (e) => {
				e.stopPropagation();
				openEdit();
			};

			const delBtn = actions.createEl('button', {
				type: 'button',
				cls: 'bc-span-chip bc-btn-danger',
				attr: { 'aria-label': t('remove_widget') },
			});
			createIcon(delBtn, 'x', 12);
			delBtn.classList.add('bc-s-208');
			delBtn.onclick = async (e) => {
				e.stopPropagation();
				const idx = items.findIndex(x => x.id === ix.id);
				if (idx >= 0) items.splice(idx, 1);
				await onSave();
			};

			cell.ondblclick = () => openEdit();
		} else {
			createIcon(topRow, addonExt?.icon ?? iconForAggregation(ix.aggregation), 13, 'bc-index-ico');
			if (isAddonMetric && addonExt?.onClick) {
				cell.classList.add('is-clickable');
				cell.onclick = () => addonExt.onClick?.({
					space,
					openAddonView: (viewId, p, drill) => curioExtensions.openAddonView(viewId, p, drill),
				});
			} else if (!isAddonMetric && (onInspectMetric || (ix.field && onInspectField))) {
				cell.classList.add('is-clickable');
				cell.onclick = () => {
					if (onInspectMetric) onInspectMetric(ix);
					else if (ix.field) onInspectField?.(ix.field);
				};
			}
		}

		const valRow = cell.createDiv('bc-index-val-row');
		valRow.createDiv({
			text: displayVal,
			cls: 'bc-index-value',
			attr: { title: displayVal },
		});

		if (!isAddonMetric && ix.showComparison && previousRecords && previousPeriodLabel && ix.aggregation !== 'range') {
			const fmt = resolvePropertyFormat(space, ix.field, undefined, ix.unit);
			const prevRes = Aggregator.computeMetric(
				previousRecords,
				ix.field,
				ix.aggregation,
				ix.formulaExpr,
				space.formulas,
				ix.unit,
				fmt,
			);
			const delta = Aggregator.computePeriodDelta(
				numericVal,
				prevRes.numericValue,
				previousPeriodLabel,
				ix.aggregation === 'percent_true',
			);
			if (delta) {
				const dEl = valRow.createSpan({ text: delta.text, cls: 'bc-delta-badge bc-mono' });
				dEl.dataset.dir = delta.direction;
			}
		}

		// Editorial property/aggregation subtitle + hover Filter hint
		const subRow = cell.createDiv('bc-index-sub bc-mono');
		let subLabel: string;
		if (isAddonMetric) {
			subLabel = addonSub ?? addonExt?.addonName ?? '';
		} else if (ix.aggregation === 'percent_true' && ix.field) {
			let trueCnt = 0;
			for (const r of records) {
				const v = FormulaEngine.getRecordValue(r, ix.field, space.formulas);
				if (v === true || safeStr(v).toLowerCase() === 'true') trueCnt++;
			}
			subLabel = `${ix.field} · ${formatLocaleNumber(trueCnt)} / ${formatLocaleNumber(records.length)}`;
		} else if (ix.aggregation === 'formula') {
			subLabel = ix.formulaExpr ? ix.formulaExpr.slice(0, 22) : t('agg_formula');
		} else {
			const aggTxt = t(`agg_${ix.aggregation}` as Parameters<typeof t>[0]);
			subLabel = ix.field ? `${ix.field} · ${aggTxt}` : aggTxt;
		}
		subRow.createSpan({ text: subLabel, cls: 'bc-index-sub-txt', attr: { title: subLabel } });
		if (!editMode && ((isAddonMetric && addonExt?.onClick) || (!isAddonMetric && (onInspectMetric || (ix.field && onInspectField))))) {
			subRow.createSpan({ text: t('ix_filter_hint'), cls: 'bc-index-drill-hint' });
		}
	});

	if (editMode) {
		const addBtn = strip.createEl('button', {
			type: 'button',
			text: t('add_metric'),
			cls: 'bc-index-add',
		});
		addBtn.onclick = () => {
			openIndexMetricModal({
				studioRoot,
				space,
				records,
				schema,
				onSaveMetric: async (cfg) => {
					items.push(cfg);
					await onSave();
				},
			});
		};
	}
}
