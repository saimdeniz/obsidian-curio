import type {
	CalendarDimMode,
	CalendarLayoutMode,
	CalendarPreset,
	PropertyDescriptor,
	SpaceConfig,
} from '../../types';
import {
	attachSheetDragPhysics,
	type SheetDragController,
} from '../../ui/inspector/InspectorSheetDrag';
import {
	closeAllPopovers,
	createEditorialDropdown,
	createEditorialSegmented,
	createEditorialToggle,
	createIcon,
} from '../../ui/primitives';
import { t } from '../../i18n';

export interface CalendarMobileFiltersState {
	space: SpaceConfig;
	dateProps: string[];
	defaultDateField: string;
	schema: PropertyDescriptor[];
	activeDateField: string;
	secondaryDateField: string;
	layout: CalendarLayoutMode;
	searchQuery: string;
	showCovers: boolean;
	hasCoverRole: boolean;
	hideEmptyDays: boolean;
}

export interface CalendarMobileFiltersCallbacks {
	onChangeLayout: (layout: CalendarLayoutMode) => void | Promise<void>;
	onChangeDateField: (field: string) => void | Promise<void>;
	onChangeSecondaryDateField: (field: string) => void | Promise<void>;
	onSearchChange: (q: string) => void;
	onToggleCovers: (show: boolean) => void | Promise<void>;
	onToggleHideEmpty: (hide: boolean) => void | Promise<void>;
	onChangeDimRule: (prop: string, value: string, mode: CalendarDimMode) => void | Promise<void>;
	onToggleMetaField: (field: string) => void;
	onApplyPreset: (preset: CalendarPreset) => void | Promise<void>;
	onSavePreset: (name: string) => void | Promise<void>;
	onDeletePreset: (presetId: string) => void | Promise<void>;
	onResetFilters: () => void | Promise<void>;
	onOpenChange?: (open: boolean) => void;
}

/** Counts how many non-default Calendar filters/controls are currently active for the mobile badge. */
export function countActiveCalendarMobileFilters(state: CalendarMobileFiltersState): number {
	let count = 0;
	if (state.searchQuery.trim().length > 0) count++;
	if (state.secondaryDateField && state.secondaryDateField !== state.activeDateField) count++;
	if (state.activeDateField !== state.defaultDateField) count++;
	if (state.space.calendarDimRule?.property && state.space.calendarDimRule.mode !== 'show') count++;
	if (state.hideEmptyDays) count++;
	if (state.hasCoverRole && !state.showCovers) count++;
	if ((state.space.calendarMetaFields?.length ?? 0) > 0) count++;
	return count;
}

/**
 * Trakt-Inspired Slide-Up Filters Bottom Sheet for Curio Mobile Calendar:
 * - Frosted backdrop scrim + drag-down-to-close grab handle + tap-scrim / Escape / Done dismissal
 * - Hosts ALL real Curio Calendar controls wired to live Space state:
 *   Presets, Layout (Grid/List/Agenda), Search, Date Field, Secondary Date Layer,
 *   Visibility Rule, Show Covers, Hide Empty Days, and Card Metadata chips.
 */
export class CalendarMobileFiltersSheet {
	private backdropEl: HTMLElement;
	private panelEl: HTMLElement;
	private dragZoneEl: HTMLElement;
	private dragController: SheetDragController;
	private bodyEl: HTMLElement;
	private boundDoc: Document | null = null;
	private openState = false;
	private presetFormOpen = false;
	private searchInputEl: HTMLInputElement | null = null;

	private readonly onKeyDown = (e: KeyboardEvent): void => {
		if (e.key === 'Escape' && this.openState) {
			e.preventDefault();
			e.stopPropagation();
			this.close();
		}
	};

