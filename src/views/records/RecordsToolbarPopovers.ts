import type {
	FilterGroup,
	PropertyDescriptor,
	SavedBaseView,
	SpaceConfig,
	VaultRecord,
} from '../../types';
import {
	attachListDragReorder,
	closePopoverForHost,
	createAnchoredPopover,
	createCompactUtilButton,
	createEditorialCheckbox,
	createEditorialDropdown,
	createEditorialToggle,
	createIcon,
	getPropertyTypeIcon,
	getSortDirectionLabel,
	setButtonContent,
} from '../../ui/primitives';
import { countFilterRules, renderFilterGroupEditor } from '../../ui/FilterGroupEditor';
import { openFormulaModal } from '../../ui/FormulaModal';
import { uid } from '../../settings/SettingsRenderer';
import { t } from '../../i18n';

/** Multi-level Sort Popover Button (Obsidian Bases style: zero-shift button or compact square icon, drag reorder). */
export function renderSortPopoverButton(
	parent: HTMLElement,
	view: Pick<SavedBaseView, 'sorts'>,
	schema: PropertyDescriptor[],
	onChanged: () => Promise<void>,
	isOverriddenByDrill = false,
	opts?: { compactIcon?: boolean; key?: string },
): void {
	const popKey = opts?.key ?? 'records-sort';
	const isActive = () => !isOverriddenByDrill && view.sorts.length > 0;
	let hostEl: HTMLElement;
	let syncSignal: () => void;

	if (opts?.compactIcon) {
		const handle = createCompactUtilButton({
			parent,
			icon: 'arrow-up-down',
			label: t('base_sort'),
			active: isActive(),
			hasMenu: true,
		});
		hostEl = handle.el;
		syncSignal = () => {
			const on = isActive();
			handle.setActive(on);
			handle.setTooltip(on ? `${t('base_sort')} (${view.sorts.length})` : t('base_sort'));
		};
		syncSignal();
	} else {
		const wrap = parent.createDiv('bc-dropdown');
		const btn = wrap.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-ghost bc-tb-signal-btn' });
		setButtonContent(btn, 'arrow-up-down', t('base_sort'), 14);
		hostEl = wrap;
		syncSignal = () => {
			btn.dataset.signal = String(isActive());
		};
		syncSignal();
	}

	const triggerEl = opts?.compactIcon ? hostEl : hostEl.querySelector<HTMLButtonElement>('button')!;
	triggerEl.onclick = (e) => {
		e.stopPropagation();
		if (closePopoverForHost(hostEl, popKey)) return;
		const pop = createAnchoredPopover({ host: hostEl, key: popKey, align: 'right', width: '348px' });
		const schemaMap = new Map(schema.map(p => [p.key, p]));
		let draggedId: string | null = null;

		const draw = () => {
			syncSignal();
			pop.el.empty();
			const sec = pop.el.createDiv('bc-pop-section bc-bases-pop-compact');
			sec.createDiv({ text: t('base_sort_by'), cls: 'bc-pop-title' });

			const rowsList = sec.createDiv('bc-sort-rows');
			view.sorts.forEach((s, idx) => {
				const row = rowsList.createDiv('bc-sort-row');
				const grip = createIcon(row, 'grip-vertical', 12, 'bc-drag-grip');
				grip.style.opacity = view.sorts.length > 1 ? '' : '0.28';

				if (view.sorts.length > 1) {
					attachListDragReorder({
						el: row,
						container: rowsList,
						id: s.id,
						getDraggedId: () => draggedId,
						setDraggedId: (id) => { draggedId = id; },
						onReorder: async (fromId, toId) => {
							const fi = view.sorts.findIndex(x => x.id === fromId);
							const ti = view.sorts.findIndex(x => x.id === toId);
							if (fi < 0 || ti < 0 || fi === ti) return;
							const [moved] = view.sorts.splice(fi, 1);
							view.sorts.splice(ti, 0, moved);
							await onChanged();
							draw();
						},
					});
				}

				const propHost = row.createDiv('bc-sort-prop-col');
				createEditorialDropdown({
					parent: propHost,
					fullWidth: true,
					mono: true,
					searchable: schema.length > 6,
					value: s.property,
					options: schema.map(p => ({ value: p.key, label: p.key, icon: getPropertyTypeIcon(p) })),
					onChange: async (prop) => { s.property = prop; await onChanged(); draw(); },
				});

				const propDesc = schemaMap.get(s.property);
				const dirHost = row.createDiv('bc-sort-dir-col');
				createEditorialDropdown<'asc' | 'desc'>({
					parent: dirHost,
					fullWidth: true,
					align: 'right',
					value: s.direction,
					options: [
						{ value: 'asc', label: getSortDirectionLabel(propDesc?.type, 'asc') },
						{ value: 'desc', label: getSortDirectionLabel(propDesc?.type, 'desc') },
					],
					onChange: async (dir) => {
						s.direction = dir;
						await onChanged();
						draw();
					},
				});

				const del = row.createEl('button', {
					type: 'button',
					cls: 'bc-btn bc-btn-ghost bc-btn-icon bc-sort-del-btn',
					attr: { 'aria-label': t('remove_widget') },
				});
				createIcon(del, 'trash-2', 13);
				del.onclick = async () => { view.sorts.splice(idx, 1); await onChanged(); draw(); };
			});

			const addBtn = sec.createEl('button', { type: 'button', cls: 'bc-pop-add-btn' });
			createIcon(addBtn, 'plus', 13);
			addBtn.createSpan({ text: t('base_add_sort').replace(/^\+\s*/, '') });
			addBtn.onclick = async () => {
				view.sorts.push({ id: uid('s'), property: schema[0]?.key ?? 'file.name', direction: 'desc' });
				await onChanged();
				draw();
			};
		};
		draw();
	};
}

