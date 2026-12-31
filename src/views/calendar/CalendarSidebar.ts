import type {
	CalendarDimMode,
	CalendarLayoutMode,
	CalendarPreset,
	FilterGroup,
	PropertyDescriptor,
	SpaceConfig,
	VaultRecord,
} from '../../types';
import { formatDateUTC } from '../../core/DateUtils';
import { countFilterRules, renderFilterGroupEditor } from '../../ui/FilterGroupEditor';
import {
	closePopoverForHost,
	createAnchoredPopover,
	createEditorialDropdown,
	createEditorialSegmented,
	createEditorialToggle,
	createIcon,
	openPropertyPickerPopover,
	setLucideIcon,
} from '../../ui/primitives';
import { t, tList } from '../../i18n';
import { collectPropertyValueCounts, resolveActiveCalendarPresetId } from './CalendarHelpers';

export interface CalendarSidebarParams {
	parent: HTMLElement;
	space: SpaceConfig | null;
	records?: VaultRecord[];
	year: number;
	month: number;
	dateProps: string[];
	schema: PropertyDescriptor[];
	activeDateField: string;
	layout: CalendarLayoutMode;
	viewMode?: 'week' | 'month' | 'year';
	searchQuery: string;
	showCovers: boolean;
	hasCoverRole: boolean;
	hideEmptyDays: boolean;
	collapsed: boolean;
	byIso: Map<string, VaultRecord[]>;
	onCollapseToggle: () => void;
	onStepPeriod: (dir: -1 | 1) => void;
	onJumpToday: () => void;
	onSelectDay: (iso: string) => void;
	onChangeLayout: (layout: CalendarLayoutMode) => void | Promise<void>;
	onChangeDateField: (field: string) => void | Promise<void>;
	/** Active secondary date layer (`''`/undefined = none). Never equal to `activeDateField`. */
	secondaryDateField?: string;
	onChangeSecondaryDateField: (field: string) => void | Promise<void>;
	onSearchChange: (q: string) => void;
	onFiltersChange?: (syncSidebar?: boolean) => void | Promise<void>;
	onToggleCovers: (show: boolean) => void | Promise<void>;
	onToggleHideEmpty: (hide: boolean) => void | Promise<void>;
	onChangeDimRule: (prop: string, value: string, mode: CalendarDimMode) => void | Promise<void>;
	onToggleMetaField: (field: string) => void;
	onApplyPreset?: (preset: CalendarPreset) => void | Promise<void>;
	onSavePreset?: (name: string) => void | Promise<void>;
	onDeletePreset?: (presetId: string) => void | Promise<void>;
}

export interface CalendarSidebarHandle {
	aside: HTMLElement;
	miniGrid: HTMLElement;
	focusBox: HTMLElement;
	railWeeks: HTMLButtonElement[];
	setCollapsed: (collapsed: boolean) => void;
	syncFocusWeek: (weekRow: number | null) => void;
	syncFocusDay: (iso: string | null) => void;
	hideFocus: () => void;
}

/**
 * Locked Editorial Calendar Sidebar -> Smooth 220ms Animated 54px Slim Icon Rail:
 * - Expanded (256px): < Month YYYY > stepper + active days stat, scroll-synced mini-calendar
 *   with gliding #miniFocusBox, Grid | List | Agenda switcher, Date Field, Search, Visibility Rule,
 *   Covers & Hide Empty Days toggles, Compact Card Metadata multi-select popover, pinned Collapse footer.
 * - Collapsed (54px): MMM/DD Today pill, < MMM > mini stepper, vertical Grid | List | Agenda icons,
 *   week-by-week activity bars synced with scroll, and bottom-left expand icon button.
 */
