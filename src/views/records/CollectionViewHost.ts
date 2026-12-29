import type {
	CurioSettings,
	DrilldownFilter,
	FilterGroup,
	PropertyDescriptor,
	SavedBaseView,
	SpaceConfig,
	VaultRecord,
} from '../../types';
import type { SpaceIndex } from '../../core/SpaceIndex';
import { QueryEngine, cloneFilterGroup, getRecordSearchHaystack } from '../../core/QueryEngine';
import { FormulaEngine } from '../../core/FormulaEngine';
import { resolveRecordCoverSrc } from '../../core/CoverResolver';
import { resolvePropertyFormat } from '../../core/NumberFormat';
import { uid } from '../../core/utils';
import { createDefaultBaseView } from '../../settings/SettingsRenderer';
import {
	createEditorialSegmented,
	createIcon,
	createVirtualList,
	observeVirtualKeepAlive,
	renderPaginationBar,
	setButtonContent,
	setLucideIcon,
} from '../../ui/primitives';
import { renderCoverStudioOverlays } from '../../ui/CoverStudioRenderer';
import { applyRecordsCardVars, renderViewSwitcherButton } from './RecordsViewConfig';
import {
	buildGroupedRecords,
	makePrimaryGroupKey,
	makeSubGroupKey,
	paginateGroupedRecordsBuckets,
	type GroupedRecordsBucket,
} from './LibraryGrouping';
import { mountBasesSearchControl } from './BasesSearchControl';
import {
	renderFilterPopoverButton,
	renderGroupPopoverButton,
	renderPropertiesPopoverButton,
	renderSortPopoverButton,
} from './RecordsToolbarPopovers';
import { formatRecordCellValue } from './RecordsRenderer';
import { renderVirtualRecordsView, type VirtualRecordsController } from './VirtualRecordsRenderer';
import { t, type I18nKey } from '../../i18n';

export interface CollectionScopeOption {
	value: string;
	label: string;
}

export interface CollectionExtraSortOption {
	id: string;
	label: string;
	compare: (a: VaultRecord, b: VaultRecord) => number;
}

export interface CollectionExtraTableColumn {
	id: string;
	label: string;
	numeric?: boolean;
	render: (td: HTMLElement, rec: VaultRecord) => void;
}

export interface SharedCollectionViewOptions {
	container: HTMLElement;
	studioRoot: HTMLElement;
	space: SpaceConfig;
	records: VaultRecord[];
	schema: PropertyDescriptor[];
	/** Persistent saved views array owned by the addon (uses Curio's SavedBaseView schema). */
	savedViews: SavedBaseView[];
	/** Optional persistent "All views" FilterGroup owned by this addon view (isolated from Space Library's globalFilters). */
	globalFilters?: FilterGroup;
	activeViewId?: string;
	onSelectViewId: (viewId: string) => void;
	onSave: () => Promise<void>;
	onOpenInspector: (filePath: string, poolPaths: string[]) => void;

	/** Optional addon-specific scope chips on the left of the toolbar (e.g. All | On Sale | ATL). */
	scopes?: CollectionScopeOption[];
	activeScope?: string;
	onScopeChange?: (scope: string) => void;

	/** Optional addon pre-filter applied after SavedBaseView filters (e.g. scope/budget). */
	filterVisible?: (records: VaultRecord[]) => VaultRecord[];

	/** Optional extra sort options rendered via a compact sort picker or overriding default order. */
	extraSorts?: CollectionExtraSortOption[];
	activeExtraSortId?: string;
	onExtraSortChange?: (id: string) => void;

	/** Optional extra summary text appended next to result count (e.g. " · $4,938.59"). */
	extraMetaText?: (visible: VaultRecord[]) => string;

	/** Optional buttons added on the right of the toolbar before Sort/Group/Filter/Properties. */
	renderToolbarActions?: (rightEl: HTMLElement, triggerRefresh: () => void) => void;

	/** Optional persistent bar mounted ONCE below the toolbar; may return an updater invoked on every filter/sort change. */
	mountBelowToolbar?: (hostEl: HTMLElement, triggerRefresh: () => void) => ((visible: VaultRecord[]) => void) | void;

	/** Optional cover overlay badge/stamp on Cards layout. */
	renderCardOverlay?: (mediaEl: HTMLElement, rec: VaultRecord) => void;

	/** Optional addon-specific highlight state on Cards/Table rows. */
	isCardHighlighted?: (rec: VaultRecord) => boolean;

	/** Optional custom footer rows rendered under the card title before visibleProperties. */
	renderCardFooter?: (bodyEl: HTMLElement, rec: VaultRecord) => void;

