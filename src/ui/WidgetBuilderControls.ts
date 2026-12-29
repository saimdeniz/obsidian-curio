import type {
	BuiltinWidgetType,
	SpaceConfig,
	VaultRecord,
	WidgetConfig,
	WidgetType,
} from '../types';
import { curioExtensions } from '../core/ExtensionRegistry';
import { Aggregator } from '../core/Aggregator';
import {
	numberFormatFromPreset,
	numberFormatToPreset,
	resolvePropertyFormat,
} from '../core/NumberFormat';
import {
	closePopoverForHost,
	createAnchoredPopover,
	createEditorialCheckbox,
	createEditorialDropdown,
	createEditorialSegmented,
	createEditorialToggle,
	createIcon,
} from './primitives';
import { formatNumberCompact } from '../core/DateUtils';
import { t } from '../i18n';

/** Lucide icon + concise property-type compatibility hint for each built-in Widget Type. */
export const WIDGET_TYPE_META: Record<BuiltinWidgetType, { icon: string; typesBadge: string }> = {
	metric:       { icon: 'gauge',           typesBadge: 'any' },
	formula:      { icon: 'sigma',           typesBadge: 'num · expr' },
	progress:     { icon: 'percent',         typesBadge: 'bool · text' },
	distribution: { icon: 'pie-chart',       typesBadge: 'text · list' },
	score_dist:   { icon: 'bar-chart-2',     typesBadge: 'number' },
	last_30_days: { icon: 'activity',        typesBadge: 'date' },
	treemap:      { icon: 'layout-grid',     typesBadge: 'text · list' },
	activity:     { icon: 'bar-chart-3',     typesBadge: 'date' },
	weekday:      { icon: 'calendar-days',   typesBadge: 'date' },
	histogram:    { icon: 'bar-chart-2',     typesBadge: 'num · date' },
	funnel:       { icon: 'filter',          typesBadge: 'text · list' },
	heatmap:      { icon: 'grid',            typesBadge: 'date' },
	coverage:     { icon: 'check-circle-2',  typesBadge: 'schema' },
	ranking:      { icon: 'list-ordered',    typesBadge: 'num · text' },
	streak:       { icon: 'flame',           typesBadge: 'date' },
	crosstab:     { icon: 'table-2',         typesBadge: 'cat · date' },
};

export function getWidgetTypeMeta(type: WidgetType): { icon: string; typesBadge: string } {
	if (type.startsWith('addon:')) {
		const ext = curioExtensions.getWidgetById(type);
		return {
			icon: ext?.icon ?? 'puzzle',
			typesBadge: ext?.addonName ?? 'addon',
		};
	}
	return WIDGET_TYPE_META[type as BuiltinWidgetType];
}

/**
 * Renders the flexible Number Display / Unit Scaling section inside WidgetBuilderModal
 * (supports Minutes -> Hours / h m / Days, Seconds -> Min / Hours, or Custom ÷/× scale)
 * plus an optional "Apply across Space" toggle that persists to `space.propertyFormats[field]`.
 */
export function renderNumberFormatSection(params: {
	parent: HTMLElement;
	space: SpaceConfig;
	draft: WidgetConfig;
	applyToSpace: boolean;
	onToggleApplyToSpace: (v: boolean) => void;
	onChange: () => void;
	onRebuildForm: () => void;
	makeLabel: (parent: HTMLElement, text: string) => HTMLElement;
}): void {
	const { parent, space, draft, applyToSpace, onToggleApplyToSpace, onChange, onRebuildForm, makeLabel } = params;
	const sec = parent.createDiv('bc-wb-subbox');
	makeLabel(sec, t('wb_num_format'));

	const effective = resolvePropertyFormat(space, draft.field, draft.numberFormat, draft.unit);
	const preset = numberFormatToPreset(effective);

	createEditorialDropdown({
		parent: sec,
		fullWidth: true,
		mono: true,
		value: preset,
		options: [
			{ value: 'raw',    label: t('fmt_raw') },
			{ value: 'min_h',  label: t('fmt_min_h') },
			{ value: 'min_hm', label: t('fmt_min_hm') },
			{ value: 'min_d',  label: t('fmt_min_d') },
			{ value: 'sec_h',  label: t('fmt_sec_h') },
			{ value: 'sec_m',  label: t('fmt_sec_m') },
			{ value: 'custom', label: t('fmt_custom_scale') },
		],
		onChange: (val) => {
			draft.numberFormat = numberFormatFromPreset(val, effective);
			onRebuildForm();
			onChange();
		},
	});

	if (preset === 'custom') {
		const cur = draft.numberFormat ?? numberFormatFromPreset('custom', effective);
		const row = sec.createDiv('bc-field-grid-2');
		row.classList.add('bc-s-82');

		const divCol = row.createDiv();
		const divLbl = divCol.createDiv({ text: t('fmt_divisor'), cls: 'bc-mono' });
		divLbl.classList.add('bc-s-151');
		const divIn = divCol.createEl('input', {
			type: 'number',
			cls: 'bc-input bc-mono',
			placeholder: '60',
			value: String(cur.divisor ?? 60),
		});
		divIn.classList.add('bc-w-full');
		divIn.oninput = () => {
			const n = Number(divIn.value);
			draft.numberFormat = { ...cur, mode: 'custom_scale', divisor: n && isFinite(n) ? n : 1 };
			onChange();
		};

		const unitCol = row.createDiv();
		const unitLbl = unitCol.createDiv({ text: t('wb_unit'), cls: 'bc-mono' });
		unitLbl.classList.add('bc-s-151');
		const unitIn = unitCol.createEl('input', {
			type: 'text',
			cls: 'bc-input bc-mono',
			placeholder: t('wb_unit_short_ph'),
			value: cur.unit ?? '',
		});
		unitIn.classList.add('bc-w-full');
		unitIn.oninput = () => {
			draft.numberFormat = { ...cur, mode: 'custom_scale', unit: unitIn.value.trim() };
			onChange();
		};
	}

	if (draft.field && draft.field !== '__schema__' && draft.field !== 'file.name') {
		const row = sec.createDiv();
		row.classList.add('bc-s-152');
		const lbl = row.createSpan({ text: t('fmt_apply_space', { field: draft.field }), cls: 'bc-mono' });
		lbl.classList.add('bc-s-3');
		createEditorialToggle({
			parent: row,
			checked: applyToSpace,
			onChange: (on) => {
				onToggleApplyToSpace(on);
				onRebuildForm();
			},
		});
	}
}