/** Group-By Popover Button (primary group, Split list values, 2-level Then by Sub-group, Collapse/Expand all). */
export function renderGroupPopoverButton(
	parent: HTMLElement,
	view: SavedBaseView,
	schema: PropertyDescriptor[],
	onChanged: () => Promise<void>,
	pausedByDrill = false,
	opts?: {
		onCollapseAll?: () => void;
		onExpandAll?: () => void;
	},
): void {
	const wrap = parent.createDiv('bc-dropdown');
	const hasSavedGroup = Boolean(view.groupBy?.property);
	const isActive = hasSavedGroup && !pausedByDrill;
	const btn = wrap.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-ghost bc-tb-signal-btn' });
	btn.dataset.signal = String(isActive);
	setButtonContent(btn, 'layout-list', t('base_group'), 14);

	btn.onclick = (e) => {
		e.stopPropagation();
		if (closePopoverForHost(wrap, 'records-group')) return;
		const pop = createAnchoredPopover({ host: wrap, key: 'records-group', align: 'right', width: '348px' });
		const schemaMap = new Map(schema.map(p => [p.key, p]));

		const draw = () => {
			pop.el.empty();
			const sec = pop.el.createDiv('bc-pop-section bc-bases-pop-compact');
			sec.createDiv({ text: t('base_group_by'), cls: 'bc-pop-title' });

			const curProp = view.groupBy?.property ?? '';
			const curDir: 'asc' | 'desc' = view.groupBy?.direction ?? 'desc';
			const propDesc = curProp ? schemaMap.get(curProp) : undefined;

			const row = sec.createDiv('bc-sort-row');
			const propHost = row.createDiv('bc-sort-prop-col');
			createEditorialDropdown({
				parent: propHost,
				fullWidth: true,
				mono: true,
				searchable: schema.length > 6,
				value: curProp,
				placeholder: t('base_pick_prop'),
				options: schema.map(p => ({ value: p.key, label: p.key, icon: getPropertyTypeIcon(p) })),
				onChange: async (prop) => {
					const prev = view.groupBy;
					const keepSub = prev?.subProperty && prev.subProperty !== prop;
					view.groupBy = {
						property: prop,
						direction: prev?.direction ?? curDir,
						...(prev?.splitList ? { splitList: true } : {}),
						...(keepSub ? { subProperty: prev.subProperty, subDirection: prev.subDirection ?? 'asc' } : {}),
					};
					await onChanged();
					draw();
				},
			});

			const dirHost = row.createDiv('bc-sort-dir-col');
			const { button: dirBtn } = createEditorialDropdown<'asc' | 'desc'>({
				parent: dirHost,
				fullWidth: true,
				align: 'right',
				value: curDir,
				options: [
					{ value: 'asc', label: getSortDirectionLabel(propDesc?.type, 'asc') },
					{ value: 'desc', label: getSortDirectionLabel(propDesc?.type, 'desc') },
				],
				onChange: async (dir) => {
					if (!view.groupBy?.property) return;
					view.groupBy.direction = dir;
					await onChanged();
					draw();
				},
			});
			dirBtn.disabled = !curProp;

			const clrBtn = row.createEl('button', {
				type: 'button',
				cls: 'bc-btn bc-btn-ghost bc-btn-icon bc-sort-del-btn',
				attr: { 'aria-label': t('dp_clear') },
			});
			createIcon(clrBtn, 'trash-2', 13);
			clrBtn.disabled = !curProp;
			clrBtn.onclick = async () => {
				if (!view.groupBy) return;
				view.groupBy = undefined;
				await onChanged();
				draw();
			};

			if (curProp) {
				// 1. Split list values toggle (exploded multi-value grouping)
				const splitWrap = sec.createDiv('bc-group-pop-divider');
				const toggleRow = splitWrap.createDiv('bc-group-pop-toggle-row');
				const toggleMeta = toggleRow.createDiv('bc-group-pop-toggle-meta');
				toggleMeta.createDiv({ text: t('lib_group_split_list'), cls: 'bc-group-pop-toggle-lbl' });
				toggleMeta.createDiv({ text: t('lib_group_split_list_desc'), cls: 'bc-group-pop-toggle-desc' });
				createEditorialToggle({
					parent: toggleRow,
					checked: Boolean(view.groupBy?.splitList),
					ariaLabel: t('lib_group_split_list'),
					onChange: async (checked) => {
						if (!view.groupBy) return;
						if (checked) view.groupBy.splitList = true;
						else delete view.groupBy.splitList;
						await onChanged();
						draw();
					},
				});

				// 2. Then by (Sub-group) 2-level nested grouping
				const subWrap = sec.createDiv('bc-group-pop-divider bc-group-pop-sub-sec');
				subWrap.createDiv({ text: t('lib_group_sub'), cls: 'bc-pop-title' });

				const curSubProp = view.groupBy?.subProperty && view.groupBy.subProperty !== curProp
					? view.groupBy.subProperty
					: '';
				const curSubDir: 'asc' | 'desc' = view.groupBy?.subDirection ?? 'asc';
				const subPropDesc = curSubProp ? schemaMap.get(curSubProp) : undefined;

				const subRow = subWrap.createDiv('bc-sort-row');
				const subPropHost = subRow.createDiv('bc-sort-prop-col');
				createEditorialDropdown({
					parent: subPropHost,
					fullWidth: true,
					mono: true,
					searchable: true,
					value: curSubProp,
					placeholder: t('lib_group_sub_none'),
					options: [
						{ value: '', label: t('lib_group_sub_none') },
						...schema
							.filter(p => p.key !== curProp)
							.map(p => ({ value: p.key, label: p.key, icon: getPropertyTypeIcon(p) })),
					],
					onChange: async (subProp) => {
						if (!view.groupBy) return;
						if (!subProp) {
							delete view.groupBy.subProperty;
							delete view.groupBy.subDirection;
						} else {
							view.groupBy.subProperty = subProp;
							view.groupBy.subDirection = view.groupBy.subDirection ?? 'asc';
						}
						await onChanged();
						draw();
					},
				});

				if (curSubProp) {
					const subDirHost = subRow.createDiv('bc-sort-dir-col');
					createEditorialDropdown<'asc' | 'desc'>({
						parent: subDirHost,
						fullWidth: true,
						align: 'right',
						value: curSubDir,
						options: [
							{ value: 'asc', label: getSortDirectionLabel(subPropDesc?.type, 'asc') },
							{ value: 'desc', label: getSortDirectionLabel(subPropDesc?.type, 'desc') },
						],
						onChange: async (dir) => {
							if (!view.groupBy?.subProperty) return;
							view.groupBy.subDirection = dir;
							await onChanged();
							draw();
						},
					});

					const clrSubBtn = subRow.createEl('button', {
						type: 'button',
						cls: 'bc-btn bc-btn-ghost bc-btn-icon bc-sort-del-btn',
						attr: { 'aria-label': t('dp_clear') },
					});
					createIcon(clrSubBtn, 'x', 13);
					clrSubBtn.onclick = async () => {
						if (!view.groupBy) return;
						delete view.groupBy.subProperty;
						delete view.groupBy.subDirection;
						await onChanged();
						draw();
					};
				}
			}
		};
		draw();
	};
}

