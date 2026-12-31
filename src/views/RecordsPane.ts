import { Notice, type App } from 'obsidian';
import type { CurioSettings, DrilldownFilter, FilterGroup, FilterOperator, PropertyType, SavedBaseView, ShelfPropAnchor, ShelfPropConfig, SpaceConfig, TableSummaryType, VaultRecord } from '../types';
import type { SpaceIndex } from '../core/SpaceIndex';
import { QueryEngine, cloneFilterGroup, getRecordSearchHaystack } from '../core/QueryEngine';
import { uid } from '../core/utils';
import { createDefaultBaseView } from '../settings/SettingsRenderer';
import {
	createCompactUtilSearch,
	createIcon,
	hasOpenPopovers,
	renderPaginationBar,
	setButtonContent,
	setLucideIcon,
} from '../ui/primitives';
import { renderPageHeroBand } from '../ui/PageHeroBand';
import { openRandomPickerModal } from '../ui/RandomPickerModal';
import { formatLocaleNumber, t, type I18nKey } from '../i18n';
import {
	isWritableField,
	renderCardsGrid,
	type RecordsSelectionContext,
} from './records/RecordsRenderer';
import { BulkActionBar } from './records/BulkActionBar';
import { renderShelfView } from './records/ShelfRenderer';
import { renderShelfDecoratePanel, type ShelfDecorateContext } from './records/ShelfFigureRenderer';
import { renderVirtualRecordsView, type VirtualRecordsController } from './records/VirtualRecordsRenderer';
import { renderVirtualTableView, type VirtualTableController } from './records/VirtualTableRenderer';
import { applyRecordsCardVars, renderViewSwitcherButton } from './records/RecordsViewConfig';
import {
	buildGroupedRecords,
	makePrimaryGroupKey,
	makeSubGroupKey,
	paginateGroupedRecordsBuckets,
	type GroupedRecordsBucket,
} from './records/LibraryGrouping';
import {
	renderFilterPopoverButton,
	renderGroupPopoverButton,
	renderPropertiesPopoverButton,
	renderSortPopoverButton,
} from './records/RecordsToolbarPopovers';

export interface RecordsPaneCallbacks {
	app: App;
	studioRoot: HTMLElement;
	settings: CurioSettings;
	spaceIndex: SpaceIndex;
	onSave: (fullRefresh?: boolean) => Promise<void>;
	onOpenSettings: () => void;
	/** `opts.onPickAnother` lets the host forward Serendipity ("Pick another") to `SideInspector`. */
	onOpenInspector: (space: SpaceConfig, records: VaultRecord[], filePath: string, opts?: { onPickAnother?: () => void }) => void;
}

type DrilldownFilterWithGroups = DrilldownFilter & { groups?: FilterGroup[] };

function cloneDrilldownFilter(filter: DrilldownFilter | null): DrilldownFilterWithGroups | null {
	if (!filter) return null;
	const ext = filter as DrilldownFilterWithGroups;
	const hasRules = filter.rules.length > 0;
	const hasGroups = Boolean(ext.groups?.length);
	const hasFilePaths = Boolean(filter.filePaths?.length);
	const hasSorts = Boolean(filter.sorts?.length);
	if (!hasRules && !hasGroups && !hasFilePaths) return null;
	return {
		rules: filter.rules.map(r => ({ ...r })),
		...(hasGroups ? { groups: ext.groups!.map(g => cloneFilterGroup(g)) } : {}),
		...(hasFilePaths ? { filePaths: [...filter.filePaths!] } : {}),
		...(hasSorts ? { sorts: filter.sorts!.map(s => ({ ...s })) } : {}),
		label: filter.label,
	};
}

/**
 * Thin Obsidian Bases-Inspired Records Explorer Controller.
 * Delegates view config, popovers, and batched grid/table rendering to `src/views/records/*`.
 */
export class RecordsPane {
	private searchQuery = '';
	private transientFilter: DrilldownFilterWithGroups | null = null;
	private allowGroupDuringDrill = false;
	private allowSortDuringDrill = false;
	private allowFilterDuringDrill = false;
	private collapsedGroups = new Set<string>();
	private observers: { disconnect(): void }[] = [];
	private cancelSearch: (() => void) | null = null;
	private liveRelayoutRaf: number | null = null;
	private virtualController: VirtualRecordsController | null = null;
	private tableController: VirtualTableController | null = null;
	private bulkBar: BulkActionBar | null = null;
	private docKeydownCleanup: (() => void) | null = null;
	private rafWin: Window | null = null;
	private resultsHostEl: HTMLElement | null = null;
	private currentPage = 1;
	private lastSpaceId = '';
	private lastActiveViewId = '';
	private lastPageScopeKey = '';
	private pickPool: { space: SpaceConfig; items: VaultRecord[] } | null = null;
	private activeSelectionInfo: { spaceId: string; label: string; isFiltered: boolean } | null = null;
	private lastPickedPath: string | null = null;
	private selectedPaths = new Set<string>();
	private lastClickedPath: string | null = null;
	private currentVisibleItems: VaultRecord[] = [];
	private shelfDecorateMode = false;
	private selectedShelfPropId: string | null = null;
	private shelfPropRev = 0;

	constructor(private cb: RecordsPaneCallbacks) {}

	updateCallbacks(partial: Partial<RecordsPaneCallbacks>): void {
		Object.assign(this.cb, partial);
	}

	public destroy(): void {
		this.clearObservers();
		this.docKeydownCleanup?.();
		this.docKeydownCleanup = null;
		this.bulkBar?.destroy();
		this.bulkBar = null;
		this.cancelSearch?.();
		this.cancelSearch = null;
		if (this.liveRelayoutRaf !== null) {
			(this.rafWin ?? window).cancelAnimationFrame(this.liveRelayoutRaf);
			this.liveRelayoutRaf = null;
		}
		this.virtualController = null;
		this.tableController = null;
		this.selectedPaths.clear();
		this.lastClickedPath = null;
		this.currentVisibleItems = [];
		this.rafWin = null;
		this.resultsHostEl = null;
	}

	private clearObservers(): void {
		for (const obs of this.observers) obs.disconnect();
		this.observers = [];
		this.virtualController = null;
		this.tableController = null;
	}