	constructor(host: HTMLElement, private cb: CalendarMobileFiltersCallbacks) {
		this.backdropEl = host.createDiv('bc-cal-mob-sheet-backdrop');
		this.backdropEl.dataset.open = 'false';
		this.backdropEl.addEventListener('click', (e) => {
			if (e.target === this.backdropEl) this.close();
		});

		this.panelEl = this.backdropEl.createEl('section', {
			cls: 'bc-cal-mob-sheet',
			attr: {
				role: 'dialog',
				'aria-modal': 'true',
				'aria-label': `${t('nav_calendar')} · ${t('base_filter')}`,
			},
		});
		this.panelEl.dataset.open = 'false';

		this.dragZoneEl = this.panelEl.createDiv('bc-cal-mob-sheet-drag-zone');

		const handleEl = this.dragZoneEl.createDiv({
			cls: 'bc-cal-mob-sheet-handle',
			attr: { 'aria-hidden': 'true' },
		});
		handleEl.createSpan('bc-cal-mob-sheet-handle-bar');

		const head = this.dragZoneEl.createDiv('bc-cal-mob-sheet-head');
		const titleWrap = head.createDiv('bc-cal-mob-sheet-title-wrap');
		titleWrap.createEl('h3', {
			text: `${t('nav_calendar')} · ${t('base_filter')}`,
			cls: 'bc-cal-mob-sheet-title',
		});

		const actions = head.createDiv('bc-cal-mob-sheet-actions');
		const resetBtn = actions.createEl('button', {
			type: 'button',
			text: t('wb_widget_color_reset'),
			cls: 'bc-btn bc-btn-ghost bc-cal-mob-sheet-reset',
		});
		resetBtn.onclick = () => {
			closeAllPopovers();
			void this.cb.onResetFilters();
		};

		const doneBtn = actions.createEl('button', {
			type: 'button',
			text: t('done'),
			cls: 'bc-btn bc-btn-accent bc-cal-mob-sheet-done',
		});
		doneBtn.onclick = () => this.close();

		this.bodyEl = this.panelEl.createDiv('bc-cal-mob-sheet-body bc-scroll');

		this.dragController = attachSheetDragPhysics({
			sheetEl: this.panelEl,
			backdropEl: this.backdropEl,
			dragZoneEl: this.dragZoneEl,
			handleSelector: '.bc-cal-mob-sheet-handle',
			canDrag: () => this.openState,
			onClose: () => this.close(),
			clearVisualsOnClose: true,
		});

		const doc = host.ownerDocument ?? (typeof activeDocument !== 'undefined' ? activeDocument : document);
		this.boundDoc = doc;
		doc.addEventListener('keydown', this.onKeyDown);
	}

	isOpen(): boolean {
		return this.openState;
	}

	open(state: CalendarMobileFiltersState): void {
		this.renderBody(state);
		if (this.openState) return;
		this.openState = true;
		this.dragController.reset();
		this.backdropEl.dataset.open = 'true';
		this.panelEl.dataset.open = 'true';
		this.cb.onOpenChange?.(true);
	}

	close(): void {
		if (!this.openState) return;
		closeAllPopovers();
		this.openState = false;
		this.presetFormOpen = false;
		this.dragController.reset();
		this.backdropEl.dataset.open = 'false';
		this.panelEl.dataset.open = 'false';
		this.cb.onOpenChange?.(false);
	}

	sync(state: CalendarMobileFiltersState): void {
		if (!this.openState) return;
		// Preserve typing inside search input without re-creating the DOM under the user's cursor
		const activeEl = this.boundDoc?.activeElement ?? null;
		if (this.searchInputEl && activeEl === this.searchInputEl) {
			return;
		}
		this.renderBody(state);
	}

	destroy(): void {
		closeAllPopovers();
		this.dragController.destroy();
		this.boundDoc?.removeEventListener('keydown', this.onKeyDown);
		this.boundDoc = null;
		this.searchInputEl = null;
		this.backdropEl.remove();
	}

