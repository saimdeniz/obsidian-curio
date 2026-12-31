import type { BaseLayoutType, FilterGroup, PropertyDescriptor, SavedBaseView, ShelfViewMode, SpaceConfig } from '../../types';
import { cloneFilterGroup } from '../../core/QueryEngine';
import { uid } from '../../core/utils';
import {
	attachPointerListReorder,
	closePopoverForHost,
	createAnchoredPopover,
	createCompactUtilButton,
	createEditorialDropdown,
	createEditorialSegmented,
	createEditorialSlider,
	createIcon,
	getPropertyTypeIcon,
	setButtonContent,
} from '../../ui/primitives';
import { applyPosterDisplayVars } from '../../ui/primitives/PosterDisplayPopover';
import { createDefaultBaseView } from '../../settings/SettingsRenderer';
import { t } from '../../i18n';

export {
	buildGroupedRecords,
	buildSubGroupsForBucket,
	makePrimaryGroupKey,
	makeSubGroupKey,
	paginateGroupedRecordsBuckets,
	type GroupedRecordsBucket,
	type SubGroupedRecordsBucket,
} from './LibraryGrouping';

function cloneBaseView(src: SavedBaseView): SavedBaseView {
	return {
		...src,
		id: uid('view'),
		name: `${src.name} (${t('base_copy_suffix')})`,
		sorts: src.sorts.map(s => ({ ...s, id: uid('s') })),
		groupBy: src.groupBy ? { ...src.groupBy } : undefined,
		filters: cloneFilterGroup(src.filters, true),
		visibleProperties: [...src.visibleProperties],
		propertiesInitialized: src.propertiesInitialized ?? true,
		summaries: src.summaries ? { ...src.summaries } : {},
		...(src.columnWidths ? { columnWidths: { ...src.columnWidths } } : {}),
	};
}

/** Applies live `--bc-card-*` CSS variables to a Library / Addon Collection results host. */
export function applyRecordsCardVars(
	target: HTMLElement | null | undefined,
	activeView: SavedBaseView,
	cardSize: number,
	aspectRatio: number,
	imageFit?: 'cover' | 'contain',
): void {
	if (!target) return;
	applyPosterDisplayVars(
		target,
		'card',
		{
			cardSize,
			aspectRatio: Math.max(0.4, aspectRatio || 1.35),
			imageFit: imageFit ?? activeView.imageFit ?? 'cover',
		},
		{
			width: '--bc-card-min',
			ratio: '--bc-card-aspect',
			fit: '--bc-card-fit',
		},
	);
}

/** Ensures Space-level Collection views & global filter group exist and returns the tab's active view. */
export function resolveCollectionViewState(
	space: SpaceConfig,
	activeKey: 'ratingsActiveViewId' | 'favoritesActiveViewId' | 'notesActiveViewId' | 'shelvesActiveViewId',
): { views: SavedBaseView[]; globalFilters: FilterGroup; activeView: SavedBaseView } {
	if (!space.features.collectionViews?.length) {
		space.features.collectionViews = [createDefaultBaseView('All', space.roles.coverImage ?? '')];
	}
	if (!space.features.collectionGlobalFilters) {
		space.features.collectionGlobalFilters = { logic: 'and', rules: [] };
	}
	const views = space.features.collectionViews;
	const activeId = space.features[activeKey];
	const activeView = views.find(v => v.id === activeId) ?? views[0];
	return { views, globalFilters: space.features.collectionGlobalFilters, activeView };
}