	/** Serendipity: opens the Filtered Random Picker modal for the currently filtered/searched Library pool. */
	public pickRandomRecord(): void {
		const pool = this.pickPool;
		if (!pool || !pool.items.length) return;
		const { space, items } = pool;
		const activeView = space.baseViews.find(v => v.id === space.activeBaseViewId) ?? space.baseViews[0];
		const poolSubtitle = this.activeSelectionInfo?.spaceId === space.id
			? this.activeSelectionInfo.label
			: `${space.name}${activeView?.name ? ` · ${activeView.name}` : ''}`;

		openRandomPickerModal({
			app: this.cb.app,
			studioRoot: this.cb.studioRoot,
			space,
			spaceIndex: this.cb.spaceIndex,
			items,
			poolSubtitle,
			visibleProperties: activeView?.visibleProperties ?? [],
			initialExcludePath: this.lastPickedPath,
			onPicked: (filePath) => {
				this.lastPickedPath = filePath;
			},
			onInspect: (rec) => {
				this.cb.onOpenInspector(space, items, rec.filePath, { onPickAnother: () => this.pickRandomRecord() });
			},
			onOpenNote: (rec) => {
				void this.cb.app.workspace.openLinkText(rec.filePath, '', false);
			},
		});
	}

	getDrilldownFilter(): DrilldownFilter | null {
		return cloneDrilldownFilter(this.transientFilter);
	}

	restoreDrilldownFilter(filter: DrilldownFilter | null): void {
		this.allowGroupDuringDrill = false;
		this.allowSortDuringDrill = false;
		this.allowFilterDuringDrill = false;
		this.transientFilter = cloneDrilldownFilter(filter);
		this.currentPage = 1;
	}

	setDrilldownRules(filter: DrilldownFilter | null): void {
		this.allowGroupDuringDrill = false;
		this.allowSortDuringDrill = false;
		this.allowFilterDuringDrill = false;
		this.transientFilter = cloneDrilldownFilter(filter);
		this.currentPage = 1;
	}

	setDrilldownFilter(field: string, value: string | null, isEmptyCheck = false, operator: FilterOperator = 'is'): void {
		this.allowGroupDuringDrill = false;
		this.allowSortDuringDrill = false;
		this.allowFilterDuringDrill = false;
		this.currentPage = 1;
		if (!field) { this.transientFilter = null; return; }
		if (isEmptyCheck) {
			this.transientFilter = { rules: [{ id: 'drill-0', property: field, operator: 'empty', value: '' }] };
		} else if (operator === 'not_empty') {
			this.transientFilter = { rules: [{ id: 'drill-0', property: field, operator: 'not_empty', value: '' }] };
		} else if (value !== null) {
			this.transientFilter = { rules: [{ id: 'drill-0', property: field, operator, value }] };
		} else {
			this.transientFilter = null;
		}
	}

	getActiveSelection(space: SpaceConfig): { records: VaultRecord[]; label: string } | null {
		if (!this.pickPool || this.pickPool.space.id !== space.id) return null;
		const info = this.activeSelectionInfo?.spaceId === space.id ? this.activeSelectionInfo : null;
		return {
			records: this.pickPool.items,
			label: info?.label ?? `${space.name} · ${t('nav_records')}`,
		};
	}

