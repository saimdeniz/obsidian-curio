import { Notice, type App } from 'obsidian';
import type { CurioSettings, DrilldownFilter, FilterGroup, FilterOperator, PropertyType, SavedBaseView, SpaceConfig, TableSummaryType, VaultRecord } from '../types';
import type { SpaceIndex } from '../core/SpaceIndex';
import { QueryEngine, cloneFilterGroup, getRecordSearchHaystack } from '../core/QueryEngine';
import { uid } from '../core/utils';
import { createDefaultBaseView } from '../settings/SettingsRenderer';
import {
	attachBatchLoader,
	createIcon,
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
	renderRuledTable,
} from './records/RecordsRenderer';
import { renderShelfView } from './records/ShelfRenderer';
import { renderVirtualRecordsView, type VirtualRecordsController } from './records/VirtualRecordsRenderer';
import { renderVirtualTableView } from './records/VirtualTableRenderer';
import { applyRecordsCardVars, renderViewSwitcherButton } from './records/RecordsViewConfig';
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
	if (!hasRules && !hasGroups) return null;
	return {
		rules: filter.rules.map(r => ({ ...r })),
		...(hasGroups ? { groups: ext.groups!.map(g => cloneFilterGroup(g)) } : {}),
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
	private collapsedGroups = new Set<string>();
	private observers: { disconnect(): void }[] = [];
	private searchRaf: number | null = null;
	private liveRelayoutRaf: number | null = null;
	private virtualController: VirtualRecordsController | null = null;
	private rafWin: Window | null = null;
	private resultsHostEl: HTMLElement | null = null;
	private currentPage = 1;
	private lastSpaceId = '';
	private lastPageScopeKey = '';
	private pickPool: { space: SpaceConfig; items: VaultRecord[] } | null = null;
	private activeSelectionInfo: { spaceId: string; label: string; isFiltered: boolean } | null = null;
	private lastPickedPath: string | null = null;

	constructor(private cb: RecordsPaneCallbacks) {}

	updateCallbacks(partial: Partial<RecordsPaneCallbacks>): void {
		Object.assign(this.cb, partial);
	}

	public destroy(): void {
		this.clearObservers();
		if (this.searchRaf !== null) {
			(this.rafWin ?? window).cancelAnimationFrame(this.searchRaf);
			this.searchRaf = null;
		}
		if (this.liveRelayoutRaf !== null) {
			(this.rafWin ?? window).cancelAnimationFrame(this.liveRelayoutRaf);
			this.liveRelayoutRaf = null;
		}
		this.virtualController = null;
		this.rafWin = null;
		this.resultsHostEl = null;
	}

	private clearObservers(): void {
		for (const obs of this.observers) obs.disconnect();
		this.observers = [];
		this.virtualController = null;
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
		this.transientFilter = cloneDrilldownFilter(filter);
		this.currentPage = 1;
	}

	setDrilldownRules(filter: DrilldownFilter | null): void {
		this.allowGroupDuringDrill = false;
		this.transientFilter = cloneDrilldownFilter(filter);
		this.currentPage = 1;
	}

	setDrilldownFilter(field: string, value: string | null, isEmptyCheck = false, operator: FilterOperator = 'is'): void {
		this.allowGroupDuringDrill = false;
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
		}

		if (!space.baseViews.length) {
			space.baseViews.push(createDefaultBaseView(t('rec_view_all'), space.roles.coverImage ?? ''));
		}
		const activeView = space.baseViews.find(v => v.id === space.activeBaseViewId) ?? space.baseViews[0];
		space.activeBaseViewId = activeView.id;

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
			(this.transientFilter.rules.length > 0 || (this.transientFilter.groups?.length ?? 0) > 0),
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

		// Isolate drilldowns from Saved View filters & Space globalFilters so drilled results match Stats 1:1
		const baseFiltered = QueryEngine.filterRecords(allRecords, {
			globalFilters: hasTransientFilter ? undefined : space.globalFilters,
			viewFilters: effectiveViewFilters,
			formulas: space.formulas,
		});
		const baseSorted = QueryEngine.sortRecords(baseFiltered, activeView.sorts, space.formulas);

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
			JSON.stringify(space.globalFilters),
			JSON.stringify(activeView.filters),
			JSON.stringify(activeView.sorts),
			JSON.stringify(this.transientFilter),
			settings.listNavigationMode ?? 'scroll',
			settings.listPageSize ?? 48,
		].join('|');
		if (this.lastPageScopeKey !== pageScopeKey) {
			this.lastPageScopeKey = pageScopeKey;
			this.currentPage = 1;
		}

		const sorted = applySearch(this.searchQuery);
		const groups = QueryEngine.groupRecords(sorted, effectiveGroupBy, t('base_empty_group'), space.formulas);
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
		if (this.searchRaf !== null) { (this.rafWin ?? window).cancelAnimationFrame(this.searchRaf); this.searchRaf = null; }
		this.rafWin = container.ownerDocument.defaultView ?? window;

		// ── Unified Editorial Hero Band: Compact Metrics + Live Inline Search (Option B) ──
		let heroSearchIn!: HTMLInputElement;
		let filteredMetricCell: HTMLElement | null = null;
		let filteredMetricValEl: HTMLElement | null = null;
		renderPageHeroBand({
			parent: container,
			title: t('nav_records'),
			subtitle: activeView.name,
			renderRight: (r) => {
				const mRow = r.createDiv('bc-page-band-metrics is-compact');
				const totCell = mRow.createDiv('bc-page-band-metric');
				totCell.createDiv({ text: formatLocaleNumber(allRecords.length), cls: 'bc-page-band-mval' });
				totCell.createDiv({ text: t('home_total_records'), cls: 'bc-page-band-mlbl bc-mono' });

				filteredMetricCell = mRow.createDiv('bc-page-band-metric');
				filteredMetricValEl = filteredMetricCell.createDiv({ text: formatLocaleNumber(sorted.length), cls: 'bc-page-band-mval is-accent' });
				filteredMetricCell.createDiv({ text: t('base_filtered_lbl'), cls: 'bc-page-band-mlbl bc-mono' });
				filteredMetricCell.classList.toggle('bc-hidden', sorted.length === allRecords.length);

				heroSearchIn = r.createEl('input', {
					type: 'text',
					cls: 'bc-input bc-u-toolbar-search',
					placeholder: t('base_search'),
					value: this.searchQuery,
				});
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

		const countEl = left.createSpan({ text: t('results_count', { count: sorted.length }), cls: 'bc-mono' });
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
			pill.onclick = () => { this.transientFilter = null; this.currentPage = 1; rerender(); };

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
				this.currentPage = 1;
				await saveAndRerender();
			};
		}

		const randomBtn = right.createEl('button', {
			type: 'button',
			cls: 'bc-rec-icon-btn',
			attr: { 'aria-label': t('rec_pick_random'), title: t('rec_pick_random') },
		});
		createIcon(randomBtn, 'dices', 14);
		randomBtn.onclick = () => this.pickRandomRecord();

		if (effectiveGroupBy?.property) {
			const groupKeyOf = (key: string) => `${activeView.id}|${effectiveGroupBy.property}|${key}`;
			const allCollapsed = groups.length > 0 && groups.every(g => this.collapsedGroups.has(groupKeyOf(g.key)));
			const collapseLabel = allCollapsed ? t('rec_expand_all') : t('rec_collapse_all');
			const collapseBtn = right.createEl('button', {
				type: 'button',
				cls: 'bc-rec-icon-btn',
				attr: { 'aria-label': collapseLabel },
			});
			createIcon(collapseBtn, allCollapsed ? 'chevrons-up-down' : 'chevrons-down-up', 14);
			collapseBtn.onclick = () => {
				for (const g of groups) {
					if (allCollapsed) this.collapsedGroups.delete(groupKeyOf(g.key));
					else this.collapsedGroups.add(groupKeyOf(g.key));
				}
				rerender();
			};
		}

		renderSortPopoverButton(right, activeView, schema, saveAndRerender);
		renderGroupPopoverButton(right, activeView, schema, async () => {
			this.allowGroupDuringDrill = true;
			await saveAndRerender();
		}, isDrillActive && !this.allowGroupDuringDrill);
		renderFilterPopoverButton(right, space, activeView, schema, allRecords, saveAndRerender);
		renderPropertiesPopoverButton({
			parent: right,
			studioRoot: this.cb.studioRoot,
			space,
			view: activeView,
			schema,
			sampleRecord: sorted[0],
			onChanged: saveAndRerender,
		});

		const resultsHost = container.createDiv('bc-records-results');
		this.resultsHostEl = resultsHost;
		applyLiveCardVars(activeView.cardSize, activeView.aspectRatio, activeView.imageFit || 'cover');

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

		const renderResults = (items: VaultRecord[], grouped: { key: string; records: VaultRecord[] }[]) => {
			this.clearObservers();
			resultsHost.empty();
			countEl.setText(t('results_count', { count: items.length }));
			if (filteredMetricCell && filteredMetricValEl) {
				const showFiltered = items.length !== allRecords.length;
				filteredMetricCell.classList.toggle('bc-hidden', !showFiltered);
				if (showFiltered) filteredMetricValEl.setText(formatLocaleNumber(items.length));
			}

			if (!items.length) {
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

			let displayGroups: { key: string; records: VaultRecord[]; totalInGroup?: number }[] = grouped;
			let paginationTotalItems = items.length;
			if (isPaginated) {
				if (isGrouped) {
					const paged = QueryEngine.paginateGroupedRecords(grouped, this.currentPage, pageSize);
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
				renderVirtualTableView({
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
				return;
			}

			// Windowed Virtual Scroll for Cards & Physical Shelf in Scroll mode (flat & grouped!)
			if (!isPaginated && (activeView.layout === 'cards' || activeView.layout === 'shelf')) {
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
				});
				return;
			}

			const listWrap = resultsHost.createDiv(isGrouped ? 'bc-group-list' : '');

			const mountGroupSection = (grp: { key: string; records: VaultRecord[]; totalInGroup?: number }) => {
				const sec = listWrap.createDiv('bc-group-section');
				const groupKey = `${activeView.id}|${effectiveGroupBy?.property ?? ''}|${grp.key}`;
				const ghSlot = isGrouped ? sec.createDiv('bc-group-hdr-slot') : null;
				// Attach bodyHost to live DOM BEFORE rendering so ShelfRenderer measures true container width
				const bodyHost = sec.createDiv('bc-group-body');

				const renderGroupBody = () => {
					bodyHost.empty();
					if (activeView.layout === 'cards') {
						renderCardsGrid({
							parent: bodyHost,
							space,
							view: activeView,
							items: grp.records,
							allSorted: items,
							spaceIndex,
							onOpenInspector: this.cb.onOpenInspector,
							registerObserver,
						});
					} else if (activeView.layout === 'shelf') {
						renderShelfView({
							parent: bodyHost,
							space,
							view: activeView,
							items: grp.records,
							allSorted: items,
							spaceIndex,
							onOpenInspector: this.cb.onOpenInspector,
							registerObserver,
						});
					} else {
						renderRuledTable({
							parent: bodyHost,
							space,
							view: activeView,
							items: grp.records,
							allSorted: items,
							schema,
							baseRecords: allRecords,
							onOpenInspector: this.cb.onOpenInspector,
							registerObserver,
							onInlineEdit: handleInlineEdit,
							schemaTypes,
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
						});
					}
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

			if (isGrouped && !isPaginated && displayGroups.length > 8) {
				attachBatchLoader({
					parent: listWrap,
					total: displayGroups.length,
					batchSize: 8,
					rootMargin: '680px',
					registerObserver,
					onRenderBatch: (start, end) => {
						for (let i = start; i < end; i++) {
							mountGroupSection(displayGroups[i]);
						}
					},
				});
			} else {
				for (const grp of displayGroups) {
					mountGroupSection(grp);
				}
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
		};

		const runSearch = () => {
			const nextSorted = applySearch(this.searchQuery);
			const nextGroups = QueryEngine.groupRecords(nextSorted, effectiveGroupBy, t('base_empty_group'), space.formulas);
			this.pickPool = { space, items: nextSorted };
			updateActiveSelectionInfo(nextSorted);
			renderResults(nextSorted, nextGroups);
		};

		heroSearchIn.addEventListener('input', () => {
			this.searchQuery = heroSearchIn.value;
			this.currentPage = 1;
			const win = this.rafWin ?? window;
			if (this.searchRaf !== null) win.cancelAnimationFrame(this.searchRaf);
			this.searchRaf = win.requestAnimationFrame(() => {
				this.searchRaf = null;
				runSearch();
			});
		});
		heroSearchIn.addEventListener('keydown', (e) => {
			if (e.key !== 'Escape' || heroSearchIn.value.length === 0) return;
			e.preventDefault();
			e.stopPropagation();
			heroSearchIn.value = '';
			this.searchQuery = '';
			this.currentPage = 1;
			runSearch();
		});

		renderResults(sorted, groups);
	}
}