/** Saved Views Switcher + Configure View Popover (Cards/Table, Card Size, Image Property, Fit, Aspect Ratio). */
export function renderViewSwitcherButton(params: {
	parent: HTMLElement;
	space: SpaceConfig;
	activeView: SavedBaseView;
	schema: PropertyDescriptor[];
	views?: SavedBaseView[];
	hideShelfLayout?: boolean;
	hideLayoutConfig?: boolean;
	compactIcon?: boolean;
	popKey?: string;
	align?: 'left' | 'right';
	onSelectViewId?: (viewId: string | undefined) => void;
	onSave: (fullRefresh?: boolean) => Promise<void>;
	onLiveCardStyle?: (cardSize: number, aspectRatio: number, imageFit?: 'cover' | 'contain') => void;
	rerender: () => void;
}): void {
	const {
		parent, space, activeView, schema, views, hideShelfLayout, hideLayoutConfig,
		compactIcon, popKey = 'records-view', align,
		onSelectViewId, onSave, onLiveCardStyle, rerender,
	} = params;
	const targetViews = views ?? space.baseViews;
	const selectView = (id: string | undefined) => {
		if (onSelectViewId) onSelectViewId(id);
		else space.activeBaseViewId = id;
	};

	const layoutIcon = (l: BaseLayoutType) => l === 'cards' ? 'layout-grid' : l === 'shelf' ? 'library' : 'table';
	let hostEl: HTMLElement;
	let triggerEl: HTMLButtonElement;

	if (compactIcon) {
		const isNonDefault = targetViews.length > 0 && activeView.id !== targetViews[0].id;
		const handle = createCompactUtilButton({
			parent,
			icon: 'layout-grid',
			label: activeView.name,
			tooltip: `${t('rec_view_default')}: ${activeView.name}`,
			active: isNonDefault,
			hasMenu: true,
		});
		hostEl = handle.el;
		triggerEl = handle.el;
	} else {
		const wrap = parent.createDiv('bc-dropdown');
		const btn = wrap.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-ghost bc-view-switcher-btn', attr: { 'aria-label': activeView.name } });
		const leftPart = btn.createSpan('bc-view-pick-inner');
		createIcon(leftPart, layoutIcon(activeView.layout), 15);
		leftPart.createSpan({ text: activeView.name, cls: 'bc-view-pick-label' });
		const chev = createIcon(btn, 'chevron-down', 13);
		chev.classList.add('bc-s-135');
		hostEl = wrap;
		triggerEl = btn;
	}

	triggerEl.onclick = (e) => {
		e.stopPropagation();
		if (closePopoverForHost(hostEl, popKey)) return;
		const pop = createAnchoredPopover({
			host: hostEl,
			key: popKey,
			align: align ?? (compactIcon ? 'right' : 'left'),
			width: '268px',
		});
		pop.el.addClass('bc-views-popover');

		const showList = () => {
			pop.el.classList.add('bc-s-217');
			pop.el.empty();

			let viewFilter = '';
			if (targetViews.length >= 3) {
				const searchBox = pop.el.createDiv('bc-views-search-wrap');
				createIcon(searchBox, 'search', 13, 'bc-views-search-ico');
				const searchIn = searchBox.createEl('input', {
					type: 'text',
					cls: 'bc-views-search-in',
					placeholder: t('base_search_views'),
				});
				searchIn.addEventListener('input', () => {
					viewFilter = searchIn.value.trim().toLowerCase();
					renderViewRows();
				});
			}

			const list = pop.el.createDiv('bc-dropdown-list bc-scroll');
			const renderViewRows = () => {
				list.empty();
				const matching = viewFilter
					? targetViews.filter(sv => sv.name.toLowerCase().includes(viewFilter))
					: targetViews;
				const canReorder = !viewFilter && targetViews.length > 1;
				matching.forEach((sv, idx) => {
					const row = list.createDiv('bc-view-row');
					if (canReorder) {
						row.classList.add('is-reorderable');
						attachPointerListReorder({
							container: list,
							el: row,
							index: idx,
							itemSelector: '.bc-view-row',
							ignoreSelector: '.bc-view-cfg-btn',
							onReorder: async (fromIdx, toIdx) => {
								if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return;
								const [moved] = targetViews.splice(fromIdx, 1);
								targetViews.splice(toIdx, 0, moved);
								renderViewRows();
								await onSave(false);
							},
						});
					}

					const pick = row.createEl('button', {
						type: 'button',
						cls: 'bc-dropdown-item bc-view-pick',
						attr: { 'aria-label': sv.name },
					});
					pick.dataset.active = String(sv.id === activeView.id);
					const pickLeft = pick.createSpan('bc-view-pick-inner');
					createIcon(pickLeft, layoutIcon(sv.layout), 14);
					pickLeft.createSpan({ text: sv.name, cls: 'bc-view-pick-label', attr: { 'aria-label': sv.name } });
					pick.onclick = async () => {
						selectView(sv.id);
						pop.close();
						await onSave(false);
						rerender();
					};

					const cfgBtn = row.createEl('button', {
						type: 'button',
						cls: 'bc-btn bc-btn-ghost bc-view-cfg-btn',
						attr: { 'aria-label': t('base_configure_view') },
					});
					createIcon(cfgBtn, 'chevron-right', 13);
					cfgBtn.classList.add('bc-s-219');
					cfgBtn.onclick = async (ev) => {
						ev.stopPropagation();
						const switched = activeView.id !== sv.id;
						selectView(sv.id);
						if (switched) {
							await onSave(false);
							rerender();
						}
						showConfigure(sv);
					};
				});
			};
			renderViewRows();

			const foot = pop.el.createDiv('bc-pop-divider');
			foot.classList.add('bc-s-218');
			const addBtn = foot.createEl('button', { type: 'button', text: t('base_add_view'), cls: 'bc-dropdown-item bc-mono' });
			addBtn.classList.add('bc-u-accent');
			addBtn.onclick = async () => {
				const nv = createDefaultBaseView(`${t('rec_view_default')} ${targetViews.length + 1}`, space.roles.coverImage ?? '');
				targetViews.push(nv);
				selectView(nv.id);
				await onSave(false);
				rerender();
				showConfigure(nv);
			};
		};

		const showConfigure = (v: SavedBaseView) => {
			pop.el.classList.add('bc-s-217');
			pop.el.empty();
			const sec = pop.el.createDiv('bc-pop-section');

			const head = sec.createDiv();
			head.classList.add('bc-s-220');
			const backBtn = head.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-ghost bc-mono' });
			setButtonContent(backBtn, 'chevron-left', t('base_configure_view'), 13);
			backBtn.classList.add('bc-s-221');
			backBtn.onclick = () => showList();

			const headActions = head.createDiv();
			headActions.classList.add('bc-u-inline-row');

			const dupHeadBtn = headActions.createEl('button', {
				type: 'button',
				cls: 'bc-btn bc-btn-ghost',
				attr: { 'aria-label': t('base_duplicate_view') },
			});
			createIcon(dupHeadBtn, 'copy', 12);
			dupHeadBtn.classList.add('bc-s-222');
			dupHeadBtn.onclick = async () => {
				const copy = cloneBaseView(v);
				targetViews.push(copy);
				selectView(copy.id);
				await onSave(false);
				rerender();
				showConfigure(copy);
			};

			if (targetViews.length > 1) {
				const delBtn = headActions.createEl('button', {
					type: 'button',
					cls: 'bc-btn bc-btn-ghost bc-btn-danger',
					attr: { 'aria-label': t('base_delete_view') },
				});
				createIcon(delBtn, 'trash-2', 13);
				delBtn.classList.add('bc-s-222');
				delBtn.onclick = async () => {
					const idx = targetViews.findIndex(x => x.id === v.id);
					if (idx > -1) targetViews.splice(idx, 1);
					selectView(targetViews[0]?.id);
					if (!views && space.activeBaseViewId === v.id) space.activeBaseViewId = targetViews[0]?.id;
					pop.close();
					await onSave(false);
					rerender();
				};
			}

			const nameIn = sec.createEl('input', { type: 'text', cls: 'bc-input', value: v.name });
			nameIn.classList.add('bc-w-full');
			nameIn.addEventListener('change', () => {
				v.name = nameIn.value.trim() || t('rec_view_default');
				void onSave(false).then(() => rerender());
			});

			if (hideLayoutConfig) return;

			const lLbl = sec.createDiv({ text: t('base_layout') });
			lLbl.classList.add('bc-s-15');
			const layoutOptions: { value: BaseLayoutType; label: string; icon: string }[] = [
				{ value: 'cards', label: t('base_layout_cards'), icon: 'layout-grid' },
				{ value: 'table', label: t('base_layout_table'), icon: 'table' },
				...(!hideShelfLayout ? [{ value: 'shelf' as BaseLayoutType, label: t('base_layout_shelf'), icon: 'library' }] : []),
			];
			const effectiveLayout: BaseLayoutType = hideShelfLayout && v.layout === 'shelf' ? 'cards' : v.layout;
			createEditorialSegmented<BaseLayoutType>({
				parent: sec,
				fullWidth: true,
				value: effectiveLayout,
				options: layoutOptions,
				onChange: async (layout) => {
					v.layout = layout;
					await onSave(false);
					rerender();
					showConfigure(v);
				},
			});

			const curShelfMode: ShelfViewMode = v.shelfMode ?? space.coverStudio?.shelf?.mode ?? 'bookshelf';
			if (effectiveLayout === 'shelf') {
				const shLbl = sec.createDiv({ text: t('cs_shelf_heading') });
				shLbl.classList.add('bc-s-15');
				createEditorialSegmented<ShelfViewMode>({
					parent: sec,
					fullWidth: true,
					value: curShelfMode,
					options: [
						{ value: 'bookshelf', label: t('cs_shelf_bookshelf_short') },
						{ value: 'gameshelf_spine', label: t('cs_shelf_spine_short') },
						{ value: 'gameshelf_box', label: t('cs_shelf_box_short') },
					],
					onChange: async (mode) => {
						v.shelfMode = mode;
						await onSave(false);
						rerender();
						showConfigure(v);
					},
				});
			}

			// Show Cover Image & Card Size/Fit/Aspect controls ONLY when the active layout actually renders cover cards/boxes
			const supportsCoverDisplay = effectiveLayout === 'cards' || (effectiveLayout === 'shelf' && curShelfMode === 'gameshelf_box');
			if (supportsCoverDisplay) {
				const imgLbl = sec.createDiv({ text: t('base_image_prop') });
				imgLbl.classList.add('bc-s-15');
				const textProps = schema.filter(p => (p.kind === 'note' && p.type === 'text') || p.key === 'file.cover');
				createEditorialDropdown({
					parent: sec,
					fullWidth: true,
					mono: true,
					searchable: true,
					value: v.imageProperty,
					options: [
						{ value: '', label: t('none') },
						...textProps.map(p => ({ value: p.key, label: p.key, icon: getPropertyTypeIcon(p) })),
					],
					onChange: async (val) => { v.imageProperty = val; await onSave(false); rerender(); showConfigure(v); },
				});

				// Inline Display controls directly inside the single Configure View popover (no nested second popup!)
				const dispDivider = sec.createDiv('bc-pop-divider');
				dispDivider.classList.add('bc-s-223');

				createEditorialSlider({
					parent: dispDivider,
					label: t('base_card_size'),
					min: 130,
					max: 300,
					step: 5,
					value: v.cardSize,
					formatValue: (val) => `${val}px`,
					onInput: (val) => {
						v.cardSize = val;
						onLiveCardStyle?.(v.cardSize, v.aspectRatio, v.imageFit);
					},
					onChange: async (val) => {
						v.cardSize = val;
						onLiveCardStyle?.(v.cardSize, v.aspectRatio, v.imageFit);
						await onSave(false);
					},
				});

				const fitLbl = sec.createDiv({ text: t('base_image_fit') });
				fitLbl.classList.add('bc-s-224');
				createEditorialSegmented<'cover' | 'contain'>({
					parent: sec,
					fullWidth: true,
					value: v.imageFit ?? 'cover',
					options: [
						{ value: 'cover', label: t('base_fit_cover') },
						{ value: 'contain', label: t('base_fit_contain') },
					],
					onChange: async (fit) => {
						v.imageFit = fit;
						onLiveCardStyle?.(v.cardSize, v.aspectRatio, v.imageFit);
						await onSave(false);
					},
				});

				createEditorialSlider({
					parent: sec,
					label: t('base_aspect_ratio'),
					min: 0.55,
					max: 2.0,
					step: 0.05,
					value: v.aspectRatio,
					formatValue: (val) => val.toFixed(2),
					onInput: (val) => {
						v.aspectRatio = val;
						onLiveCardStyle?.(v.cardSize, v.aspectRatio, v.imageFit);
					},
					onChange: async (val) => {
						v.aspectRatio = val;
						onLiveCardStyle?.(v.cardSize, v.aspectRatio, v.imageFit);
						await onSave(false);
					},
				});
			}
		};

		showList();
	};
}