	render(container: HTMLElement): void {
		const { settings, spaceIndex } = this.cb;
		const space = settings.spaces.find(s => s.id === settings.activeSpaceId) ?? settings.spaces[0];

		if (!space) {
			const empty = container.createDiv('bc-empty-state');
			empty.createDiv({ text: t('empty_spaces_title'), cls: 'bc-empty-title' });
			empty.createDiv({ text: t('empty_spaces_desc'), cls: 'bc-empty-desc' });
			const cta = empty.createEl('button', { type: 'button', text: t('empty_spaces_cta'), cls: 'bc-btn bc-btn-accent' });
			cta.onclick = () => this.cb.onOpenSettings();
			return;
		}
		if (this.lastSpaceId !== space.id) {
			this.lastSpaceId = space.id;
			this.searchQuery = '';
			this.currentPage = 1;
			this.selectedPaths.clear();
			this.lastClickedPath = null;
			this.shelfDecorateMode = false;
			this.selectedShelfPropId = null;
		}

		if (!space.baseViews.length) {
			space.baseViews.push(createDefaultBaseView(t('rec_view_all'), space.roles.coverImage ?? ''));
		}
		const activeView = space.baseViews.find(v => v.id === space.activeBaseViewId) ?? space.baseViews[0];
		space.activeBaseViewId = activeView.id;
		if (this.lastActiveViewId !== activeView.id) {
			this.lastActiveViewId = activeView.id;
			this.selectedPaths.clear();
			this.lastClickedPath = null;
		}

		const schema = spaceIndex.getSchema(space);
		const schemaTypes = new Map<string, PropertyType>(schema.map(p => [p.key, p.type]));
		const allRecords = spaceIndex.getBaseRecords(space);

		if (!activeView.propertiesInitialized && !activeView.visibleProperties.length) {
			activeView.visibleProperties = schema
				.filter(p => p.kind === 'note' && p.key !== activeView.imageProperty)
				.slice(0, 4)
				.map(p => p.key);
			activeView.propertiesInitialized = true;
		}

		const hasTransientFilter = Boolean(
			this.transientFilter &&
			(
				this.transientFilter.rules.length > 0
				|| (this.transientFilter.groups?.length ?? 0) > 0
				|| (this.transientFilter.filePaths?.length ?? 0) > 0
			),
		);
		const hasActiveViewFilters =
			activeView.filters.rules.length > 0 || (activeView.filters.groups?.length ?? 0) > 0;
		const effectiveViewFilters: FilterGroup = hasTransientFilter && this.transientFilter
			? {
				logic: 'and',
				rules: [...this.transientFilter.rules],
				...(this.transientFilter.groups?.length ? { groups: [...this.transientFilter.groups] } : {}),
			}
			: activeView.filters;

		// Isolate initial drilldowns from pre-existing Saved View / Space filters so drilled counts match Stats/Audit 1:1,
		// while allowing the user to actively narrow drilled results via the Filter popover (AND-stacked on top of the drilldown).
		const transientPathSet = hasTransientFilter && this.transientFilter?.filePaths?.length
			? new Set(this.transientFilter.filePaths)
			: null;
		const scopedRecords = transientPathSet
			? allRecords.filter(r => transientPathSet.has(r.filePath))
			: allRecords;
		let baseFiltered = QueryEngine.filterRecords(scopedRecords, {
			globalFilters: hasTransientFilter ? undefined : space.globalFilters,
			viewFilters: effectiveViewFilters,
			formulas: space.formulas,
		});
		if (hasTransientFilter && this.allowFilterDuringDrill) {
			baseFiltered = QueryEngine.filterRecords(baseFiltered, {
				globalFilters: space.globalFilters,
				viewFilters: activeView.filters,
				formulas: space.formulas,
			});
		}
		const isSortOverridden = Boolean(
			hasTransientFilter && this.transientFilter?.sorts?.length && !this.allowSortDuringDrill,
		);
		const effectiveSorts = isSortOverridden && this.transientFilter?.sorts
			? this.transientFilter.sorts
			: activeView.sorts;
		const baseSorted = QueryEngine.sortRecords(baseFiltered, effectiveSorts, space.formulas);

		const applySearch = (qRaw: string): VaultRecord[] => {
			const q = qRaw.trim().toLowerCase();
			if (!q) return baseSorted;
			return baseSorted.filter(r => getRecordSearchHaystack(r).includes(q));
		};

		// Temporarily flatten Records during widget/calendar drilldown (without touching saved view.groupBy!)
		const isDrillActive = hasTransientFilter;
		const effectiveGroupBy = isDrillActive && !this.allowGroupDuringDrill ? undefined : activeView.groupBy;

		const pageScopeKey = [
			space.id,
			activeView.id,
			activeView.layout,
			effectiveGroupBy?.property ?? '',
			effectiveGroupBy?.direction ?? '',
			String(Boolean(effectiveGroupBy?.splitList)),
			effectiveGroupBy?.subProperty ?? '',
			effectiveGroupBy?.subDirection ?? '',
			JSON.stringify(space.globalFilters),
			JSON.stringify(activeView.filters),
			JSON.stringify(activeView.sorts),
			JSON.stringify(this.transientFilter),
			String(this.allowFilterDuringDrill),
			settings.listNavigationMode ?? 'scroll',
			settings.listPageSize ?? 48,
		].join('|');
		if (this.lastPageScopeKey !== pageScopeKey) {
			this.lastPageScopeKey = pageScopeKey;
			this.currentPage = 1;
		}

		const sorted = applySearch(this.searchQuery);
		const groups = buildGroupedRecords(sorted, effectiveGroupBy, space, t('base_empty_group'));
		const updateActiveSelectionInfo = (items: VaultRecord[]) => {
			const parts: string[] = [];
			if (hasTransientFilter && this.transientFilter) {
				const tfLabel = this.transientFilter.label
					|| this.transientFilter.rules
						.map(r => `${r.property} ${t(`op_${r.operator}` as I18nKey)}${r.value ? ` ${r.value}` : ''}`)
						.join(' & ');
				if (tfLabel) parts.push(tfLabel);
			} else if (activeView.name && (items.length < allRecords.length || activeView.name.toLowerCase() !== 'all')) {
				parts.push(activeView.name);
			}
			const sq = this.searchQuery.trim();
			if (sq) parts.push(`"${sq}"`);
			const isFiltered = items.length < allRecords.length || parts.length > 0;
			const suffix = parts.length > 0 ? ` (${parts.join(' · ')})` : '';
			this.activeSelectionInfo = {
				spaceId: space.id,
				label: `${space.name} · ${t('nav_records')}${suffix}`,
				isFiltered,
			};
		};
		this.pickPool = { space, items: sorted };
		updateActiveSelectionInfo(sorted);

		this.clearObservers();
		this.docKeydownCleanup?.();
		this.docKeydownCleanup = null;
		this.bulkBar?.destroy();
		this.bulkBar = null;
		this.cancelSearch?.();
		this.cancelSearch = null;
		this.rafWin = container.ownerDocument.defaultView ?? window;

		// ── Unified Editorial Hero Band: Compact Metrics + Live Inline Search (Option B) ──
		container.addClass('bc-records-slot');
		const isMobileLayout = container.closest<HTMLElement>('.curio-studio')?.dataset.uiMode === 'mobile'
			|| Boolean(container.closest('.bc-mobile-mode'));
		let filteredMetricCell: HTMLElement | null = null;
		let filteredMetricValEl: HTMLElement | null = null;
		let runSearchHandler: (() => void) | null = null;
		let mobHeroRow: HTMLElement | null = null;
		renderPageHeroBand({
			parent: container,
			title: t('nav_records'),
			subtitle: activeView.name,
			renderRight: (r) => {
				if (!isMobileLayout) {
					const mRow = r.createDiv('bc-page-band-metrics is-compact');
					const totCell = mRow.createDiv('bc-page-band-metric');
					totCell.createDiv({ text: formatLocaleNumber(allRecords.length), cls: 'bc-page-band-mval' });
					totCell.createDiv({ text: t('home_total_records'), cls: 'bc-page-band-mlbl bc-mono' });

					filteredMetricCell = mRow.createDiv('bc-page-band-metric');
					filteredMetricValEl = filteredMetricCell.createDiv({ text: formatLocaleNumber(sorted.length), cls: 'bc-page-band-mval is-accent' });
					filteredMetricCell.createDiv({ text: t('base_filtered_lbl'), cls: 'bc-page-band-mlbl bc-mono' });
					filteredMetricCell.classList.toggle('bc-hidden', sorted.length === allRecords.length);

					createCompactUtilSearch({
						parent: r,
						cls: 'bc-mobile-search-slot',
						placeholder: t('base_search'),
						value: this.searchQuery,
						debounceMs: 0,
						onInput: (val) => {
							this.searchQuery = val;
							this.currentPage = 1;
							runSearchHandler?.();
						},
						registerCleanup: (fn) => {
							this.cancelSearch = fn;
						},
					});
				} else {
					// Collection-parity Mobile Hero Row: Search + Sort/Group/Filter/Properties side-by-side!
					mobHeroRow = r.createDiv('bc-mob-lib-row');
					createCompactUtilSearch({
						parent: mobHeroRow,
						cls: 'bc-mob-lib-search',
						placeholder: t('base_search'),
						value: this.searchQuery,
						debounceMs: 0,
						onInput: (val) => {
							this.searchQuery = val;
							this.currentPage = 1;
							runSearchHandler?.();
						},
						registerCleanup: (fn) => {
							this.cancelSearch = fn;
						},
					});
				}
			},
		});

		// ── Unified Layer 4 Full-Bleed Bases Toolbar Band ──────────────────
		const toolbar = container.createDiv('bc-bases-toolbar bc-action-band bc-fullbleed-band');
		const left = toolbar.createDiv('bc-bases-left');
		const right = toolbar.createDiv('bc-bases-right');

		const rerender = () => { container.empty(); this.render(container); };
		const saveAndRerender = async () => { await this.cb.onSave(false); rerender(); };

		const applyLiveCardVars = (cardSize: number, aspectRatio: number, imageFit?: 'cover' | 'contain') => {
			applyRecordsCardVars(this.resultsHostEl, activeView, cardSize, aspectRatio, imageFit);
			if (this.virtualController) {
				const win = this.rafWin ?? window;
				if (this.liveRelayoutRaf !== null) win.cancelAnimationFrame(this.liveRelayoutRaf);
				this.liveRelayoutRaf = win.requestAnimationFrame(() => {
					this.liveRelayoutRaf = null;
					this.virtualController?.relayout();
				});
			}
		};

		renderViewSwitcherButton({
			parent: left,
			space,
			activeView,
			schema,
			onSave: this.cb.onSave,
			onLiveCardStyle: applyLiveCardVars,
			rerender,
		});

		const countEl = left.createSpan({ text: t('results_count', { count: sorted.length }), cls: 'bc-mono bc-bases-count-lbl' });
		countEl.classList.add('bc-s-225');

		if (hasTransientFilter && this.transientFilter) {
			const pill = left.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-ghost bc-mono' });
			pill.dataset.signal = 'true';
			const text = this.transientFilter.label
				|| this.transientFilter.rules
					.map(r => `${r.property} ${t(`op_${r.operator}` as I18nKey)}${r.value ? ` ${r.value}` : ''}`)
					.join(' & ');
			pill.createSpan({ text });
			createIcon(pill, 'x', 12);
			pill.onclick = () => {
				this.transientFilter = null;
				this.allowGroupDuringDrill = false;
				this.allowSortDuringDrill = false;
				this.allowFilterDuringDrill = false;
				this.currentPage = 1;
				rerender();
			};

			if (!this.transientFilter.filePaths?.length) {
				const saveDrillBtn = left.createEl('button', { type: 'button', cls: 'bc-btn bc-mono' });
				setButtonContent(saveDrillBtn, 'bookmark-plus', t('rec_save_drill_view'), 13);
				saveDrillBtn.classList.add('bc-s-210');
				saveDrillBtn.onclick = async () => {
					const drill = this.transientFilter;
					if (!drill) return;
					const clonedRules = drill.rules.map(r => ({ ...r, id: uid('f') }));
					const mergedGroups: FilterGroup[] = [
						...(drill.groups?.map(g => cloneFilterGroup(g, true)) ?? []),
					];
					if (this.allowFilterDuringDrill && hasActiveViewFilters) {
						mergedGroups.push(cloneFilterGroup(activeView.filters, true));
					}
					const newView: SavedBaseView = {
						...activeView,
						id: uid('view'),
						name: (drill.label || text || `${t('rec_view_default')} ${space.baseViews.length + 1}`).slice(0, 48),
						sorts: activeView.sorts.map(s => ({ ...s, id: uid('s') })),
						groupBy: activeView.groupBy ? { ...activeView.groupBy } : undefined,
						filters: {
							logic: 'and',
							rules: clonedRules,
							...(mergedGroups.length ? { groups: mergedGroups } : {}),
						},
						visibleProperties: [...activeView.visibleProperties],
						propertiesInitialized: activeView.propertiesInitialized ?? true,
						summaries: activeView.summaries ? { ...activeView.summaries } : {},
					};
					space.baseViews.push(newView);
					space.activeBaseViewId = newView.id;
					this.transientFilter = null;
					this.allowGroupDuringDrill = false;
					this.allowSortDuringDrill = false;
					this.allowFilterDuringDrill = false;
					this.currentPage = 1;
					await saveAndRerender();
				};
			}
		}

		if (activeView.layout !== 'shelf' && this.shelfDecorateMode) {
			this.shelfDecorateMode = false;
			this.selectedShelfPropId = null;
		}

		const isShelfLayout = activeView.layout === 'shelf';
		const ensureShelfPropsArray = (): ShelfPropConfig[] => {
			if (!space.coverStudio) space.coverStudio = {};
			if (!space.coverStudio.shelf) space.coverStudio.shelf = { mode: 'bookshelf' };
			if (!Array.isArray(space.coverStudio.shelf.props)) space.coverStudio.shelf.props = [];
			return space.coverStudio.shelf.props;
		};

		if (isShelfLayout) {
			const decorBtn = right.createEl('button', {
				type: 'button',
				cls: 'bc-rec-icon-btn bc-tb-signal-btn',
				attr: { 'aria-label': t('shelf_decor_btn'), 'aria-pressed': String(this.shelfDecorateMode) },
			});
			decorBtn.dataset.signal = String(this.shelfDecorateMode);
			createIcon(decorBtn, 'sparkles', 14);
			decorBtn.onclick = () => {
				this.shelfDecorateMode = !this.shelfDecorateMode;
				if (!this.shelfDecorateMode) this.selectedShelfPropId = null;
				rerender();
			};
		}

		const randomBtn = right.createEl('button', {
			type: 'button',
			cls: 'bc-rec-icon-btn',
			attr: { 'aria-label': t('rec_pick_random') },
		});
		createIcon(randomBtn, 'dices', 14);
		randomBtn.onclick = () => this.pickRandomRecord();

		let currentGroups: GroupedRecordsBucket[] = groups;
		let renderResultsRef: ((items: VaultRecord[], grouped: GroupedRecordsBucket[]) => void) | null = null;

		const collapseAllGroups = () => {
			if (!effectiveGroupBy?.property) return;
			if (this.virtualController) {
				this.virtualController.collapseAll();
				return;
			}
			if (this.tableController) {
				this.tableController.collapseAll();
				return;
			}
			const prop = effectiveGroupBy.property;
			for (const g of currentGroups) {
				this.collapsedGroups.add(makePrimaryGroupKey(activeView.id, prop, g.key));
			}
			renderResultsRef?.(this.currentVisibleItems, currentGroups);
		};

		const expandAllGroups = () => {
			if (!effectiveGroupBy?.property) return;
			if (this.virtualController) {
				this.virtualController.expandAll();
				return;
			}
			if (this.tableController) {
				this.tableController.expandAll();
				return;
			}
			const prop = effectiveGroupBy.property;
			const subProp = effectiveGroupBy.subProperty?.trim();
			for (const g of currentGroups) {
				this.collapsedGroups.delete(makePrimaryGroupKey(activeView.id, prop, g.key));
				if (subProp && g.subGroups?.length) {
					for (const sub of g.subGroups) {
						this.collapsedGroups.delete(makeSubGroupKey(activeView.id, prop, g.key, subProp, sub.subKey));
					}
				}
			}
			renderResultsRef?.(this.currentVisibleItems, currentGroups);
		};

		if (effectiveGroupBy?.property) {
			const groupKeyOf = (key: string) => makePrimaryGroupKey(activeView.id, effectiveGroupBy.property, key);
			const allCollapsed = groups.length > 0 && groups.every(g => this.collapsedGroups.has(groupKeyOf(g.key)));
			const collapseLabel = allCollapsed ? t('rec_expand_all') : t('rec_collapse_all');
			const collapseBtn = right.createEl('button', {
				type: 'button',
				cls: 'bc-rec-icon-btn',
				attr: { 'aria-label': collapseLabel },
			});
			createIcon(collapseBtn, allCollapsed ? 'chevrons-up-down' : 'chevrons-down-up', 14);
			collapseBtn.onclick = () => {
				const subProp = effectiveGroupBy.subProperty?.trim();
				for (const g of currentGroups) {
					if (allCollapsed) {
						this.collapsedGroups.delete(groupKeyOf(g.key));
						if (subProp && g.subGroups?.length) {
							for (const sub of g.subGroups) {
								this.collapsedGroups.delete(makeSubGroupKey(activeView.id, effectiveGroupBy.property, g.key, subProp, sub.subKey));
							}
						}
					} else {
						this.collapsedGroups.add(groupKeyOf(g.key));
					}
				}
				rerender();
			};
		}

		const primaryControlsHost = mobHeroRow ?? right;
		renderSortPopoverButton(primaryControlsHost, activeView, schema, async () => {
			this.allowSortDuringDrill = true;
			await saveAndRerender();
		}, isSortOverridden);
		renderGroupPopoverButton(primaryControlsHost, activeView, schema, async () => {
			this.allowGroupDuringDrill = true;
			await saveAndRerender();
		}, isDrillActive && !this.allowGroupDuringDrill, {
			onCollapseAll: collapseAllGroups,
			onExpandAll: expandAllGroups,
		});
		renderFilterPopoverButton(primaryControlsHost, space, activeView, schema, allRecords, async () => {
			this.allowFilterDuringDrill = true;
			await saveAndRerender();
		}, { isPausedDuringDrill: isDrillActive && !this.allowFilterDuringDrill });
		renderPropertiesPopoverButton({
			parent: primaryControlsHost,
			studioRoot: this.cb.studioRoot,
			space,
			view: activeView,
			schema,
			sampleRecord: sorted[0],
			onChanged: saveAndRerender,
		});

		const decorPanelHost = isShelfLayout && this.shelfDecorateMode
			? container.createDiv('bc-shelf-decor-host')
			: null;

		const resultsHost = container.createDiv('bc-records-results');
		this.resultsHostEl = resultsHost;
		applyLiveCardVars(activeView.cardSize, activeView.aspectRatio, activeView.imageFit || 'cover');

		const shelfDecorateCtx: ShelfDecorateContext | undefined = isShelfLayout
			? {
				decorateMode: this.shelfDecorateMode,
				selectedPropId: this.selectedShelfPropId,
				rev: this.shelfPropRev,
				onSelectProp: (propId) => {
					this.selectedShelfPropId = propId;
					refreshDecorateInPlace(false);
				},
				onMoveProp: (propId, anchor: ShelfPropAnchor) => {
					const list = ensureShelfPropsArray();
					const target = list.find(p => p.id === propId);
					if (!target) return;
					target.anchor = { ...anchor };
					if (anchor.kind === 'on_stack' && (target.height ?? 148) > 138) {
						target.height = 128;
					}
					this.selectedShelfPropId = target.id;
					refreshDecorateInPlace(true);
				},
			}
			: undefined;

		const mountDecorPanel = () => {
			if (!decorPanelHost || !isShelfLayout || !this.shelfDecorateMode) return;
			decorPanelHost.empty();
			renderShelfDecoratePanel({
				parent: decorPanelHost,
				app: this.cb.app,
				settings,
				space,
				spaceIndex,
				selectedPropId: this.selectedShelfPropId,
				onAddFigure: (imagePath, label) => {
					const list = ensureShelfPropsArray();
					const firstRec = sorted[0];
					const anchor: ShelfPropAnchor = firstRec
						? { kind: 'after_record', recordPath: firstRec.filePath }
						: { kind: 'shelf_end', rowIndex: 0 };
					const newProp: ShelfPropConfig = {
						id: uid('sprop'),
						label,
						imagePath,
						height: 152,
						stand: 'acrylic',
						brightness: 94,
						anchor,
					};
					list.push(newProp);
					this.selectedShelfPropId = newProp.id;
					refreshDecorateInPlace(true);
				},
				onUpdateProp: (propId, mutator, shouldRelayout) => {
					const list = ensureShelfPropsArray();
					const target = list.find(p => p.id === propId);
					if (!target) return;
					mutator(target);
					if (shouldRelayout) {
						refreshDecorateInPlace(true);
					} else {
						const figEls = resultsHost.querySelectorAll<HTMLElement>('.bc-shelf-fig.is-selected');
						for (let i = 0; i < figEls.length; i++) {
							figEls[i].setCssProps({
								'--bc-fig-h': `${target.height ?? 148}px`,
								'--bc-fig-bright': String((target.brightness ?? 94) / 100),
							});
						}
					}
				},
				onRemoveProp: (propId) => {
					if (!space.coverStudio?.shelf?.props) return;
					space.coverStudio.shelf.props = space.coverStudio.shelf.props.filter(p => p.id !== propId);
					if (space.coverStudio.shelf.props.length === 0) {
						space.coverStudio.shelf.props = undefined;
					}
					if (this.selectedShelfPropId === propId) this.selectedShelfPropId = null;
					refreshDecorateInPlace(true);
				},
				onExitDecorate: () => {
					this.shelfDecorateMode = false;
					this.selectedShelfPropId = null;
					rerender();
				},
			});
		};

		const refreshDecorateInPlace = (persist: boolean) => {
			this.shelfPropRev++;
			if (shelfDecorateCtx) {
				shelfDecorateCtx.selectedPropId = this.selectedShelfPropId;
				shelfDecorateCtx.rev = this.shelfPropRev;
			}
			mountDecorPanel();
			if (this.virtualController) {
				this.virtualController.relayout();
			} else {
				rerender();
			}
			if (persist) {
				void this.cb.onSave(false);
			}
		};

		mountDecorPanel();

		const syncSelectionDom = () => {
			resultsHost.dataset.selecting = String(this.selectedPaths.size > 0);
			if (this.tableController) {
				this.tableController.syncSelection();
			} else {
				const cards = resultsHost.querySelectorAll<HTMLElement>('.bc-card[data-file-path]');
				for (let i = 0; i < cards.length; i++) {
					const card = cards[i];
					const isSel = this.selectedPaths.has(card.dataset.filePath ?? '');
					card.dataset.selected = String(isSel);
					const dot = card.querySelector<HTMLButtonElement>('.bc-card-sel-dot');
					if (dot) {
						dot.dataset.selected = String(isSel);
						dot.setAttribute('aria-pressed', String(isSel));
					}
				}
			}
			this.bulkBar?.sync();
		};

		const clearSelection = () => {
			if (this.selectedPaths.size === 0) return;
			this.selectedPaths.clear();
			this.lastClickedPath = null;
			syncSelectionDom();
		};

		const selectionCtx: RecordsSelectionContext = {
			selectedPaths: this.selectedPaths,
			onTogglePath: (filePath, opts) => {
				if (opts.shiftKey && this.lastClickedPath) {
					const itemsRef = this.currentVisibleItems;
					let a = -1;
					let b = -1;
					for (let i = 0; i < itemsRef.length; i++) {
						if (itemsRef[i].filePath === this.lastClickedPath) a = i;
						if (itemsRef[i].filePath === filePath) b = i;
						if (a !== -1 && b !== -1) break;
					}
					if (a !== -1 && b !== -1) {
						const lo = Math.min(a, b);
						const hi = Math.max(a, b);
						for (let i = lo; i <= hi; i++) {
							this.selectedPaths.add(itemsRef[i].filePath);
						}
						this.lastClickedPath = filePath;
						syncSelectionDom();
						return;
					}
				}
				if (this.selectedPaths.has(filePath)) {
					this.selectedPaths.delete(filePath);
				} else {
					this.selectedPaths.add(filePath);
				}
				this.lastClickedPath = filePath;
				if (this.selectedPaths.size === 0) this.lastClickedPath = null;
				syncSelectionDom();
			},
			onToggleMany: (filePaths, select) => {
				for (let i = 0; i < filePaths.length; i++) {
					if (select) this.selectedPaths.add(filePaths[i]);
					else this.selectedPaths.delete(filePaths[i]);
				}
				if (this.selectedPaths.size === 0) this.lastClickedPath = null;
				syncSelectionDom();
			},
		};

		this.bulkBar = new BulkActionBar({
			parent: container,
			space,
			spaceIndex,
			getItems: () => this.currentVisibleItems,
			getAllRecords: () => allRecords,
			selectedPaths: this.selectedPaths,
			onSelectAll: () => {
				for (let i = 0; i < this.currentVisibleItems.length; i++) {
					this.selectedPaths.add(this.currentVisibleItems[i].filePath);
				}
				syncSelectionDom();
			},
			onClearSelection: clearSelection,
			onSave: this.cb.onSave,
			onAfterBatchApplied: rerender,
		});

		const ownerDoc = container.ownerDocument;
		const onKeydown = (e: KeyboardEvent) => {
			if (e.key !== 'Escape' || this.selectedPaths.size === 0) return;
			if (!container.isConnected || container.offsetParent === null) return;
			if (hasOpenPopovers(this.cb.studioRoot)) return;
			const target = e.target as HTMLElement | null;
			if (target && (target.matches('input, textarea, select') || target.isContentEditable)) return;
			e.preventDefault();
			e.stopPropagation();
			clearSelection();
		};
		ownerDoc.addEventListener('keydown', onKeydown);
		this.docKeydownCleanup = () => ownerDoc.removeEventListener('keydown', onKeydown);

		const handleInlineEdit = async (item: VaultRecord, field: string, nextValue: unknown): Promise<void> => {
			if (!isWritableField(field)) return;
			const key = field.trim();
			const ok = await spaceIndex.updateNoteProperty(item.filePath, key, nextValue, { quiet: true });
			if (!ok) return;
			const shouldDelete =
				nextValue === undefined
				|| nextValue === null
				|| nextValue === ''
				|| (Array.isArray(nextValue) && nextValue.length === 0);
			if (shouldDelete) delete item.fields[key];
			else item.fields[key] = Array.isArray(nextValue) ? [...(nextValue as unknown[])] : nextValue;
			new Notice(t('inspector_saved'), 1200);
		};

		const renderResults = (items: VaultRecord[], grouped: GroupedRecordsBucket[]) => {
			this.clearObservers();
			resultsHost.empty();
			this.currentVisibleItems = items;
			currentGroups = grouped;
			if (this.selectedPaths.size > 0) {
				const visibleSet = new Set<string>();
				for (let i = 0; i < items.length; i++) visibleSet.add(items[i].filePath);
				for (const fp of Array.from(this.selectedPaths)) {
					if (!visibleSet.has(fp)) this.selectedPaths.delete(fp);
				}
				if (this.lastClickedPath && !visibleSet.has(this.lastClickedPath)) {
					this.lastClickedPath = null;
				}
			}
			resultsHost.dataset.selecting = String(this.selectedPaths.size > 0);
			countEl.setText(t('results_count', { count: items.length }));
			if (filteredMetricCell && filteredMetricValEl) {
				const showFiltered = items.length !== allRecords.length;
				filteredMetricCell.classList.toggle('bc-hidden', !showFiltered);
				if (showFiltered) filteredMetricValEl.setText(formatLocaleNumber(items.length));
			}

			if (!items.length) {
				this.bulkBar?.sync();
				const emptyBox = resultsHost.createDiv('bc-empty-state');
				emptyBox.createDiv({ text: t('empty_records'), cls: 'bc-empty-desc' });
				const hasSearch = this.searchQuery.trim().length > 0;
				if (hasSearch || hasTransientFilter || hasActiveViewFilters) {
					const clrBtn = emptyBox.createEl('button', {
						type: 'button',
						cls: 'bc-btn bc-btn-accent',
					});
					setButtonContent(clrBtn, 'rotate-ccw', t('rec_clear_filters'), 13);
					clrBtn.onclick = async () => {
						this.searchQuery = '';
						this.transientFilter = null;
						this.allowGroupDuringDrill = false;
						this.allowSortDuringDrill = false;
						this.allowFilterDuringDrill = false;
						this.currentPage = 1;
						let filtersChanged = false;
						if (activeView.filters.rules.length > 0 || (activeView.filters.groups?.length ?? 0) > 0) {
							activeView.filters.rules = [];
							activeView.filters.groups = undefined;
							filtersChanged = true;
						}
						if (filtersChanged) {
							await saveAndRerender();
						} else {
							rerender();
						}
					};
				}
				return;
			}

			const isGrouped = Boolean(effectiveGroupBy?.property);
			const isPaginated = settings.listNavigationMode === 'pagination';
			const pageSize = Math.max(1, Math.floor(settings.listPageSize ?? 48));

			let displayGroups: GroupedRecordsBucket[] = grouped;
			let paginationTotalItems = items.length;
			if (isPaginated) {
				if (isGrouped) {
					const paged = paginateGroupedRecordsBuckets(grouped, this.currentPage, pageSize);
					this.currentPage = paged.clampedPage;
					displayGroups = paged.groups;
					paginationTotalItems = paged.totalItems;
				} else {
					const totalPages = Math.max(1, Math.ceil(items.length / pageSize));
					this.currentPage = Math.max(1, Math.min(this.currentPage, totalPages));
					const startIdx = (this.currentPage - 1) * pageSize;
					displayGroups = [{ key: '', records: items.slice(startIdx, startIdx + pageSize) }];
				}
			}

			const registerObserver = (obs: { disconnect(): void }) => this.observers.push(obs);

			// Unified Bases-Style Virtual Table View (flat, grouped, and paginated — single sticky header & aligned grid!)
			if (activeView.layout === 'table') {
				this.tableController = renderVirtualTableView({
					parent: resultsHost,
					space,
					view: activeView,
					items,
					groups: displayGroups,
					effectiveGroupBy,
					collapsedGroups: this.collapsedGroups,
					schema,
					schemaTypes,
					baseRecords: allRecords,
					onOpenInspector: this.cb.onOpenInspector,
					registerObserver,
					onInlineEdit: handleInlineEdit,
					selection: selectionCtx,
					onUpdateSummary: (prop: string, type: TableSummaryType | 'none') => {
						if (!activeView.summaries) activeView.summaries = {};
						activeView.summaries[prop] = type;
						void saveAndRerender();
					},
					onToggleColumnSort: (prop: string) => {
						const primary = activeView.sorts[0];
						if (primary && primary.property === prop) {
							if (primary.direction === 'asc') {
								primary.direction = 'desc';
							} else {
								activeView.sorts.shift();
							}
						} else {
							activeView.sorts = [{ id: uid('s'), property: prop, direction: 'asc' }];
						}
						this.currentPage = 1;
						void saveAndRerender();
					},
					onResizeColumn: () => {
						void this.cb.onSave(false);
					},
				});
				if (isPaginated) {
					renderPaginationBar({
						parent: resultsHost,
						currentPage: this.currentPage,
						totalItems: paginationTotalItems,
						pageSize,
						onPageChange: (nextPage) => {
							this.currentPage = nextPage;
							renderResults(items, grouped);
							const scroller = resultsHost.closest('.bc-workspace');
							if (scroller) scroller.scrollTop = 0;
						},
					});
				}
				this.bulkBar?.sync();
				return;
			}

			// Windowed Virtual Scroll for Cards & Physical Shelf in Scroll mode (flat & grouped!)
			if (!isPaginated && (activeView.layout === 'cards' || activeView.layout === 'shelf')) {
				const isFilteredPool = this.searchQuery.trim().length > 0 || hasTransientFilter || hasActiveViewFilters;
				this.virtualController = renderVirtualRecordsView({
					parent: resultsHost,
					space,
					view: activeView,
					items,
					groups: displayGroups,
					effectiveGroupBy,
					collapsedGroups: this.collapsedGroups,
					spaceIndex,
					onOpenInspector: this.cb.onOpenInspector,
					registerObserver,
					selection: activeView.layout === 'cards' ? selectionCtx : undefined,
					isFiltered: isFilteredPool,
					shelfDecorate: shelfDecorateCtx,
				});
				this.bulkBar?.sync();
				return;
			}

			const listWrap = resultsHost.createDiv(isGrouped ? 'bc-group-list' : '');
			const subPropName = effectiveGroupBy?.subProperty?.trim();
			const isFilteredPool = this.searchQuery.trim().length > 0 || hasTransientFilter || hasActiveViewFilters;

			const renderItemsBox = (target: HTMLElement, recs: VaultRecord[], shelfGroupKey = '') => {
				target.empty();
				if (activeView.layout === 'shelf') {
					renderShelfView({
						parent: target,
						space,
						view: activeView,
						items: recs,
						allSorted: items,
						spaceIndex,
						onOpenInspector: this.cb.onOpenInspector,
						registerObserver,
						groupKey: shelfGroupKey,
						isFiltered: isFilteredPool,
						decorate: shelfDecorateCtx,
					});
				} else {
					renderCardsGrid({
						parent: target,
						space,
						view: activeView,
						items: recs,
						allSorted: items,
						spaceIndex,
						onOpenInspector: this.cb.onOpenInspector,
						registerObserver,
						selection: selectionCtx,
					});
				}
			};

			const mountGroupSection = (grp: GroupedRecordsBucket) => {
				const sec = listWrap.createDiv('bc-group-section');
				const groupKey = makePrimaryGroupKey(activeView.id, effectiveGroupBy?.property ?? '', grp.key);
				const ghSlot = isGrouped ? sec.createDiv('bc-group-hdr-slot') : null;
				// Attach bodyHost to live DOM BEFORE rendering so ShelfRenderer measures true container width
				const bodyHost = sec.createDiv('bc-group-body');

				const renderGroupBody = () => {
					bodyHost.empty();
					if (isGrouped && effectiveGroupBy?.property && subPropName && grp.subGroups?.length) {
						const subList = bodyHost.createDiv('bc-subgroup-list');
						for (const sub of grp.subGroups) {
							const subSec = subList.createDiv('bc-subgroup-section');
							const subKey = makeSubGroupKey(activeView.id, effectiveGroupBy.property, grp.key, subPropName, sub.subKey);
							const isSubCollapsed = this.collapsedGroups.has(subKey);
							const sh = subSec.createEl('button', { type: 'button', cls: 'bc-subgroup-hdr' });
							sh.dataset.collapsed = String(isSubCollapsed);
							const stw = sh.createDiv('bc-subgroup-title-wrap');
							const sChev = createIcon(stw, isSubCollapsed ? 'chevron-right' : 'chevron-down', 13, 'bc-subgroup-chev');
							stw.createSpan({ text: subPropName, cls: 'bc-mono bc-subgroup-prop' });
							stw.createSpan({ text: sub.subKey, cls: 'bc-subgroup-val' });
							const subCnt = sub.totalInSubGroup && sub.totalInSubGroup > sub.records.length
								? `${sub.records.length} / ${sub.totalInSubGroup}`
								: String(sub.records.length);
							sh.createSpan({ text: subCnt, cls: 'bc-mono bc-subgroup-cnt' });
							const subBody = subSec.createDiv('bc-subgroup-body');
							let subRendered = false;
							if (!isSubCollapsed) {
								renderItemsBox(subBody, sub.records);
								subRendered = true;
							} else {
								subBody.classList.add('bc-hidden');
							}
							sh.onclick = () => {
								const nextCol = !this.collapsedGroups.has(subKey);
								if (nextCol) {
									this.collapsedGroups.add(subKey);
									subBody.classList.add('bc-hidden');
								} else {
									this.collapsedGroups.delete(subKey);
									subBody.classList.remove('bc-hidden');
									if (!subRendered) {
										renderItemsBox(subBody, sub.records);
										subRendered = true;
									}
								}
								sh.dataset.collapsed = String(nextCol);
								setLucideIcon(sChev, nextCol ? 'chevron-right' : 'chevron-down', 13);
							};
						}
						return;
					}
					renderItemsBox(bodyHost, grp.records);
				};

				if (isGrouped && ghSlot) {
					const isCollapsed = this.collapsedGroups.has(groupKey);
					const gh = ghSlot.createEl('button', { type: 'button', cls: 'bc-group-header' });
					gh.dataset.collapsed = String(isCollapsed);
					const tw = gh.createDiv('bc-group-title-wrap');
					const chev = createIcon(tw, isCollapsed ? 'chevron-right' : 'chevron-down', 14, 'bc-group-chev');
					tw.createSpan({ text: effectiveGroupBy!.property, cls: 'bc-mono' }).classList.add('bc-u-label-xs');
					tw.createSpan({ text: grp.key, cls: 'bc-display' }).classList.add('bc-s-226');
					const grpCountLabel = grp.totalInGroup && grp.totalInGroup > grp.records.length
						? `${grp.records.length} / ${grp.totalInGroup}`
						: String(grp.records.length);
					gh.createSpan({ text: grpCountLabel, cls: 'bc-mono' }).classList.add('bc-s-227');

					let rendered = false;
					if (!isCollapsed) {
						renderGroupBody();
						rendered = true;
					} else {
						bodyHost.classList.add('bc-hidden');
					}

					gh.onclick = () => {
						const nowCollapsed = !this.collapsedGroups.has(groupKey);
						if (nowCollapsed) {
							this.collapsedGroups.add(groupKey);
							bodyHost.classList.add('bc-hidden');
						} else {
							this.collapsedGroups.delete(groupKey);
							bodyHost.classList.remove('bc-hidden');
							if (!rendered) {
								renderGroupBody();
								rendered = true;
							}
						}
						gh.dataset.collapsed = String(nowCollapsed);
						setLucideIcon(chev, nowCollapsed ? 'chevron-right' : 'chevron-down', 14);
					};
				} else {
					renderGroupBody();
				}
			};

			for (const grp of displayGroups) {
				mountGroupSection(grp);
			}

			if (isPaginated) {
				renderPaginationBar({
					parent: resultsHost,
					currentPage: this.currentPage,
					totalItems: paginationTotalItems,
					pageSize,
					onPageChange: (nextPage) => {
						this.currentPage = nextPage;
						renderResults(items, grouped);
						const scroller = resultsHost.closest('.bc-workspace');
						if (scroller) scroller.scrollTop = 0;
					},
				});
			}
			this.bulkBar?.sync();
		};

		renderResultsRef = renderResults;

		runSearchHandler = () => {
			const nextSorted = applySearch(this.searchQuery);
			const nextGroups = buildGroupedRecords(nextSorted, effectiveGroupBy, space, t('base_empty_group'));
			this.pickPool = { space, items: nextSorted };
			updateActiveSelectionInfo(nextSorted);
			renderResults(nextSorted, nextGroups);
		};

		renderResults(sorted, groups);
	}
}