/** Renders Top-N selector + Exclude Values chip picker for high-cardinality fields (e.g. tags). */
export function renderCategoryToolsSection(params: {
	parent: HTMLElement;
	draft: WidgetConfig;
	records: VaultRecord[];
	space: SpaceConfig;
	showTopN: boolean;
	onChange: () => void;
	onRebuildForm: () => void;
	makeLabel: (parent: HTMLElement, text: string) => HTMLElement;
}): void {
	const { parent, draft, records, space, showTopN, onChange, onRebuildForm, makeLabel } = params;

	if (showTopN) {
		const topSec = parent.createDiv();
		makeLabel(topSec, t('wb_top_n'));
		const row = topSec.createDiv('bc-schema-chips');
		const curTop = draft.topN === 0 ? 0 : (draft.topN ?? (draft.chartStyle === 'pills' ? 36 : draft.chartStyle === 'donut' ? 6 : 8));
		const presets: { val: number; lbl: string }[] = [
			{ val: 6,  lbl: '6' },
			{ val: 10, lbl: '10' },
			{ val: 25, lbl: '25' },
			{ val: 50, lbl: '50' },
			{ val: 0,  lbl: t('wb_top_all') },
		];
		for (const p of presets) {
			const btn = row.createEl('button', { type: 'button', text: p.lbl, cls: 'bc-span-chip' });
			btn.dataset.active = String(curTop === p.val);
			btn.onclick = () => {
				draft.topN = p.val;
				onRebuildForm();
				onChange();
			};
		}
	}

	if (!draft.field) return;
	const fullDist = Aggregator.distribution(records, draft.field, {
		topN: 0,
		formulas: space.formulas,
	});
	if (!fullDist.allEntries.length) return;

	type ValueFilterMode = 'all' | 'include' | 'exclude';
	const curMode: ValueFilterMode = draft.includeValues?.length
		? 'include'
		: draft.excludeValues?.length
		? 'exclude'
		: 'all';

	const vfSec = parent.createDiv('bc-wb-subbox');
	makeLabel(vfSec, t('wb_val_filter'));

	createEditorialSegmented<ValueFilterMode>({
		parent: vfSec,
		fullWidth: true,
		value: curMode,
		options: [
			{ value: 'all',     label: t('wb_val_all') },
			{ value: 'include', label: t('wb_val_include') },
			{ value: 'exclude', label: t('wb_val_exclude') },
		],
		onChange: (nextMode) => {
			if (nextMode === 'all') {
				draft.includeValues = undefined;
				draft.excludeValues = undefined;
			} else if (nextMode === 'include') {
				draft.excludeValues = undefined;
				if (!draft.includeValues?.length) {
					draft.includeValues = fullDist.allEntries.slice(0, 3).map(e => e.label);
				}
			} else {
				draft.includeValues = undefined;
				if (!draft.excludeValues?.length) {
					draft.excludeValues = [fullDist.allEntries[0].label];
				}
			}
			onRebuildForm();
			onChange();
		},
	});

	if (curMode === 'all') return;

	const isInclude = curMode === 'include';
	const getActiveList = () => (isInclude ? (draft.includeValues ?? []) : (draft.excludeValues ?? []));
	const setActiveList = (next: string[]) => {
		if (isInclude) {
			draft.includeValues = next.length ? next : undefined;
			draft.excludeValues = undefined;
		} else {
			draft.excludeValues = next.length ? next : undefined;
			draft.includeValues = undefined;
		}
	};

	const activeList = getActiveList();

	// Anchored Searchable Multi-Select Checklist Trigger (like Records -> Properties)
	const pickerRow = vfSec.createDiv();
	pickerRow.classList.add('bc-s-153');

	const popWrap = pickerRow.createDiv('bc-dropdown');
	popWrap.classList.add('bc-s-154');
	const pickBtn = popWrap.createEl('button', { type: 'button', cls: 'bc-btn bc-mono' });
	pickBtn.classList.add('bc-s-155');
	const pickLbl = pickBtn.createSpan({
		text: t('wb_val_select_btn', { count: activeList.length, total: fullDist.allEntries.length }),
	});
	pickLbl.classList.add('bc-u-ellipsis');
	createIcon(pickBtn, 'chevron-down', 13).classList.add('bc-s-156');

	pickBtn.onclick = (ev) => {
		ev.stopPropagation();
		if (closePopoverForHost(popWrap, 'wb-val-filter')) return;
		const pop = createAnchoredPopover({ host: popWrap, key: 'wb-val-filter', width: '286px' });
		let q = '';

		const sec = pop.el.createDiv('bc-pop-section');
		const searchIn = sec.createEl('input', {
			type: 'text',
			cls: 'bc-input',
			placeholder: t('dir_search_ph'),
		});
		searchIn.classList.add('bc-w-full');
		const list = sec.createDiv('bc-dropdown-list bc-scroll');

		const drawChecklist = () => {
			list.empty();
			const curSet = new Set(getActiveList().map(v => v.toLowerCase()));
			const shown = q
				? fullDist.allEntries.filter(e => e.label.toLowerCase().includes(q))
				: fullDist.allEntries;

			for (const entry of shown.slice(0, 120)) {
				const checked = curSet.has(entry.label.toLowerCase());
				const item = list.createEl('button', { type: 'button', cls: 'bc-dropdown-item bc-mono' });
				const left = item.createSpan();
				left.classList.add('bc-s-157');
				createEditorialCheckbox({ parent: left, checked });
				const txt = left.createSpan({ text: entry.label });
				txt.classList.add('bc-u-ellipsis');
				const cnt = item.createSpan({ text: formatNumberCompact(entry.value, 0) });
				cnt.classList.add('bc-s-141');

				item.onclick = (e) => {
					e.stopPropagation();
					const cur = [...getActiveList()];
					const idx = cur.findIndex(v => v.toLowerCase() === entry.label.toLowerCase());
					if (idx >= 0) cur.splice(idx, 1);
					else cur.push(entry.label);
					setActiveList(cur);
					pickLbl.setText(t('wb_val_select_btn', { count: cur.length, total: fullDist.allEntries.length }));
					drawChecklist();
					drawSelectedTray();
					onChange();
				};
			}
		};

		searchIn.oninput = () => { q = searchIn.value.trim().toLowerCase(); drawChecklist(); };
		drawChecklist();
		const win = parent.ownerDocument.defaultView ?? window;
		win.setTimeout(() => { if (searchIn.isConnected) searchIn.focus(); }, 15);
	};

	const clearBtn = pickerRow.createEl('button', {
		type: 'button',
		cls: 'bc-btn bc-btn-ghost bc-btn-danger bc-btn-icon',
		attr: { 'aria-label': t('wb_val_clear') },
	});
	createIcon(clearBtn, 'x', 13);
	clearBtn.onclick = () => {
		setActiveList([]);
		onRebuildForm();
		onChange();
	};

	// Bounded compact tray showing ONLY selected values (max-height: 74px, never pushes form down!)
	const tray = vfSec.createDiv('bc-val-tray bc-scroll');
	const drawSelectedTray = () => {
		tray.empty();
		const list = getActiveList();
		if (!list.length) {
			tray.classList.add('bc-hidden');
			return;
		}
		tray.classList.add('bc-s-158');
		for (const label of list) {
			const chip = tray.createEl('button', {
				type: 'button',
				cls: `bc-span-chip${isInclude ? '' : ' bc-chip-excluded'}`,
			});
			chip.dataset.active = 'true';
			chip.createSpan({ text: label });
			createIcon(chip, 'x', 12, '', true);
			chip.onclick = () => {
				const next = getActiveList().filter(v => v.toLowerCase() !== label.toLowerCase());
				setActiveList(next);
				onRebuildForm();
				onChange();
			};
		}
	};
	drawSelectedTray();
}