/** All-Views & This-View Filter Builder Popover Button (zero-shift signal button or compact square icon + Typed Boolean/Date + Live Autocomplete). */
export function renderFilterPopoverButton(
	parent: HTMLElement,
	space: SpaceConfig,
	view: SavedBaseView,
	schema: PropertyDescriptor[],
	records: VaultRecord[],
	onChanged: () => Promise<void>,
	opts?: {
		hideGlobalFilters?: boolean;
		isPausedDuringDrill?: boolean;
		globalFiltersOverride?: FilterGroup;
		compactIcon?: boolean;
		key?: string;
	},
): void {
	const hideGlobal = Boolean(opts?.hideGlobalFilters);
	const globalGroup = opts?.globalFiltersOverride ?? space.globalFilters;
	const popKey = opts?.key ?? 'records-filter';
	const getCount = () => (hideGlobal ? 0 : countFilterRules(globalGroup)) + countFilterRules(view.filters);

	let hostEl: HTMLElement;
	let syncSignal: () => void;

	if (opts?.compactIcon) {
		const handle = createCompactUtilButton({
			parent,
			icon: 'list-filter',
			label: t('base_filter'),
			active: getCount() > 0 && !opts?.isPausedDuringDrill,
			hasMenu: true,
		});
		hostEl = handle.el;
		syncSignal = () => {
			const c = getCount();
			const on = c > 0 && !opts?.isPausedDuringDrill;
			handle.setActive(on);
			handle.setTooltip(on ? `${t('base_filter')} (${c})` : t('base_filter'));
		};
		syncSignal();
	} else {
		const wrap = parent.createDiv('bc-dropdown');
		const btn = wrap.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-ghost bc-tb-signal-btn' });
		setButtonContent(btn, 'list-filter', t('base_filter'), 14);
		hostEl = wrap;
		syncSignal = () => {
			btn.dataset.signal = String(getCount() > 0 && !opts?.isPausedDuringDrill);
		};
		syncSignal();
	}

	const triggerEl = opts?.compactIcon ? hostEl : hostEl.querySelector<HTMLButtonElement>('button')!;
	triggerEl.onclick = (e) => {
		e.stopPropagation();
		if (closePopoverForHost(hostEl, popKey)) return;
		const pop = createAnchoredPopover({ host: hostEl, key: popKey, align: 'right', width: '510px' });
		const suggestionCache = new Map<string, string[]>();

		const draw = () => {
			syncSignal();
			pop.el.empty();
			if (!hideGlobal) {
				renderFilterGroupEditor({
					host: pop.el,
					title: `${t('base_all_views')} (${countFilterRules(globalGroup)})`,
					group: globalGroup,
					schema,
					records,
					formulas: space.formulas,
					suggestionCache,
					onChanged: async () => {
						syncSignal();
						await onChanged();
					},
					onRedraw: draw,
				});
			}
			const viewHost = hideGlobal ? pop.el : pop.el.createDiv('bc-pop-divider');
			renderFilterGroupEditor({
				host: viewHost,
				title: `${t('base_this_view')} (${countFilterRules(view.filters)})`,
				group: view.filters,
				schema,
				records,
				formulas: space.formulas,
				suggestionCache,
				onChanged: async () => {
					syncSignal();
					await onChanged();
				},
				onRedraw: draw,
			});
		};
		draw();
	};
}