	private renderBody(state: CalendarMobileFiltersState): void {
		const prevScroll = this.bodyEl.scrollTop;
		this.bodyEl.empty();
		this.searchInputEl = null;

		const {
			space, dateProps, schema, activeDateField, secondaryDateField,
			layout, searchQuery, showCovers, hasCoverRole, hideEmptyDays,
		} = state;

		// 1. Saved Calendar Presets
		const presets = space.calendarPresets ?? [];
		const presetSec = this.bodyEl.createDiv('bc-cal-mob-sec');
		const presetHead = presetSec.createDiv('bc-cal-mob-sec-head');
		presetHead.createDiv({ text: t('cal_presets'), cls: 'bc-cal-mob-sec-lbl bc-mono' });

		const saveToggle = presetHead.createEl('button', {
			type: 'button',
			text: t('cal_preset_save'),
			cls: 'bc-cal-preset-add-btn bc-mono',
		});

		const addRow = presetSec.createDiv(`bc-cal-preset-form${this.presetFormOpen ? '' : ' bc-hidden'}`);
		const nameIn = addRow.createEl('input', {
			type: 'text',
			cls: 'bc-input bc-cal-preset-input',
			placeholder: t('cal_preset_name_ph'),
		});
		const confirmBtn = addRow.createEl('button', {
			type: 'button',
			cls: 'bc-btn bc-btn-accent bc-cal-preset-ok',
			attr: { 'aria-label': t('save') },
		});
		createIcon(confirmBtn, 'check', 13);

		const commitPreset = () => {
			const trimmed = nameIn.value.trim();
			if (!trimmed) return;
			this.presetFormOpen = false;
			nameIn.value = '';
			addRow.classList.add('bc-hidden');
			void this.cb.onSavePreset(trimmed);
		};
		confirmBtn.onclick = commitPreset;
		nameIn.addEventListener('keydown', (e) => {
			if (e.key === 'Enter') { e.preventDefault(); commitPreset(); }
			else if (e.key === 'Escape') {
				e.preventDefault();
				e.stopPropagation();
				this.presetFormOpen = false;
				addRow.classList.add('bc-hidden');
			}
		});
		saveToggle.onclick = () => {
			this.presetFormOpen = !this.presetFormOpen;
			addRow.classList.toggle('bc-hidden', !this.presetFormOpen);
			if (this.presetFormOpen) {
				nameIn.value = secondaryDateField ? `${activeDateField} + ${secondaryDateField}` : activeDateField;
				nameIn.focus();
				nameIn.select();
			}
		};

		if (presets.length > 0) {
			const listEl = presetSec.createDiv('bc-cal-preset-list bc-cal-mob-preset-list');
			for (const pr of presets) {
				const isMatch =
					pr.dateField === activeDateField &&
					(pr.secondaryDateField ?? '') === (secondaryDateField ?? '') &&
					(!pr.layout || pr.layout === layout);
				const chip = listEl.createDiv('bc-cal-preset-chip');
				chip.dataset.active = String(isMatch);
				const pickBtn = chip.createEl('button', {
					type: 'button',
					cls: 'bc-cal-preset-pick',
					text: pr.name,
					attr: { 'aria-label': pr.secondaryDateField ? `${pr.dateField} + ${pr.secondaryDateField}` : pr.dateField },
				});
				pickBtn.onclick = () => void this.cb.onApplyPreset(pr);

				const delBtn = chip.createEl('button', {
					type: 'button',
					cls: 'bc-cal-preset-del',
					attr: { 'aria-label': t('remove_widget') },
				});
				createIcon(delBtn, 'x', 11);
				delBtn.onclick = (e) => {
					e.stopPropagation();
					void this.cb.onDeletePreset(pr.id);
				};
			}
		}

		// 2. Layout Switcher (Grid | List | Agenda)
		const laySec = this.bodyEl.createDiv('bc-cal-mob-sec');
		laySec.createDiv({ text: t('cal_layout'), cls: 'bc-cal-mob-sec-lbl bc-mono' });
		createEditorialSegmented<CalendarLayoutMode>({
			parent: laySec,
			fullWidth: true,
			value: layout,
			options: [
				{ value: 'grid',   label: t('cal_layout_grid') },
				{ value: 'list',   label: t('cal_layout_list') },
				{ value: 'agenda', label: t('cal_layout_agenda') },
			],
			onChange: (next) => this.cb.onChangeLayout(next),
		});

		// 3. Search Filter
		const srchSec = this.bodyEl.createDiv('bc-cal-mob-sec');
		srchSec.createDiv({ text: t('base_search'), cls: 'bc-cal-mob-sec-lbl bc-mono' });
		const srchWrap = srchSec.createDiv('bc-cal-mob-search-wrap');
		createIcon(srchWrap, 'search', 14, 'bc-cal-mob-search-ico');
		const srchInput = srchWrap.createEl('input', {
			type: 'text',
			cls: 'bc-input bc-cal-mob-search-input',
			placeholder: t('cal_filter_search'),
			value: searchQuery,
		});
		this.searchInputEl = srchInput;
		const clearBtn = srchWrap.createEl('button', {
			type: 'button',
			cls: `bc-cal-mob-search-clear${searchQuery ? '' : ' bc-hidden'}`,
			attr: { 'aria-label': t('dp_clear') },
		});
		createIcon(clearBtn, 'x', 13);
		clearBtn.onclick = () => {
			srchInput.value = '';
			clearBtn.classList.add('bc-hidden');
			this.cb.onSearchChange('');
			srchInput.focus();
		};
		srchInput.addEventListener('input', () => {
			clearBtn.classList.toggle('bc-hidden', !srchInput.value);
			this.cb.onSearchChange(srchInput.value);
		});

		// 4. Date Field & Secondary Date Layer
		const dateGrid = this.bodyEl.createDiv('bc-cal-mob-date-grid');

		const dfCol = dateGrid.createDiv('bc-cal-mob-sec');
		dfCol.createDiv({ text: t('cal_date_field'), cls: 'bc-cal-mob-sec-lbl bc-mono' });
		createEditorialDropdown({
			parent: dfCol,
			fullWidth: true,
			mono: true,
			value: activeDateField,
			options: dateProps.length
				? dateProps.map(dp => ({ value: dp, label: dp }))
				: [{ value: activeDateField, label: activeDateField }],
			onChange: (val) => this.cb.onChangeDateField(val),
		});

		const secCol = dateGrid.createDiv('bc-cal-mob-sec');
		secCol.createDiv({ text: t('cal_secondary_date'), cls: 'bc-cal-mob-sec-lbl bc-mono' });
		const secOptions = dateProps
			.filter(dp => dp !== activeDateField)
			.map(dp => ({ value: dp, label: dp }));
		const activeSecondary = secondaryDateField && secondaryDateField !== activeDateField ? secondaryDateField : '';
		if (activeSecondary && !secOptions.some(o => o.value === activeSecondary)) {
			secOptions.push({ value: activeSecondary, label: activeSecondary });
		}
		createEditorialDropdown({
			parent: secCol,
			fullWidth: true,
			mono: true,
			value: activeSecondary,
			options: [{ value: '', label: t('cal_secondary_none') }, ...secOptions],
			onChange: (val) => this.cb.onChangeSecondaryDateField(val),
		});

		if (activeSecondary) {
			const legend = this.bodyEl.createDiv('bc-cal-sec-legend bc-cal-mob-sec-legend');
			const pWrap = legend.createSpan('bc-cal-mob-legend-item');
			pWrap.createSpan('bc-cal-mob-legend-dot is-primary');
			pWrap.createSpan({ text: activeDateField });
			const sWrap = legend.createSpan('bc-cal-mob-legend-item');
			sWrap.createSpan('bc-cal-sec-dot');
			sWrap.createSpan({ text: activeSecondary });
		}

		// 5. Visibility Rule
		const dimCandidates = schema.filter(p =>
			p.kind === 'note' &&
			(p.type === 'boolean' || (p.type === 'text' && (p.distinctCount ?? 99) <= 20)),
		);
		if (dimCandidates.length > 0) {
			const curRule = space.calendarDimRule ?? { property: '', value: 'true', mode: 'show' as CalendarDimMode };
			const visSec = this.bodyEl.createDiv('bc-cal-mob-sec');
			visSec.createDiv({ text: t('cal_visibility_rule'), cls: 'bc-cal-mob-sec-lbl bc-mono' });

			createEditorialDropdown({
				parent: visSec,
				fullWidth: true,
				mono: true,
				value: curRule.property,
				options: [
					{ value: '', label: t('none') },
					...dimCandidates.map(p => ({ value: p.key, label: p.key, meta: p.type })),
				],
				onChange: (prop) => {
					const picked = dimCandidates.find(p => p.key === prop);
					const nextVal = picked?.type === 'boolean' ? 'true' : (curRule.value === 'true' ? '' : curRule.value);
					void this.cb.onChangeDimRule(prop, nextVal, prop ? (curRule.mode === 'show' ? 'fade' : curRule.mode) : 'show');
				},
			});

			if (curRule.property) {
				const picked = dimCandidates.find(p => p.key === curRule.property);
				if (picked && picked.type !== 'boolean') {
					const valInput = visSec.createEl('input', {
						type: 'text',
						cls: 'bc-input bc-mono bc-cal-mob-vis-val',
						placeholder: t('base_val_placeholder'),
						value: curRule.value,
					});
					valInput.addEventListener('change', () => {
						void this.cb.onChangeDimRule(curRule.property, valInput.value.trim(), curRule.mode);
					});
				}

				const modeWrap = visSec.createDiv('bc-cal-mob-vis-mode');
				createEditorialSegmented<CalendarDimMode>({
					parent: modeWrap,
					fullWidth: true,
					value: curRule.mode,
					options: [
						{ value: 'show', label: t('cal_vis_show') },
						{ value: 'fade', label: t('cal_vis_fade') },
						{ value: 'hide', label: t('cal_vis_hide') },
					],
					onChange: (mode) => this.cb.onChangeDimRule(curRule.property, curRule.value, mode),
				});
			}
		}

		// 6. Toggles Card (Covers + Hide Empty Days)
		const toggleCard = this.bodyEl.createDiv('bc-cal-mob-toggle-card');
		if (hasCoverRole) {
			const covRow = toggleCard.createDiv('bc-cal-mob-toggle-row');
			covRow.createSpan({ text: t('cal_covers'), cls: 'bc-cal-mob-toggle-lbl' });
			createEditorialToggle({
				parent: covRow,
				checked: showCovers,
				ariaLabel: t('cal_covers'),
				onChange: (on) => this.cb.onToggleCovers(on),
			});
		}

		const emptyRow = toggleCard.createDiv('bc-cal-mob-toggle-row');
		emptyRow.createSpan({ text: t('cal_hide_empty'), cls: 'bc-cal-mob-toggle-lbl' });
		createEditorialToggle({
			parent: emptyRow,
			checked: hideEmptyDays,
			ariaLabel: t('cal_hide_empty'),
			onChange: (on) => this.cb.onToggleHideEmpty(on),
		});

		// 7. Card Metadata (Tappable Multi-Select Chips, up to 2)
		const metaCandidates = schema.filter(p =>
			p.kind === 'note' &&
			p.key !== activeDateField &&
			p.key !== space.roles.coverImage &&
			p.key !== 'title' &&
			!/url|image|id$/i.test(p.key),
		);
		if (metaCandidates.length > 0) {
			const sel = space.calendarMetaFields ?? [];
			const metaSec = this.bodyEl.createDiv('bc-cal-mob-sec');
			const metaHead = metaSec.createDiv('bc-cal-mob-sec-head');
			metaHead.createDiv({ text: t('cal_card_meta'), cls: 'bc-cal-mob-sec-lbl bc-mono' });
			const countPill = metaHead.createSpan({
				text: `${sel.length}/2`,
				cls: 'bc-cal-meta-count bc-mono',
			});
			countPill.dataset.active = String(sel.length > 0);

			const chipsHost = metaSec.createDiv('bc-cal-mob-meta-chips');
			const rank = new Map(sel.map((k, i) => [k, i] as const));
			const keys = new Set<string>(metaCandidates.map(p => p.key));
			for (const k of sel) keys.add(k);

			const sortedKeys = [...keys].sort((a, b) => {
				const ra = rank.get(a);
				const rb = rank.get(b);
				if (ra !== undefined && rb !== undefined) return ra - rb;
				if (ra !== undefined) return -1;
				if (rb !== undefined) return 1;
				return a.localeCompare(b);
			});

			for (const key of sortedKeys) {
				const active = sel.includes(key);
				const chip = chipsHost.createEl('button', {
					type: 'button',
					cls: 'bc-cal-mob-meta-pill bc-mono',
				});
				chip.dataset.active = String(active);
				if (active) createIcon(chip, 'check', 11);
				chip.createSpan({ text: key });
				chip.onclick = () => this.cb.onToggleMetaField(key);
			}
		}

		this.bodyEl.scrollTop = prevScroll;
	}
}