	/** Optional estimated pixel height of custom card footer rows (used by the unified virtualizer). */
	cardFooterHeight?: number;

	/** Optional flag to also render the Space's native Curio Cover Studio badges onto addon cards. */
	showSpaceCoverBadges?: boolean;

	/** Optional extra table columns placed right after Title in Table layout. */
	extraTableColumns?: CollectionExtraTableColumn[];

	/** Optional transient drilldown filter (e.g. from Stats widgets or Index Strip metrics). */
	drilldownFilter?: DrilldownFilter | null;
	onClearDrilldown?: () => void;

	/** Optional empty state message when no records match. */
	emptyText?: string;

	/** Optional external container (e.g. Page Hero Band right slot) to mount the live inline Search input directly instead of a toolbar toggle. */
	searchHost?: HTMLElement;
}

/**
 * Reusable Curio Library-Parity Collection View Host exposed via `api.ui.renderCollectionView`.
 * Gives any Curio Addon the exact Library experience (Saved Views, inline Display sliders,
 * Sort, Group, Filter, Properties, Search, Pagination/Scroll, Cards + Table) with zero code duplication.
 */
export function renderSharedCollectionView(
	hostDeps: {
		settings: CurioSettings;
		spaceIndex: SpaceIndex;
	},
	opts: SharedCollectionViewOptions,
): () => void {
	const { settings, spaceIndex } = hostDeps;
	const { container, space, records, schema } = opts;

	let searchQuery = '';
	let searchOpen = false;
	let currentPage = 1;
	let activeScope = opts.activeScope ?? opts.scopes?.[0]?.value;
	let lastScopeKey = '';
	let allowGroupDuringDrill = false;
	let searchRaf: number | null = null;
	let liveRelayoutRaf: number | null = null;
	const collapsedGroups = new Set<string>();
	let observers: { disconnect(): void }[] = [];
	let virtualController: VirtualRecordsController | null = null;
	const win = container.ownerDocument.defaultView ?? window;
	type DrilldownWithGroups = DrilldownFilter & { groups?: FilterGroup[] };
	let activeDrill: DrilldownWithGroups | null = opts.drilldownFilter
		? {
			rules: opts.drilldownFilter.rules.map(r => ({ ...r })),
			...((opts.drilldownFilter as DrilldownWithGroups).groups?.length
				? { groups: (opts.drilldownFilter as DrilldownWithGroups).groups!.map(g => cloneFilterGroup(g)) }
				: {}),
			label: opts.drilldownFilter.label,
		}
		: null;

	const clearObservers = () => {
		for (const obs of observers) obs.disconnect();
		observers = [];
		virtualController = null;
		if (liveRelayoutRaf !== null) {
			win.cancelAnimationFrame(liveRelayoutRaf);
			liveRelayoutRaf = null;
		}
	};

	const cleanup = () => {
		clearObservers();
		if (searchRaf !== null) {
			win.cancelAnimationFrame(searchRaf);
			searchRaf = null;
		}
	};

	let currentActiveViewId = opts.activeViewId;

	const ensureViews = (): SavedBaseView => {
		if (!opts.savedViews.length) {
			opts.savedViews.push(createDefaultBaseView(t('rec_view_all'), space.roles.coverImage ?? ''));
		}
		const active = opts.savedViews.find(v => v.id === currentActiveViewId) ?? opts.savedViews[0];
		if (active.id !== currentActiveViewId) {
			currentActiveViewId = active.id;
			opts.onSelectViewId(active.id);
		}
		if (!active.propertiesInitialized && !active.visibleProperties.length) {
			active.propertiesInitialized = true;
		}
		return active;
	};

	// Virtual Space proxy so Curio's native RecordsViewConfig / RecordsToolbarPopovers edit addon's savedViews & globalFilters cleanly!
	const makeProxySpace = (activeView: SavedBaseView): SpaceConfig => ({
		...space,
		baseViews: opts.savedViews,
		activeBaseViewId: activeView.id,
		globalFilters: opts.globalFilters ?? { logic: 'and', rules: [] },
	});

	let paintResultsRef: (() => void) | null = null;
	if (opts.searchHost) {
		opts.searchHost.empty();
		const heroSearch = opts.searchHost.createEl('input', {
			type: 'text',
			cls: 'bc-input bc-u-toolbar-search',
			placeholder: t('base_search'),
			value: searchQuery,
		});
		heroSearch.addEventListener('input', () => {
			searchQuery = heroSearch.value;
			currentPage = 1;
			if (searchRaf !== null) win.cancelAnimationFrame(searchRaf);
			searchRaf = win.requestAnimationFrame(() => {
				searchRaf = null;
				paintResultsRef?.();
			});
		});
		heroSearch.addEventListener('keydown', (e) => {
			if (e.key !== 'Escape' || heroSearch.value.length === 0) return;
			e.preventDefault();
			e.stopPropagation();
			heroSearch.value = '';
			searchQuery = '';
			currentPage = 1;
			paintResultsRef?.();
		});
	}

	const renderAll = () => {
		clearObservers();
		container.empty();

		const activeView = ensureViews();
		const effectiveLayout: 'cards' | 'table' = activeView.layout === 'table' ? 'table' : 'cards';
		const renderView: SavedBaseView = activeView.layout === effectiveLayout
			? activeView
			: { ...activeView, layout: effectiveLayout };
		const proxySpace = makeProxySpace(activeView);
		const syncProxyBack = () => {
			if (proxySpace.baseViews !== opts.savedViews) {
				opts.savedViews.splice(0, opts.savedViews.length, ...proxySpace.baseViews);
				proxySpace.baseViews = opts.savedViews;
			}
			if (proxySpace.activeBaseViewId && proxySpace.activeBaseViewId !== currentActiveViewId) {
				currentActiveViewId = proxySpace.activeBaseViewId;
				opts.onSelectViewId(currentActiveViewId);
			}
			if (opts.globalFilters && proxySpace.globalFilters && proxySpace.globalFilters !== opts.globalFilters) {
				opts.globalFilters.logic = proxySpace.globalFilters.logic;
				opts.globalFilters.rules = proxySpace.globalFilters.rules;
				if (proxySpace.globalFilters.groups) {
					opts.globalFilters.groups = proxySpace.globalFilters.groups;
				} else {
					delete opts.globalFilters.groups;
				}
				proxySpace.globalFilters = opts.globalFilters;
			}
		};

		const toolbar = container.createDiv('bc-bases-toolbar bc-action-band bc-fullbleed-band');
		const left = toolbar.createDiv('bc-bases-left');
		const right = toolbar.createDiv('bc-bases-right');

		const searchRowHost = opts.searchHost ? null : container.createDiv('bc-bases-search-host');
		const belowToolbarHost = container.createDiv('bc-addon-below-toolbar');
		const resultsHost = container.createDiv('bc-records-results');

		const applyLiveCardVars = (cardSize: number, aspectRatio: number, imageFit?: 'cover' | 'contain') => {
			applyRecordsCardVars(resultsHost, activeView, cardSize, aspectRatio, imageFit);
			if (virtualController) {
				if (liveRelayoutRaf !== null) win.cancelAnimationFrame(liveRelayoutRaf);
				liveRelayoutRaf = win.requestAnimationFrame(() => {
					liveRelayoutRaf = null;
					virtualController?.relayout();
				});
			}
		};
		applyLiveCardVars(activeView.cardSize || 180, activeView.aspectRatio || 1.35, activeView.imageFit || 'cover');

		const saveAndRedraw = async () => {
			syncProxyBack();
			await opts.onSave();
			renderAll();
		};

		// Left 1: Native Curio Saved Views + Inline Display switcher!
		renderViewSwitcherButton({
			parent: left,
			space: proxySpace,
			activeView,
			schema,
			hideShelfLayout: true,
			onSave: async () => { syncProxyBack(); await opts.onSave(); },
			onLiveCardStyle: applyLiveCardVars,
			rerender: () => { syncProxyBack(); renderAll(); },
		});

		// Left 2: Optional addon scope pills (e.g. All | On Sale | ≥50% | ATL | Target)
		if (opts.scopes?.length && opts.onScopeChange) {
			createEditorialSegmented<string>({
				parent: left,
				value: activeScope ?? opts.scopes[0].value,
				options: opts.scopes,
				onChange: (next) => {
					activeScope = next;
					opts.onScopeChange?.(next);
					currentPage = 1;
					paintResults();
				},
			});
		}

		const countEl = left.createSpan({ cls: 'bc-mono' });
		countEl.classList.add('bc-s-209');

		const hasTransientFilter = Boolean(
			activeDrill && (activeDrill.rules.length > 0 || (activeDrill.groups?.length ?? 0) > 0),
		);

		if (hasTransientFilter && activeDrill) {
			const pill = left.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-ghost bc-mono' });
			pill.dataset.signal = 'true';
			const text = activeDrill.label
				|| activeDrill.rules
					.map(r => `${r.property} ${t(`op_${r.operator}` as I18nKey)}${r.value ? ` ${r.value}` : ''}`)
					.join(' & ');
			pill.createSpan({ text });
			createIcon(pill, 'x', 12);
			pill.onclick = () => {
				activeDrill = null;
				allowGroupDuringDrill = false;
				currentPage = 1;
				opts.onClearDrilldown?.();
				renderAll();
			};

			const saveDrillBtn = left.createEl('button', { type: 'button', cls: 'bc-btn bc-mono' });
			setButtonContent(saveDrillBtn, 'bookmark-plus', t('rec_save_drill_view'), 13);
			saveDrillBtn.classList.add('bc-s-210');
			saveDrillBtn.onclick = async () => {
				const drill = activeDrill;
				if (!drill) return;
				const clonedRules = drill.rules.map(r => ({ ...r, id: uid('f') }));
				const mergedGroups: FilterGroup[] = [
					...(drill.groups?.map(g => cloneFilterGroup(g, true)) ?? []),
				];
				const newView: SavedBaseView = {
					...activeView,
					id: uid('view'),
					name: (drill.label || text || `${t('rec_view_default')} ${opts.savedViews.length + 1}`).slice(0, 48),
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
				opts.savedViews.push(newView);
				currentActiveViewId = newView.id;
				opts.onSelectViewId(newView.id);
				activeDrill = null;
				currentPage = 1;
				opts.onClearDrilldown?.();
				await opts.onSave();
				renderAll();
			};
		}

		// Isolate drilldowns from Saved View filters, globalFilters & groupBy so drilled results match Stats 1:1
		const effectiveViewFilters: FilterGroup = hasTransientFilter && activeDrill
			? {
				logic: 'and',
				rules: [...activeDrill.rules],
				...(activeDrill.groups?.length ? { groups: [...activeDrill.groups] } : {}),
			}
			: activeView.filters;
		const effectiveGroupBy = hasTransientFilter && !allowGroupDuringDrill ? undefined : activeView.groupBy;

		const computeVisible = (): VaultRecord[] => {
			let list = QueryEngine.filterRecords(records, {
				globalFilters: hasTransientFilter ? undefined : opts.globalFilters,
				viewFilters: effectiveViewFilters,
				formulas: space.formulas,
			});
			if (opts.filterVisible) list = opts.filterVisible(list);
			const q = searchQuery.trim().toLowerCase();
			if (q) list = list.filter(r => getRecordSearchHaystack(r).includes(q));

			if (activeView.sorts.length > 0) {
				list = QueryEngine.sortRecords(list, activeView.sorts, space.formulas);
			} else if (opts.extraSorts?.length && opts.activeExtraSortId) {
				const extra = opts.extraSorts.find(s => s.id === opts.activeExtraSortId);
				if (extra) list = [...list].sort(extra.compare);
			}
			return list;
		};

		let updateBelowToolbar: ((visible: VaultRecord[]) => void) | null = null;
		let latestGroups: GroupedRecordsBucket[] = [];

		const paintResults = () => {
			clearObservers();
			const visible = computeVisible();
			const extraMeta = opts.extraMetaText ? opts.extraMetaText(visible) : '';
			countEl.setText(`${t('results_count', { count: visible.length })}${extraMeta}`);
			updateBelowToolbar?.(visible);

			resultsHost.empty();
			if (!visible.length) {
				latestGroups = [];
				resultsHost.createDiv('bc-empty-state').createDiv({
					text: opts.emptyText ?? t('empty_records'),
					cls: 'bc-empty-desc',
				});
				return;
			}

			const scopeKey = [
				activeView.id,
				effectiveLayout,
				activeView.groupBy?.property ?? '',
				activeView.groupBy?.direction ?? '',
				String(Boolean(activeView.groupBy?.splitList)),
				activeView.groupBy?.subProperty ?? '',
				activeView.groupBy?.subDirection ?? '',
				activeScope ?? '',
				JSON.stringify(opts.globalFilters ?? null),
				JSON.stringify(activeView.filters),
				searchQuery,
				settings.listNavigationMode ?? 'scroll',
				settings.listPageSize ?? 48,
			].join('|');
			if (scopeKey !== lastScopeKey) {
				lastScopeKey = scopeKey;
				currentPage = 1;
			}

			const usePagination = settings.listNavigationMode === 'pagination';
			const pageSize = Math.max(12, settings.listPageSize ?? 48);
			const isGrouped = Boolean(effectiveGroupBy?.property);
			const allGroups = buildGroupedRecords(visible, effectiveGroupBy, space, t('base_empty_group'));
			latestGroups = allGroups;

			let groups: GroupedRecordsBucket[] = allGroups;
			let paginationTotalItems = visible.length;
			let totalPages = Math.max(1, Math.ceil(visible.length / pageSize));
			if (usePagination) {
				if (isGrouped) {
					const paged = paginateGroupedRecordsBuckets(allGroups, currentPage, pageSize);
					currentPage = paged.clampedPage;
					groups = paged.groups;
					paginationTotalItems = paged.totalItems;
					totalPages = paged.totalPages;
				} else {
					if (currentPage > totalPages) currentPage = totalPages;
					groups = [{ key: '', records: visible.slice((currentPage - 1) * pageSize, currentPage * pageSize) }];
				}
			}

			const poolPaths = visible.map(r => r.filePath);

			// Unified O(log N) Windowed Virtualizer for Cards layout (flat & grouped!)
			if (effectiveLayout !== 'table' && !usePagination) {
				const imgProp = renderView.imageProperty ?? space.roles.coverImage ?? '';
				const extraProps = (renderView.visibleProperties ?? []).filter(k => k && k !== imgProp);
				const buildCard = createAddonCardBuilder(poolPaths, imgProp, extraProps);
				const extraRowHeight = (opts.cardFooterHeight ?? (opts.renderCardFooter ? 46 : 0))
					+ Math.min(4, extraProps.length) * 28;
				virtualController = renderVirtualRecordsView({
					parent: resultsHost,
					space,
					view: renderView,
					items: visible,
					groups,
					effectiveGroupBy,
					collapsedGroups,
					spaceIndex,
					onOpenInspector: (_sp, _recs, fp) => opts.onOpenInspector(fp, poolPaths),
					registerObserver: (obs) => observers.push(obs),
					renderCustomCard: (rec) => buildCard(rec),
					extraRowHeight,
					allowGroupCountFraction: true,
				});
				return;
			}

			const listWrap = resultsHost.createDiv(isGrouped ? 'bc-group-list' : '');
			const groupObservers = new Map<string, { disconnect(): void }[]>();

			const clearGroupObs = (gKey: string) => {
				const prev = groupObservers.get(gKey);
				if (prev) {
					for (const obs of prev) obs.disconnect();
					groupObservers.delete(gKey);
				}
			};

			const renderItemsInto = (target: HTMLElement, items: VaultRecord[], gKey: string) => {
				clearGroupObs(gKey);
				const regObs = (obs: { disconnect(): void }) => {
					observers.push(obs);
					const arr = groupObservers.get(gKey) ?? [];
					arr.push(obs);
					groupObservers.set(gKey, arr);
				};
				if (effectiveLayout === 'table') {
					renderAddonTable(target, items, renderView, poolPaths, regObs, usePagination);
				} else {
					renderPaginatedAddonCards(target, items, renderView, poolPaths);
				}
			};

			const subPropName = effectiveGroupBy?.subProperty?.trim();

			const renderGroupContent = (target: HTMLElement, grp: GroupedRecordsBucket, gKey: string) => {
				if (isGrouped && effectiveGroupBy?.property && subPropName && grp.subGroups?.length) {
					const subList = target.createDiv('bc-subgroup-list');
					for (const sub of grp.subGroups) {
						const subSec = subList.createDiv('bc-subgroup-section');
						const subKey = makeSubGroupKey(activeView.id, effectiveGroupBy.property, grp.key, subPropName, sub.subKey);
						let subCollapsed = collapsedGroups.has(subKey);
						const sh = subSec.createEl('button', { type: 'button', cls: 'bc-subgroup-hdr' });
						sh.dataset.collapsed = String(subCollapsed);
						const tw = sh.createDiv('bc-subgroup-title-wrap');
						const sChev = createIcon(tw, subCollapsed ? 'chevron-right' : 'chevron-down', 13, 'bc-subgroup-chev');
						tw.createSpan({ text: subPropName, cls: 'bc-mono bc-subgroup-prop' });
						tw.createSpan({ text: sub.subKey, cls: 'bc-subgroup-val' });
						const subCnt = sub.totalInSubGroup && sub.totalInSubGroup > sub.records.length
							? `${sub.records.length} / ${sub.totalInSubGroup}`
							: String(sub.records.length);
						sh.createSpan({ text: subCnt, cls: 'bc-mono bc-subgroup-cnt' });
						const subBody = subSec.createDiv('bc-subgroup-body');
						sh.onclick = () => {
							subCollapsed = !subCollapsed;
							if (subCollapsed) collapsedGroups.add(subKey);
							else collapsedGroups.delete(subKey);
							sh.dataset.collapsed = String(subCollapsed);
							setLucideIcon(sChev, subCollapsed ? 'chevron-right' : 'chevron-down', 13);
							if (subCollapsed) {
								clearGroupObs(subKey);
								subBody.empty();
							} else {
								renderItemsInto(subBody, sub.records, subKey);
							}
						};
						if (!subCollapsed) renderItemsInto(subBody, sub.records, subKey);
					}
					return;
				}
				renderItemsInto(target, grp.records, gKey);
			};

			for (const grp of groups) {
				const sec = listWrap.createDiv('bc-group-section');
				const grpKey = makePrimaryGroupKey(activeView.id, effectiveGroupBy?.property ?? '', grp.key);
				const grpBody = createDiv();

				if (isGrouped) {
					let collapsed = collapsedGroups.has(grpKey);
					const gh = sec.createEl('button', { type: 'button', cls: 'bc-group-header' });
					gh.dataset.collapsed = String(collapsed);
					const titleWrap = gh.createDiv('bc-group-title-wrap');
					const chev = createIcon(titleWrap, collapsed ? 'chevron-right' : 'chevron-down', 13, 'bc-group-chev');
					titleWrap.createSpan({ text: grp.key, cls: 'bc-display' }).classList.add('bc-s-211');
					const grpCountLabel = grp.totalInGroup && grp.totalInGroup > grp.records.length
						? `${grp.records.length} / ${grp.totalInGroup}`
						: String(grp.records.length);
					gh.createSpan({ text: grpCountLabel, cls: 'bc-mono' }).classList.add('bc-u-faint-xs');
					gh.onclick = () => {
						collapsed = !collapsed;
						if (collapsed) collapsedGroups.add(grpKey);
						else collapsedGroups.delete(grpKey);
						gh.dataset.collapsed = String(collapsed);
						setLucideIcon(chev, collapsed ? 'chevron-right' : 'chevron-down', 13);
						if (collapsed) {
							clearGroupObs(grpKey);
							if (effectiveGroupBy?.property && subPropName && grp.subGroups?.length) {
								for (const sub of grp.subGroups) {
									clearGroupObs(makeSubGroupKey(activeView.id, effectiveGroupBy.property, grp.key, subPropName, sub.subKey));
								}
							}
							grpBody.empty();
						} else {
							renderGroupContent(grpBody, grp, grpKey);
						}
					};
					sec.appendChild(grpBody);
					if (!collapsed) renderGroupContent(grpBody, grp, grpKey);
				} else {
					sec.appendChild(grpBody);
					renderItemsInto(grpBody, grp.records, grpKey);
				}
			}

			if (usePagination && totalPages > 1) {
				renderPaginationBar({
					parent: resultsHost,
					currentPage,
					totalItems: paginationTotalItems,
					pageSize,
					onPageChange: (nextPage) => {
						currentPage = nextPage;
						paintResults();
						const ws = container.closest('.bc-workspace');
						if (ws) ws.scrollTop = 0;
					},
				});
			}
		};

		const schemaTypeByKey = new Map(schema.map(d => [d.key, d.type] as const));

		const createAddonCardBuilder = (
			poolPaths: string[],
			imgProp: string,
			extraProps: string[],
		) => (rec: VaultRecord): HTMLElement => {
			const card = createDiv('bc-card');
			if (opts.isCardHighlighted?.(rec)) card.dataset.highlighted = 'true';
			card.onclick = () => opts.onOpenInspector(rec.filePath, poolPaths);

			const media = card.createDiv('bc-card-media');
			const src = imgProp ? resolveRecordCoverSrc(space, rec, spaceIndex, imgProp) : null;
			if (src) {
				const img = media.createEl('img', { attr: { alt: rec.title } });
				img.loading = 'lazy';
				img.decoding = 'async';
				img.src = src;
			} else {
				const ph = media.createDiv('bc-card-placeholder');
				createIcon(ph, 'image', 20);
			}
			if (opts.showSpaceCoverBadges) {
				renderCoverStudioOverlays(media, rec, space, spaceIndex);
			}
			opts.renderCardOverlay?.(media, rec);

			const body = card.createDiv('bc-card-body');
			body.createDiv({ text: rec.title, cls: 'bc-card-title', attr: { 'aria-label': rec.title } });

			opts.renderCardFooter?.(body, rec);

			if (extraProps.length > 0) {
				const propsEl = body.createDiv('bc-card-props');
				let addedProps = 0;
				for (const pKey of extraProps) {
					const val = FormulaEngine.getRecordValue(rec, pKey, space.formulas);
					const fmt = resolvePropertyFormat(space, pKey);
					const textVal = formatRecordCellValue(val, fmt);
					if (!textVal || textVal === '—') continue;
					const propRow = propsEl.createDiv('bc-card-prop-row');
					propRow.createSpan({ text: pKey, cls: 'bc-card-prop-k' });
					propRow.createSpan({
						text: textVal,
						cls: pKey.startsWith('formula.') ? 'bc-card-prop-v bc-mono is-formula' : 'bc-card-prop-v',
						attr: { 'aria-label': textVal },
					});
					addedProps++;
				}
				if (addedProps === 0) propsEl.remove();
			}
			return card;
		};

		const renderPaginatedAddonCards = (
			parentEl: HTMLElement,
			items: VaultRecord[],
			view: SavedBaseView,
			poolPaths: string[],
		) => {
			const imgProp = view.imageProperty ?? space.roles.coverImage ?? '';
			const extraProps = (view.visibleProperties ?? []).filter(k => k && k !== imgProp);
			const buildCard = createAddonCardBuilder(poolPaths, imgProp, extraProps);

			const grid = parentEl.createDiv('bc-cards-grid');
			const frag = createFragment();
			for (let i = 0; i < items.length; i++) {
				frag.appendChild(buildCard(items[i]));
			}
			grid.appendChild(frag);
		};

		const renderAddonTable = (
			parentEl: HTMLElement,
			items: VaultRecord[],
			view: SavedBaseView,
			poolPaths: string[],
			regObs: (obs: { disconnect(): void }) => void,
			isPaginated: boolean,
		) => {
			const extraCols = opts.extraTableColumns ?? [];
			const visibleProps = (view.visibleProperties ?? []).filter(Boolean);

			const tracks: string[] = ['minmax(220px, 1.8fr)'];
			let minWidthPx = 220;
			for (const c of extraCols) {
				const minPx = c.numeric ? 96 : 136;
				tracks.push(c.numeric ? 'minmax(96px, 0.75fr)' : 'minmax(136px, 1fr)');
				minWidthPx += minPx;
			}
			for (const p of visibleProps) {
				const pType = schemaTypeByKey.get(p);
				if (pType === 'boolean') {
					tracks.push('minmax(92px, 0.55fr)');
					minWidthPx += 92;
				} else if (pType === 'number') {
					tracks.push('minmax(112px, 0.7fr)');
					minWidthPx += 112;
				} else if (pType === 'date') {
					tracks.push('minmax(128px, 0.8fr)');
					minWidthPx += 128;
				} else if (pType === 'list') {
					tracks.push('minmax(190px, 1.25fr)');
					minWidthPx += 190;
				} else {
					tracks.push('minmax(148px, 1fr)');
					minWidthPx += 148;
				}
			}
			const gridTemplate = tracks.join(' ');

			const shell = parentEl.createDiv('bc-bt-shell');
			const scrollWrap = shell.createDiv('bc-bt-scroll bc-scroll');
			const inner = scrollWrap.createDiv('bc-bt-inner');

			const applyGridVars = () => {
				inner.style.setProperty('--bc-bt-grid', gridTemplate);
				inner.style.setProperty('--bc-bt-min-w', `${minWidthPx}px`);
				const avail = shell.clientWidth;
				scrollWrap.classList.toggle('has-x-scroll', avail > 0 && minWidthPx > avail + 2);
			};
			applyGridVars();

			const headRow = inner.createDiv('bc-bt-head');
			headRow.setAttribute('role', 'row');
			const addHeaderCell = (label: string, numeric?: boolean) => {
				const th = headRow.createDiv('bc-bt-th');
				th.setAttribute('role', 'columnheader');
				const box = th.createDiv(`bc-bt-th-static${numeric ? ' bc-num' : ''}`);
				box.createSpan({ text: label, cls: 'bc-bt-th-label' });
			};
			addHeaderCell(t('wb_title'));
			for (const c of extraCols) addHeaderCell(c.label, c.numeric);
			for (const p of visibleProps) addHeaderCell(p);

			const bodyHost = inner.createDiv('bc-bt-body');

			const buildTableRow = (rec: VaultRecord): HTMLElement => {
				const row = createDiv('bc-bt-row');
				row.setAttribute('role', 'row');
				if (opts.isCardHighlighted?.(rec)) row.dataset.highlighted = 'true';
				row.onclick = () => opts.onOpenInspector(rec.filePath, poolPaths);

				const titleCell = row.createDiv('bc-bt-cell is-title');
				titleCell.setAttribute('role', 'cell');
				titleCell.createSpan({ text: rec.title, cls: 'bc-bt-title-txt', attr: { 'aria-label': rec.title } });

				for (const c of extraCols) {
					const cell = row.createDiv(`bc-bt-cell bc-mono${c.numeric ? ' bc-num is-tabular' : ''}`);
					cell.setAttribute('role', 'cell');
					c.render(cell, rec);
				}

				for (const p of visibleProps) {
					const pType = schemaTypeByKey.get(p);
					const isTab = pType === 'number' || pType === 'date' || p.startsWith('formula.');
					const cell = row.createDiv(`bc-bt-cell bc-mono${isTab ? ' is-tabular' : ''}`);
					cell.setAttribute('role', 'cell');
					const raw = FormulaEngine.getRecordValue(rec, p, space.formulas);
					const fmt = resolvePropertyFormat(space, p);
					const formatted = formatRecordCellValue(raw, fmt);
					if (formatted && formatted !== '—') {
						cell.createSpan({
							text: formatted,
							cls: p.startsWith('formula.') ? 'bc-bt-val is-formula' : 'bc-bt-val',
							attr: { 'aria-label': formatted },
						});
					}
				}

				return row;
			};

			if (isPaginated) {
				const frag = createFragment();
				for (let i = 0; i < items.length; i++) {
					frag.appendChild(buildTableRow(items[i]));
				}
				bodyHost.appendChild(frag);
				if (typeof win.ResizeObserver === 'function') {
					const ro = new win.ResizeObserver(() => applyGridVars());
					ro.observe(shell);
					regObs(ro);
				}
				return;
			}

			const virt = createVirtualList({
				parent: bodyHost,
				overscanBefore: 360,
				overscanAfter: 620,
				stageClass: 'bc-bt-virt-stage',
				rows: items.map((rec, i) => ({
					key: `atr:${i}:${rec.filePath}`,
					estimatedHeight: 34,
					heightGroup: 'addon-tr',
					render: () => buildTableRow(rec),
				})),
			});
			regObs(observeVirtualKeepAlive(shell, virt, applyGridVars));
		};

		// Right Toolbar: Addon Actions + Curio Native Sort / Group / Filter / Properties / Search
		if (opts.renderToolbarActions) {
			opts.renderToolbarActions(right, paintResults);
		}

		const collapseAllGroups = () => {
			if (!effectiveGroupBy?.property) return;
			if (virtualController) {
				virtualController.collapseAll();
				return;
			}
			const prop = effectiveGroupBy.property;
			for (const g of latestGroups) {
				collapsedGroups.add(makePrimaryGroupKey(activeView.id, prop, g.key));
			}
			paintResults();
		};

		const expandAllGroups = () => {
			if (!effectiveGroupBy?.property) return;
			if (virtualController) {
				virtualController.expandAll();
				return;
			}
			const prop = effectiveGroupBy.property;
			const subProp = effectiveGroupBy.subProperty?.trim();
			for (const g of latestGroups) {
				collapsedGroups.delete(makePrimaryGroupKey(activeView.id, prop, g.key));
				if (subProp && g.subGroups?.length) {
					for (const sub of g.subGroups) {
						collapsedGroups.delete(makeSubGroupKey(activeView.id, prop, g.key, subProp, sub.subKey));
					}
				}
			}
			paintResults();
		};

		renderSortPopoverButton(right, activeView, schema, saveAndRedraw);
		renderGroupPopoverButton(right, activeView, schema, async () => {
			allowGroupDuringDrill = true;
			await saveAndRedraw();
		}, hasTransientFilter && !allowGroupDuringDrill, {
			onCollapseAll: collapseAllGroups,
			onExpandAll: expandAllGroups,
		});
		renderFilterPopoverButton(right, proxySpace, activeView, schema, records, saveAndRedraw, {
			hideGlobalFilters: !opts.globalFilters,
		});
		renderPropertiesPopoverButton({
			parent: right,
			studioRoot: opts.studioRoot,
			space: proxySpace,
			view: activeView,
			schema,
			sampleRecord: records[0],
			onChanged: saveAndRedraw,
		});

		paintResultsRef = paintResults;

		if (searchRowHost) {
			mountBasesSearchControl({
				toolbarRight: right,
				searchRowHost,
				initialQuery: searchQuery,
				initialOpen: searchOpen,
				onOpenChange: (open) => { searchOpen = open; },
				onQueryChange: (q) => {
					searchQuery = q;
					if (searchRaf !== null) win.cancelAnimationFrame(searchRaf);
					searchRaf = win.requestAnimationFrame(() => {
						searchRaf = null;
						paintResults();
					});
				},
			});
		}

		if (opts.mountBelowToolbar) {
			const updater = opts.mountBelowToolbar(belowToolbarHost, paintResults);
			if (typeof updater === 'function') updateBelowToolbar = updater;
		}

		paintResults();
	};

	renderAll();
	return cleanup;
}