export function renderCalendarSidebar(params: CalendarSidebarParams): CalendarSidebarHandle {
	const {
		parent, space, records = [],
		year, month, dateProps, schema, activeDateField, layout, viewMode,
		searchQuery, showCovers, hasCoverRole, hideEmptyDays, collapsed, byIso,
		onCollapseToggle, onStepPeriod, onJumpToday, onSelectDay, onChangeLayout, onChangeDateField,
		secondaryDateField, onChangeSecondaryDateField,
		onSearchChange, onFiltersChange, onToggleCovers, onToggleHideEmpty, onChangeDimRule, onToggleMetaField,
		onApplyPreset, onSavePreset, onDeletePreset,
	} = params;

	const monthsFull = tList('months_full');
	const monthsShort = tList('months_short');
	const daysShort = tList('days_short');
	const now = new Date();
	const todayIso = formatDateUTC(now);

	const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
	const firstWeekday = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7;
	const totalSlots = Math.ceil((firstWeekday + daysInMonth) / 7) * 7;
	const numWeeks = totalSlots / 7;

	let maxDay = 1;
	let periodEntries = 0;
	let periodActiveDays = 0;
	const weekTotals = new Array<number>(numWeeks).fill(0);
	const weekFirstIso = new Array<string>(numWeeks).fill('');
	let todayWeekRow = -1;

	if (viewMode === 'year') {
		const prefix = `${year}-`;
		for (const [iso, arr] of byIso.entries()) {
			if (iso.startsWith(prefix) && arr.length > 0) {
				periodEntries += arr.length;
				periodActiveDays++;
			}
		}
	}

	for (let d = 1; d <= daysInMonth; d++) {
		const iso = `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
		const cnt = byIso.get(iso)?.length ?? 0;
		const w = Math.floor((firstWeekday + d - 1) / 7);
		if (!weekFirstIso[w]) weekFirstIso[w] = iso;
		weekTotals[w] += cnt;
		if (iso === todayIso) todayWeekRow = w;
		if (cnt > maxDay) maxDay = cnt;
		if (viewMode !== 'year' && cnt > 0) {
			periodEntries += cnt;
			periodActiveDays++;
		}
	}

	const maxWeekTotal = Math.max(1, ...weekTotals);

	const aside = parent.createEl('aside', {
		cls: `bc-cal-sidebar ${collapsed ? 'is-collapsed' : ''}`,
	});

	// ═══════════════════════════════════════════════════════════════════════════
	// A. EXPANDED SIDEBAR CONTENT (256px)
	// ═══════════════════════════════════════════════════════════════════════════
	const expandedBody = aside.createDiv('bc-cal-side-expanded bc-scroll');

	// 1. Month Stepper Header (< Month YYYY >) + Active Days Stat
	const headWrap = expandedBody.createDiv('bc-cal-side-header');
	const stepper = headWrap.createDiv('bc-cal-side-stepper');

	const prevBtn = stepper.createEl('button', {
		type: 'button',
		cls: 'bc-btn bc-btn-ghost bc-btn-icon bc-cal-step-btn',
		attr: { 'aria-label': t('inspector_prev') },
	});
	createIcon(prevBtn, 'chevron-left', 14);
	prevBtn.onclick = () => onStepPeriod(-1);

	const titleText = viewMode === 'year' ? String(year) : `${monthsFull[month - 1]} ${year}`;
	stepper.createSpan({ text: titleText, cls: 'bc-display bc-cal-side-title' });

	const nextBtn = stepper.createEl('button', {
		type: 'button',
		cls: 'bc-btn bc-btn-ghost bc-btn-icon bc-cal-step-btn',
		attr: { 'aria-label': t('inspector_next') },
	});
	createIcon(nextBtn, 'chevron-right', 14);
	nextBtn.onclick = () => onStepPeriod(1);

	headWrap.createDiv({
		text: t('cal_active_days_short', { entries: periodEntries, days: periodActiveDays }),
		cls: 'bc-mono bc-cal-side-stat',
	});

	// 2. Interactive Mini-Calendar Density Heatmap + Gliding Focus Frame (#miniFocusBox)
	const miniBlock = expandedBody.createDiv('bc-cal-side-block bc-cal-mini-block');
	const wkRow = miniBlock.createDiv('bc-cal-mini-grid bc-cal-mini-wk-row');
	for (const wd of daysShort) wkRow.createDiv({ text: wd[0], cls: 'bc-cal-mini-wk' });

	const miniGrid = miniBlock.createDiv('bc-cal-mini-grid bc-cal-mini-days');
	const focusBox = miniGrid.createDiv({
		cls: 'bc-mini-focus-box',
		attr: { id: 'miniFocusBox', 'aria-hidden': 'true' },
	});

	for (let slot = 0; slot < totalSlots; slot++) {
		const w = Math.floor(slot / 7);
		const d = slot - firstWeekday + 1;
		if (d < 1 || d > daysInMonth) {
			const pad = miniGrid.createDiv('bc-cal-mini-pad');
			pad.dataset.weekRow = String(w);
			continue;
		}
		const iso = `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
		const cnt = byIso.get(iso)?.length ?? 0;
		const cell = miniGrid.createEl('button', {
			type: 'button',
			text: String(d),
			cls: 'bc-cal-mini-day',
			attr: { 'aria-label': cnt ? `${iso} · ${t('cal_entries_count', { count: cnt })}` : iso },
		});
		cell.dataset.iso = iso;
		cell.dataset.weekRow = String(w);
		if (iso === todayIso) cell.dataset.today = 'true';
		if (cnt > 0) {
			const ratio = cnt / maxDay;
			const lvl = ratio <= 0.25 ? 1 : ratio <= 0.5 ? 2 : ratio <= 0.75 ? 3 : 4;
			cell.style.backgroundColor = `var(--bc-heat-${lvl})`;
			cell.style.color = lvl >= 3 ? 'var(--bc-accent-fg)' : 'var(--bc-ink)';
			cell.dataset.active = 'true';
		}
		cell.onclick = () => onSelectDay(iso);
	}

	// 2b. Saved Calendar Presets (1-click switching between e.g. Release Radar & Play History)
	if (space && onApplyPreset && onSavePreset) {
		const presets = space.calendarPresets ?? [];
		const presetBlock = expandedBody.createDiv('bc-cal-side-block bc-cal-presets-block');
		const pHead = presetBlock.createDiv('bc-cal-presets-head');
		pHead.createDiv({ text: t('cal_presets'), cls: 'bc-cal-side-lbl bc-mono' });

		const saveToggle = pHead.createEl('button', {
			type: 'button',
			cls: 'bc-cal-preset-add-btn bc-mono',
			text: t('cal_preset_save'),
		});

		const addRow = presetBlock.createDiv('bc-cal-preset-form bc-hidden');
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
		createIcon(confirmBtn, 'check', 12);

		const commitPreset = () => {
			const trimmed = nameIn.value.trim();
			if (!trimmed) return;
			nameIn.value = '';
			addRow.classList.add('bc-hidden');
			void onSavePreset(trimmed);
		};
		confirmBtn.onclick = commitPreset;
		nameIn.addEventListener('keydown', (e) => {
			if (e.key === 'Enter') { e.preventDefault(); commitPreset(); }
			else if (e.key === 'Escape') { e.preventDefault(); addRow.classList.add('bc-hidden'); }
		});
		saveToggle.onclick = () => {
			const nextHidden = !addRow.classList.contains('bc-hidden');
			addRow.classList.toggle('bc-hidden', nextHidden);
			if (!nextHidden) {
				nameIn.value = secondaryDateField ? `${activeDateField} + ${secondaryDateField}` : activeDateField;
				nameIn.focus();
				nameIn.select();
			}
		};

		if (presets.length > 0) {
			const currentPresetState = {
				dateField: activeDateField,
				secondaryDateField: secondaryDateField || undefined,
				layout,
				showCovers,
				hideEmptyDays,
				dimRule: space.calendarDimRule,
				filters: space.calendarFilters,
			};
			const activePresetId = resolveActiveCalendarPresetId(
				presets,
				space.activeCalendarPresetId,
				currentPresetState,
			);
			const activePreset = activePresetId ? presets.find(p => p.id === activePresetId) : undefined;

			const triggerBtn = presetBlock.createEl('button', {
				type: 'button',
				cls: 'bc-btn bc-cal-meta-trigger bc-cal-preset-trigger',
			});
			const trigLeft = triggerBtn.createSpan('bc-cal-preset-trigger-left');
			createIcon(trigLeft, 'bookmark', 12, 'bc-cal-preset-ico');
			const trigLbl = trigLeft.createSpan({
				text: activePreset ? activePreset.name : t('cal_preset_pick_ph'),
				cls: `bc-cal-meta-trigger-val${activePreset ? '' : ' is-empty'}`,
			});
			const trigRight = triggerBtn.createSpan('bc-cal-meta-trigger-right');
			const trigCnt = trigRight.createSpan({
				text: String(presets.length),
				cls: 'bc-cal-meta-count bc-mono',
			});
			trigCnt.dataset.active = String(Boolean(activePreset));
			createIcon(trigRight, 'chevron-down', 13);

			triggerBtn.onclick = (e) => {
				e.stopPropagation();
				const popKey = `cal-presets-${space.id}`;
				if (closePopoverForHost(triggerBtn, popKey)) return;
				const pop = createAnchoredPopover({
					host: triggerBtn,
					key: popKey,
					align: 'left',
					width: '252px',
				});
				const listEl = pop.el.createDiv('bc-cal-preset-pop-list bc-scroll');
				const drawPresetRows = () => {
					listEl.empty();
					const livePresets = space.calendarPresets ?? [];
					if (!livePresets.length) {
						listEl.createDiv({ text: t('cal_preset_empty'), cls: 'bc-cal-preset-empty' });
						trigLbl.textContent = t('cal_preset_pick_ph');
						trigLbl.classList.add('is-empty');
						trigCnt.textContent = '0';
						trigCnt.dataset.active = 'false';
						return;
					}
					for (const pr of livePresets) {
						const matched = pr.id === activePresetId;
						const row = listEl.createDiv('bc-cal-preset-pop-row');
						row.dataset.active = String(matched);

						const pickBtn = row.createEl('button', {
							type: 'button',
							cls: 'bc-cal-preset-pop-main',
						});
						const nameLine = pickBtn.createDiv('bc-cal-preset-pop-name');
						nameLine.createSpan({ text: pr.name });

						const datePart = pr.secondaryDateField
							? `${pr.dateField} + ${pr.secondaryDateField}`
							: pr.dateField;
						const prFilters = pr.filters ? countFilterRules(pr.filters) : 0;
						const metaParts = [datePart];
						if (prFilters > 0) metaParts.push(t('cal_filter_active', { count: prFilters }));
						if (pr.dimRule?.property && pr.dimRule.mode !== 'show') {
							metaParts.push(`${pr.dimRule.mode}:${pr.dimRule.property}`);
						}
						pickBtn.createDiv({ text: metaParts.join(' · '), cls: 'bc-cal-preset-pop-meta bc-mono' });

						pickBtn.onclick = () => {
							pop.close();
							void onApplyPreset(pr);
						};

						if (onDeletePreset) {
							const delBtn = row.createEl('button', {
								type: 'button',
								cls: 'bc-cal-preset-del',
								attr: { 'aria-label': t('remove_widget') },
							});
							createIcon(delBtn, 'x', 11);
							delBtn.onclick = (ev) => {
								ev.stopPropagation();
								void onDeletePreset(pr.id);
								pop.close();
							};
						}
					}
				};
				drawPresetRows();
			};
		}
	}

	// 3. Layout Switcher (Grid | List | Agenda — Trakt parity!)
	const layBlock = expandedBody.createDiv('bc-cal-side-block');
	layBlock.createDiv({ text: t('cal_layout'), cls: 'bc-cal-side-lbl bc-mono' });
	createEditorialSegmented<CalendarLayoutMode>({
		parent: layBlock,
		fullWidth: true,
		value: layout,
		options: [
			{ value: 'grid',   label: t('cal_layout_grid') },
			{ value: 'list',   label: t('cal_layout_list') },
			{ value: 'agenda', label: t('cal_layout_agenda') },
		],
		onChange: onChangeLayout,
	});

	// 4. Single-Space Date Field Selector
	if (space) {
		const dfBlock = expandedBody.createDiv('bc-cal-side-block');
		dfBlock.createDiv({ text: t('cal_date_field'), cls: 'bc-cal-side-lbl bc-mono' });
		createEditorialDropdown({
			parent: dfBlock,
			fullWidth: true,
			mono: true,
			searchable: true,
			value: activeDateField,
			options: dateProps.length
				? dateProps.map(dp => ({ value: dp, label: dp }))
				: [{ value: activeDateField, label: activeDateField }],
			onChange: onChangeDateField,
		});

		// 4b. Secondary date layer (milestones rendered alongside primary entries; never draggable)
		const secBlock = expandedBody.createDiv('bc-cal-side-block');
		secBlock.createDiv({ text: t('cal_secondary_date'), cls: 'bc-cal-side-lbl bc-mono' });
		const secOptions = dateProps
			.filter(dp => dp !== activeDateField)
			.map(dp => ({ value: dp, label: dp }));
		const activeSecondary = secondaryDateField && secondaryDateField !== activeDateField ? secondaryDateField : '';
		if (activeSecondary && !secOptions.some(o => o.value === activeSecondary)) {
			secOptions.push({ value: activeSecondary, label: activeSecondary });
		}
		createEditorialDropdown({
			parent: secBlock,
			fullWidth: true,
			mono: true,
			searchable: true,
			value: activeSecondary,
			options: [{ value: '', label: t('cal_secondary_none') }, ...secOptions],
			onChange: (val) => onChangeSecondaryDateField(val),
		});
		if (activeSecondary) {
			const legend = secBlock.createDiv('bc-cal-sec-legend');
			legend.classList.add('bc-s-164');
			const primaryItem = legend.createSpan();
			primaryItem.classList.add('bc-u-inline-row');
			const pDot = primaryItem.createSpan();
			pDot.classList.add('bc-s-165');
			primaryItem.createSpan({ text: activeDateField });
			const secItem = legend.createSpan();
			secItem.classList.add('bc-u-inline-row');
			secItem.createSpan({ cls: 'bc-cal-sec-dot' });
			secItem.createSpan({ text: activeSecondary });
		}
	}

	// 5. Quick Search Filter
	const srchBlock = expandedBody.createDiv('bc-cal-side-block');
	srchBlock.createDiv({ text: t('base_search'), cls: 'bc-cal-side-lbl bc-mono' });
	const srchInput = srchBlock.createEl('input', {
		type: 'text',
		cls: 'bc-input bc-cal-side-search',
		placeholder: t('cal_filter_search'),
		value: searchQuery,
	});
	srchInput.classList.add('bc-w-full');
	srchInput.addEventListener('input', () => onSearchChange(srchInput.value));

	// 5b. Shared Property Filter (reuses Library's FilterGroupEditor; saved inside Calendar Presets)
	if (space && onFiltersChange) {
		const ensureCalFilterGroup = (): FilterGroup => {
			if (!space.calendarFilters) {
				space.calendarFilters = { logic: 'and', rules: [] };
			}
			return space.calendarFilters;
		};

		const filtBlock = expandedBody.createDiv('bc-cal-side-block');
		const filtHead = filtBlock.createDiv('bc-cal-presets-head');
		filtHead.createDiv({ text: t('cal_filter_label'), cls: 'bc-cal-side-lbl bc-mono' });

		const clearFiltBtn = filtHead.createEl('button', {
			type: 'button',
			cls: 'bc-cal-preset-add-btn bc-mono',
			text: t('dp_clear'),
		});

		const filtTrigger = filtBlock.createEl('button', {
			type: 'button',
			cls: 'bc-btn bc-cal-meta-trigger',
		});
		const filtLeft = filtTrigger.createSpan('bc-cal-preset-trigger-left');
		createIcon(filtLeft, 'list-filter', 12, 'bc-cal-preset-ico');
		const filtVal = filtLeft.createSpan({ cls: 'bc-cal-meta-trigger-val bc-mono' });
		const filtRight = filtTrigger.createSpan('bc-cal-meta-trigger-right');
		const filtBadge = filtRight.createSpan({ cls: 'bc-cal-meta-count bc-mono' });
		createIcon(filtRight, 'chevron-down', 13);

		const syncCalFilterTrigger = () => {
			const cnt = space.calendarFilters ? countFilterRules(space.calendarFilters) : 0;
			filtVal.textContent = cnt > 0 ? t('cal_filter_active', { count: cnt }) : t('cal_filter_none');
			filtVal.classList.toggle('is-empty', cnt === 0);
			filtBadge.textContent = String(cnt);
			filtBadge.dataset.active = String(cnt > 0);
			clearFiltBtn.classList.toggle('bc-hidden', cnt === 0);
		};
		syncCalFilterTrigger();

		clearFiltBtn.onclick = () => {
			space.calendarFilters = undefined;
			syncCalFilterTrigger();
			void onFiltersChange(true);
		};

		filtTrigger.onclick = (e) => {
			e.stopPropagation();
			const popKey = `cal-filter-${space.id}`;
			if (closePopoverForHost(filtTrigger, popKey)) return;
			let dirty = false;
			const pop = createAnchoredPopover({
				host: filtTrigger,
				key: popKey,
				align: 'left',
				width: '490px',
				onClose: () => {
					if (dirty) void onFiltersChange(true);
				},
			});
			const suggestionCache = new Map<string, string[]>();
			const draw = () => {
				pop.el.empty();
				const grp = ensureCalFilterGroup();
				renderFilterGroupEditor({
					host: pop.el,
					title: `${t('cal_filter_label')} (${countFilterRules(grp)})`,
					group: grp,
					schema,
					records,
					formulas: space.formulas,
					suggestionCache,
					onChanged: async () => {
						dirty = true;
						if (countFilterRules(grp) === 0) space.calendarFilters = undefined;
						syncCalFilterTrigger();
						await onFiltersChange(false);
					},
					onRedraw: draw,
				});
			};
			draw();
		};
	}

	// 6. Dynamic Visibility Rule (Single-Space only, with live Space value autocomplete)
	const dimCandidates = space
		? schema.filter(p =>
			p.kind === 'note' &&
			(p.type === 'boolean' || ((p.type === 'text' || p.type === 'list') && (p.distinctCount ?? 99) <= 30)),
		)
		: [];
	if (space && dimCandidates.length > 0) {
		const curRule = space.calendarDimRule ?? { property: '', value: 'true', mode: 'show' as CalendarDimMode };
		const visBlock = expandedBody.createDiv('bc-cal-side-block');
		visBlock.createDiv({ text: t('cal_visibility_rule'), cls: 'bc-cal-side-lbl bc-mono' });

		createEditorialDropdown({
			parent: visBlock,
			fullWidth: true,
			mono: true,
			searchable: true,
			value: curRule.property,
			options: [
				{ value: '', label: t('none') },
				...dimCandidates.map(p => ({ value: p.key, label: p.key, meta: p.type })),
			],
			onChange: (prop) => {
				const picked = dimCandidates.find(p => p.key === prop);
				const nextVal = picked?.type === 'boolean' ? 'true' : (curRule.value === 'true' ? '' : curRule.value);
				void onChangeDimRule(prop, nextVal, prop ? (curRule.mode === 'show' ? 'fade' : curRule.mode) : 'show');
			},
		});

		if (curRule.property) {
			const picked = dimCandidates.find(p => p.key === curRule.property);
			if (picked && picked.type !== 'boolean') {
				const allValueCounts = collectPropertyValueCounts(records, space, curRule.property, 60);
				const combo = visBlock.createDiv('bc-cal-vis-combo');
				const valInput = combo.createEl('input', {
					type: 'text',
					cls: 'bc-input bc-mono bc-cal-vis-input',
					placeholder: t('base_val_placeholder'),
					value: curRule.value,
				});
				const dropBtn = combo.createEl('button', {
					type: 'button',
					cls: 'bc-btn bc-btn-ghost bc-cal-vis-drop-btn',
					attr: { 'aria-label': t('cal_visibility_rule') },
				});
				createIcon(dropBtn, 'chevron-down', 12);

				const suggKey = `cal-vis-sugg-${space.id}`;
				let activePop: { el: HTMLElement; close: () => void } | null = null;
				const renderSuggList = (query: string) => {
					if (!activePop) return;
					activePop.el.empty();
					const listEl = activePop.el.createDiv('bc-cal-vis-sugg-list bc-scroll');
					const q = query.trim().toLowerCase();
					const filtered = q
						? allValueCounts.filter(v => v.value.toLowerCase().includes(q))
						: allValueCounts;
					if (!filtered.length) {
						listEl.createDiv({ text: t('cal_vis_val_empty'), cls: 'bc-cal-preset-empty' });
						return;
					}
					for (const item of filtered) {
						const btn = listEl.createEl('button', {
							type: 'button',
							cls: 'bc-cal-vis-sugg-row bc-mono',
						});
						btn.dataset.active = String(item.value.toLowerCase() === valInput.value.trim().toLowerCase());
						btn.createSpan({ text: item.value, cls: 'bc-cal-vis-sugg-val' });
						btn.createSpan({ text: String(item.count), cls: 'bc-cal-vis-sugg-cnt' });
						btn.onmousedown = (ev) => {
							ev.preventDefault();
							valInput.value = item.value;
							activePop?.close();
							activePop = null;
							void onChangeDimRule(curRule.property, item.value, curRule.mode);
						};
					}
				};
				const openSugg = (query: string) => {
					if (!allValueCounts.length) return;
					if (!activePop) {
						activePop = createAnchoredPopover({
							host: combo,
							key: suggKey,
							align: 'left',
							width: '228px',
							onClose: () => { activePop = null; },
						});
					}
					renderSuggList(query);
				};

				valInput.addEventListener('focus', () => openSugg(valInput.value));
				valInput.addEventListener('input', () => openSugg(valInput.value));
				valInput.addEventListener('keydown', (ev) => {
					if (ev.key === 'Enter') {
						ev.preventDefault();
						activePop?.close();
						activePop = null;
						void onChangeDimRule(curRule.property, valInput.value.trim(), curRule.mode);
					} else if (ev.key === 'Escape') {
						activePop?.close();
						activePop = null;
					}
				});
				valInput.addEventListener('change', () => {
					void onChangeDimRule(curRule.property, valInput.value.trim(), curRule.mode);
				});
				dropBtn.onclick = (ev) => {
					ev.stopPropagation();
					if (activePop) {
						activePop.close();
						activePop = null;
					} else {
						openSugg('');
						valInput.focus();
					}
				};
			}

			const modeWrap = visBlock.createDiv();
			modeWrap.classList.add('bc-s-67');
			createEditorialSegmented<CalendarDimMode>({
				parent: modeWrap,
				fullWidth: true,
				value: curRule.mode,
				options: [
					{ value: 'show', label: t('cal_vis_show') },
					{ value: 'fade', label: t('cal_vis_fade') },
					{ value: 'hide', label: t('cal_vis_hide') },
				],
				onChange: (mode) => onChangeDimRule(curRule.property, curRule.value, mode),
			});
		}
	}

	// 7. Show Covers & Hide Empty Days Toggles
	if (hasCoverRole) {
		const covRow = expandedBody.createDiv('bc-cal-side-toggle');
		covRow.createSpan({ text: t('cal_covers') });
		createEditorialToggle({
			parent: covRow,
			checked: showCovers,
			ariaLabel: t('cal_covers'),
			onChange: (on) => onToggleCovers(on),
		});
	}

	if ((layout === 'agenda' || layout === 'list') && viewMode !== 'year') {
		const emptyRow = expandedBody.createDiv('bc-cal-side-toggle');
		emptyRow.createSpan({ text: t('cal_hide_empty') });
		createEditorialToggle({
			parent: emptyRow,
			checked: hideEmptyDays,
			ariaLabel: t('cal_hide_empty'),
			onChange: (on) => onToggleHideEmpty(on),
		});
	}

	// 8. Compact Multi-Select Card Metadata Popover (Single-Space only, up to 2 fields)
	const metaCandidates = space
		? schema.filter(p =>
			p.kind === 'note' &&
			p.key !== activeDateField &&
			p.key !== space.roles.coverImage &&
			p.key !== 'title' &&
			!/url|image|id$/i.test(p.key),
		)
		: [];

	if (space && metaCandidates.length > 0) {
		const metaBlock = expandedBody.createDiv('bc-cal-side-block');
		metaBlock.createDiv({ text: t('cal_card_meta'), cls: 'bc-cal-side-lbl bc-mono' });

		const triggerBtn = metaBlock.createEl('button', {
			type: 'button',
			cls: 'bc-btn bc-cal-meta-trigger',
		});
		const triggerVal = triggerBtn.createSpan({ cls: 'bc-cal-meta-trigger-val bc-mono' });
		const triggerRight = triggerBtn.createSpan({ cls: 'bc-cal-meta-trigger-right' });
		const triggerBadge = triggerRight.createSpan({ cls: 'bc-cal-meta-count bc-mono' });
		createIcon(triggerRight, 'chevron-down', 13);

		const syncMetaTrigger = () => {
			const sel = space.calendarMetaFields ?? [];
			triggerVal.textContent = sel.length > 0 ? sel.join(', ') : t('cal_meta_none');
			triggerVal.classList.toggle('is-empty', sel.length === 0);
			triggerBadge.textContent = `${sel.length}/2`;
			triggerBadge.dataset.active = String(sel.length > 0);
		};
		syncMetaTrigger();

		triggerBtn.onclick = (e) => {
			e.stopPropagation();
			if (closePopoverForHost(triggerBtn, 'cal-meta-picker')) return;

			const sel = space.calendarMetaFields ?? [];
			const rank = new Map(sel.map((k, i) => [k, i] as const));
			const byKey = new Map<string, string>(metaCandidates.map(p => [p.key, p.type]));
			for (const k of sel) if (!byKey.has(k)) byKey.set(k, '');
			const items = [...byKey.entries()]
				.sort((a, b) => {
					const ra = rank.get(a[0]);
					const rb = rank.get(b[0]);
					if (ra !== undefined && rb !== undefined) return ra - rb;
					if (ra !== undefined) return -1;
					if (rb !== undefined) return 1;
					return a[0].localeCompare(b[0]);
				})
				.map(([key, type]) => ({ key, type: type || undefined }));

			openPropertyPickerPopover({
				host: triggerBtn,
				key: 'cal-meta-picker',
				title: t('cal_card_meta'),
				align: 'left',
				width: '260px',
				maxSelected: 2,
				items,
				getSelected: () => space.calendarMetaFields ?? [],
				onToggle: (propKey) => {
					onToggleMetaField(propKey);
					syncMetaTrigger();
				},
			});
		};
	}

	// ═══════════════════════════════════════════════════════════════════════════
	// B. COLLAPSED SLIM ICON RAIL (54px)
	// ═══════════════════════════════════════════════════════════════════════════
	const railBody = aside.createDiv('bc-cal-rail-body bc-scroll');

	// 1. Compact MMM / DD Today Pill
	const todayPill = railBody.createEl('button', {
		type: 'button',
		cls: 'bc-cal-rail-today',
		attr: { 'aria-label': `${t('cal_today')} · ${todayIso}` },
	});
	todayPill.createSpan({ text: monthsShort[now.getUTCMonth()].toUpperCase(), cls: 'bc-mono bc-cal-rail-today-mo' });
	todayPill.createSpan({ text: String(now.getUTCDate()).padStart(2, '0'), cls: 'bc-display bc-cal-rail-today-day' });
	todayPill.onclick = () => onJumpToday();

	// 2. < MMM > Mini Stepper
	const miniStepper = railBody.createDiv('bc-cal-rail-stepper');
	miniStepper.createDiv({
		text: viewMode === 'year' ? String(year).slice(-2) : monthsShort[month - 1].toUpperCase(),
		cls: 'bc-mono bc-cal-rail-mo',
		attr: { 'aria-label': titleText },
	});
	const miniStepBtns = miniStepper.createDiv('bc-cal-rail-step-btns');
	const railPrev = miniStepBtns.createEl('button', {
		type: 'button',
		cls: 'bc-cal-rail-step-btn',
		attr: { 'aria-label': t('inspector_prev') },
	});
	createIcon(railPrev, 'chevron-left', 13);
	railPrev.onclick = () => onStepPeriod(-1);

	const railNext = miniStepBtns.createEl('button', {
		type: 'button',
		cls: 'bc-cal-rail-step-btn',
		attr: { 'aria-label': t('inspector_next') },
	});
	createIcon(railNext, 'chevron-right', 13);
	railNext.onclick = () => onStepPeriod(1);

	// 3. Vertical Grid | List | Agenda Icon Buttons
	const railLayouts = railBody.createDiv('bc-cal-rail-layouts');
	const layoutOpts: { value: CalendarLayoutMode; icon: string; label: string }[] = [
		{ value: 'grid',   icon: 'layout-grid',   label: t('cal_layout_grid') },
		{ value: 'list',   icon: 'layout-list',   label: t('cal_layout_list') },
		{ value: 'agenda', icon: 'align-justify', label: t('cal_layout_agenda') },
	];
	for (const opt of layoutOpts) {
		const btn = railLayouts.createEl('button', {
			type: 'button',
			cls: 'bc-cal-rail-icon-btn',
			attr: { 'aria-label': opt.label },
		});
		btn.dataset.active = String(layout === opt.value && viewMode !== 'year');
		createIcon(btn, opt.icon, 15);
		btn.onclick = () => onChangeLayout(opt.value);
	}

	// 4. Week-by-Week Horizontal Mini Activity Bars (.bc-rail-week)
	const railWeeksHost = railBody.createDiv('bc-cal-rail-weeks');
	const railWeeks: HTMLButtonElement[] = [];
	for (let w = 0; w < numWeeks; w++) {
		const total = weekTotals[w];
		const pct = total > 0 ? Math.max(16, Math.round((total / maxWeekTotal) * 100)) : 0;
		const wkBtn = railWeeksHost.createEl('button', {
			type: 'button',
			cls: `bc-rail-week ${w === todayWeekRow ? 'has-today' : ''}`,
			attr: {
				'aria-label': `W${w + 1}`,
			},
		});
		wkBtn.dataset.weekRow = String(w);
		const track = wkBtn.createSpan('bc-rail-week-track');
		const fill = track.createSpan('bc-rail-week-fill');
		fill.style.width = `${pct}%`;
		const targetIso = weekFirstIso[w];
		if (targetIso) {
			wkBtn.onclick = () => onSelectDay(targetIso);
		}
		railWeeks.push(wkBtn);
	}

	// ═══════════════════════════════════════════════════════════════════════════
	// C. PINNED BOTTOM-LEFT COLLAPSE / EXPAND BUTTON (Exact same anchor!)
	// ═══════════════════════════════════════════════════════════════════════════
	const foot = aside.createDiv('bc-cal-side-foot');
	const collapseBtn = foot.createEl('button', {
		type: 'button',
		cls: 'bc-btn bc-btn-ghost bc-cal-collapse-btn',
		attr: {
			'aria-label': collapsed ? t('cal_sidebar_open') : t('cal_collapse'),
		},
	});
	const collapseIcon = createIcon(collapseBtn, collapsed ? 'panel-left-open' : 'panel-left-close', 14);
	collapseBtn.createSpan({ text: t('cal_collapse'), cls: 'bc-cal-collapse-lbl' });
	collapseBtn.onclick = () => onCollapseToggle();

	// ═══════════════════════════════════════════════════════════════════════════
	// D. LIVE HANDLE FOR SMOOTH COLLAPSE + SCROLL-SYNCED FOCUS FRAME
	// ═══════════════════════════════════════════════════════════════════════════
	const setActiveRailWeek = (weekRow: number | null) => {
		for (const btn of railWeeks) {
			btn.classList.toggle('is-active', weekRow !== null && Number(btn.dataset.weekRow) === weekRow);
		}
	};

	const hideFocus = () => {
		focusBox.classList.remove('is-visible');
		setActiveRailWeek(null);
	};

	const syncFocusWeek = (weekRow: number | null) => {
		setActiveRailWeek(weekRow);
		if (weekRow === null || aside.classList.contains('is-collapsed')) {
			focusBox.classList.remove('is-visible');
			return;
		}
		const cells = miniGrid.querySelectorAll<HTMLElement>(`[data-week-row="${weekRow}"]`);
		if (!cells.length) {
			focusBox.classList.remove('is-visible');
			return;
		}
		const first = cells[0];
		const last = cells[cells.length - 1];
		const left = first.offsetLeft;
		const top = first.offsetTop;
		const width = (last.offsetLeft + last.offsetWidth) - left;
		const height = Math.max(first.offsetHeight, last.offsetHeight);
		if (width <= 0 || height <= 0) return;

		focusBox.style.transform = `translate3d(${left - 2}px, ${top - 2}px, 0)`;
		focusBox.style.width = `${width + 4}px`;
		focusBox.style.height = `${height + 4}px`;
		focusBox.classList.add('is-visible');
	};

	const syncFocusDay = (iso: string | null) => {
		if (!iso) {
			hideFocus();
			return;
		}
		const tile = miniGrid.querySelector<HTMLElement>(`button.bc-cal-mini-day[data-iso="${iso}"]`);
		if (!tile) {
			hideFocus();
			return;
		}
		const w = Number(tile.dataset.weekRow);
		setActiveRailWeek(Number.isFinite(w) ? w : null);
		if (aside.classList.contains('is-collapsed') || tile.offsetWidth <= 0) {
			focusBox.classList.remove('is-visible');
			return;
		}
		focusBox.style.transform = `translate3d(${tile.offsetLeft - 2}px, ${tile.offsetTop - 2}px, 0)`;
		focusBox.style.width = `${tile.offsetWidth + 4}px`;
		focusBox.style.height = `${tile.offsetHeight + 4}px`;
		focusBox.classList.add('is-visible');
	};

	const setCollapsed = (nextCollapsed: boolean) => {
		aside.classList.toggle('is-collapsed', nextCollapsed);
		setLucideIcon(collapseIcon, nextCollapsed ? 'panel-left-open' : 'panel-left-close', 14);
		const tip = nextCollapsed ? t('cal_sidebar_open') : t('cal_collapse');
		collapseBtn.setAttribute('aria-label', tip);
		collapseBtn.setAttribute('aria-label', tip);
		if (nextCollapsed) {
			focusBox.classList.remove('is-visible');
		}
	};

	return {
		aside,
		miniGrid,
		focusBox,
		railWeeks,
		setCollapsed,
		syncFocusWeek,
		syncFocusDay,
		hideFocus,
	};
}