/** Obsidian Bases-style Properties Picker ([Checkbox] [Type Icon] [Property Name], active rows draggable with 0px shift). */
export function renderPropertiesPopoverButton(params: {
	parent: HTMLElement;
	studioRoot: HTMLElement;
	space: SpaceConfig;
	view: SavedBaseView;
	schema: PropertyDescriptor[];
	sampleRecord: VaultRecord | undefined;
	onChanged: () => Promise<void>;
}): void {
	const { parent, studioRoot, space, view, schema, sampleRecord, onChanged } = params;
	const wrap = parent.createDiv('bc-dropdown');
	const btn = wrap.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-ghost bc-tb-signal-btn' });
	setButtonContent(btn, 'list', t('base_properties'), 14);

	btn.onclick = (e) => {
		e.stopPropagation();
		if (closePopoverForHost(wrap, 'records-props')) return;
		const pop = createAnchoredPopover({ host: wrap, key: 'records-props', align: 'right', width: '272px' });
		let q = '';
		let draggedKey: string | null = null;

		const sec = pop.el.createDiv('bc-pop-section');
		const searchIn = sec.createEl('input', { type: 'text', cls: 'bc-input', placeholder: t('base_find_prop') });
		searchIn.classList.add('bc-w-full');
		const list = sec.createDiv('bc-dropdown-list bc-scroll');

		// Freeze row order while popover stays open so clicking checkboxes toggles IN PLACE (no jumping to top!).
		// Checked properties appear grouped at the top on open and can be drag-reordered at any time.
		const getActiveSchema = () =>
			schema.filter(p => p.kind !== 'formula' || p.key.slice('formula.'.length) in space.formulas);
		const buildInitialOrder = (): string[] => {
			const activeSchema = getActiveSchema();
			const validSet = new Set(activeSchema.map(p => p.key));
			const seen = new Set<string>();
			const order: string[] = [];
			for (const k of view.visibleProperties) {
				if (validSet.has(k) && !seen.has(k)) {
					seen.add(k);
					order.push(k);
				}
			}
			for (const p of activeSchema) {
				if (!seen.has(p.key)) {
					seen.add(p.key);
					order.push(p.key);
				}
			}
			return order;
		};
		let sessionOrder = buildInitialOrder();

		const drawList = () => {
			const savedScroll = list.scrollTop;
			list.empty();
			const activeSchema = getActiveSchema();
			const byKey = new Map(activeSchema.map(p => [p.key, p]));
			const visibleSet = new Set(view.visibleProperties);
			const activeCount = activeSchema.filter(p => visibleSet.has(p.key)).length;

			// Sync any newly added/removed formulas while preserving existing order
			sessionOrder = sessionOrder.filter(k => byKey.has(k));
			for (const p of activeSchema) {
				if (!sessionOrder.includes(p.key)) sessionOrder.push(p.key);
			}

			const orderedProps = sessionOrder
				.map(k => byKey.get(k))
				.filter((p): p is PropertyDescriptor => Boolean(p && (!q || p.key.toLowerCase().includes(q))));

			const renderPropRow = (p: PropertyDescriptor, on: boolean) => {
				const isFormula = p.kind === 'formula';
				const rowHost = list.createDiv('bc-prop-row');
				rowHost.dataset.active = String(on);

				const item = rowHost.createEl('button', { type: 'button', cls: 'bc-dropdown-item bc-mono' });
				const l = item.createSpan('bc-prop-item-main');
				createEditorialCheckbox({ parent: l, checked: on });
				const typeIco = createIcon(l, getPropertyTypeIcon(p), 13, 'bc-prop-type-ico');
				if (on && activeCount > 1) {
					typeIco.classList.add('is-draggable');
				}
				const k = l.createSpan({ text: p.key, cls: 'bc-prop-item-key' });
				if (isFormula) k.classList.add('bc-text-accent');

				item.onclick = async () => {
					view.propertiesInitialized = true;
					view.visibleProperties = on
						? view.visibleProperties.filter(x => x !== p.key)
						: [...view.visibleProperties, p.key];
					drawList();
					await onChanged();
				};

				if (on && activeCount > 1) {
					rowHost.classList.add('is-draggable-row');
					attachListDragReorder({
						el: rowHost,
						container: list,
						id: p.key,
						getDraggedId: () => draggedKey,
						setDraggedId: (next) => { draggedKey = next; },
						onReorder: async (fromKey, toKey) => {
							const fromIdx = view.visibleProperties.indexOf(fromKey);
							const toIdx = view.visibleProperties.indexOf(toKey);
							if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return;
							const [moved] = view.visibleProperties.splice(fromIdx, 1);
							view.visibleProperties.splice(toIdx, 0, moved);
							const sFrom = sessionOrder.indexOf(fromKey);
							const sTo = sessionOrder.indexOf(toKey);
							if (sFrom >= 0 && sTo >= 0 && sFrom !== sTo) {
								const [sMoved] = sessionOrder.splice(sFrom, 1);
								sessionOrder.splice(sTo, 0, sMoved);
							}
							view.propertiesInitialized = true;
							drawList();
							await onChanged();
						},
					});
				}

				if (isFormula) {
					const fName = p.key.slice('formula.'.length);
					const editBtn = rowHost.createEl('button', {
						type: 'button',
						cls: 'bc-btn bc-btn-ghost bc-prop-formula-btn',
						attr: { 'aria-label': t('fm_edit_btn') },
					});
					createIcon(editBtn, 'pencil', 12);
					editBtn.onclick = (ev) => {
						ev.stopPropagation();
						pop.close();
						openFormulaModal({
							studioRoot,
							space,
							schema,
							sampleRecord,
							initialName: fName,
							initialExpr: space.formulas[fName] ?? p.formulaExpr ?? '',
							onSave: async (nextName, nextExpr) => {
								const oldKey = `formula.${fName}`;
								const nextKey = `formula.${nextName}`;
								if (nextName !== fName) {
									delete space.formulas[fName];
									for (const bv of space.baseViews) {
										if (bv.visibleProperties.includes(oldKey)) {
											bv.visibleProperties = Array.from(
												new Set(bv.visibleProperties.map(x => (x === oldKey ? nextKey : x))),
											);
										}
										if (bv.summaries && oldKey in bv.summaries) {
											bv.summaries[nextKey] = bv.summaries[oldKey];
											delete bv.summaries[oldKey];
										}
									}
								}
								space.formulas[nextName] = nextExpr;
								if (!view.visibleProperties.includes(nextKey)) view.visibleProperties.push(nextKey);
								await onChanged();
							},
						});
					};

					const delBtn = rowHost.createEl('button', {
						type: 'button',
						cls: 'bc-btn bc-btn-ghost bc-btn-danger bc-prop-formula-btn',
						attr: { 'aria-label': t('fm_delete_btn') },
					});
					createIcon(delBtn, 'x', 12);
					delBtn.onclick = async (ev) => {
						ev.stopPropagation();
						delete space.formulas[fName];
						for (const bv of space.baseViews) {
							bv.visibleProperties = bv.visibleProperties.filter(x => x !== p.key);
							if (bv.summaries && p.key in bv.summaries) {
								delete bv.summaries[p.key];
							}
						}
						drawList();
						await onChanged();
					};
				}
			};

			for (const p of orderedProps) renderPropRow(p, visibleSet.has(p.key));
			list.scrollTop = savedScroll;
		};
		searchIn.oninput = () => { q = searchIn.value.trim().toLowerCase(); drawList(); };
		drawList();

		const foot = sec.createDiv('bc-pop-divider');
		foot.classList.add('bc-s-181');
		const addF = foot.createEl('button', { type: 'button', cls: 'bc-dropdown-item bc-mono' });
		const addFLeft = addF.createSpan('bc-prop-item-main');
		createIcon(addFLeft, 'sigma', 13);
		addFLeft.createSpan({ text: t('base_add_formula') });
		addF.classList.add('bc-u-accent');
		addF.onclick = () => {
			pop.close();
			openFormulaModal({
				studioRoot,
				space,
				schema,
				sampleRecord,
				onSave: async (name, expr) => {
					space.formulas[name] = expr;
					const fKey = `formula.${name}`;
					if (!view.visibleProperties.includes(fKey)) view.visibleProperties.push(fKey);
					await onChanged();
				},
			});
		};

		const hideAll = foot.createEl('button', { type: 'button', cls: 'bc-dropdown-item bc-mono' });
		const hideAllLeft = hideAll.createSpan('bc-prop-item-main');
		createIcon(hideAllLeft, 'eye-off', 13);
		hideAllLeft.createSpan({ text: t('base_hide_all') });
		hideAll.classList.add('bc-s-150');
		hideAll.onclick = async () => {
			view.propertiesInitialized = true;
			view.visibleProperties = [];
			await onChanged();
			drawList();
		};
	};
}
