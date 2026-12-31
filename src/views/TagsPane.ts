import type { CurioSettings, FilterOperator, PropertyDescriptor, SpaceConfig, TagsViewMode, VaultRecord } from '../types';
import type { SpaceIndex } from '../core/SpaceIndex';
import { FormulaEngine } from '../core/FormulaEngine';
import { countFilterRules, QueryEngine } from '../core/QueryEngine';
import { resolveRecordCoverSrc } from '../core/CoverResolver';
import { renderFilterPopoverButton } from './records/RecordsToolbarPopovers';
import { renderViewSwitcherButton, resolveCollectionViewState } from './records/RecordsViewConfig';
import {
	closePopoverForHost,
	computeCardGridColumns,
	createCompactUtilButton,
	createCompactUtilRow,
	createCompactUtilSearch,
	createIcon,
	openPropertyPickerPopover,
	renderPaginationBar,
	renderVirtualPosterGrid,
} from '../ui/primitives';
import { openPosterDisplayPopover } from '../ui/primitives/PosterDisplayPopover';
import { formatLocaleNumber, t } from '../i18n';
import { renderPageHeroBand } from '../ui/PageHeroBand';
import { getCategoryCandidateFields } from './home/HomeHelpers';

const alphaCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export type TagsSortMode = 'count' | 'alpha';
type MinCountFilter = '0' | '2' | '5' | '10' | '20';

export interface TagsPaneCallbacks {
	settings: CurioSettings;
	spaceIndex: SpaceIndex;
	onSave: (fullRefresh?: boolean) => Promise<void>;
	onOpenSettings: () => void;
	onDrillToRecords: (
		spaceId: string,
		field: string,
		value: string | null,
		isEmptyCheck?: boolean,
		operator?: FilterOperator,
	) => void;
}

interface AggregatedTag {
	key: string;
	label: string;
	drillValue: string;
	count: number;
	covers: { src: string; title: string }[];
	seenCoverSrcs: Set<string>;
}

/**
 * Editorial Shelves / Taxonomy View (Zero-Hardcoding):
 * - Single-Space mode: discovers categorical/multi-value properties + `tags` / `file.tags` + user-pinned properties
 * - Dense Index (proportional hue bars) & Visual Cards (3-cover collage)
 * - Direct 1-click drilldown straight into Library (`RecordsPane`) with zero intermediate drawer
 */
export class TagsPane {
	private activePropByScope = new Map<string, string>();
	private searchQuery = '';
	private minCount: MinCountFilter = '0';
	private sortMode: TagsSortMode = 'count';
	private aggCache = new Map<string, AggregatedTag[]>();
	private aggCacheVersion = -1;
	private currentPage = 1;
	private lastScopeKey = '';
	private activeObservers: { disconnect(): void }[] = [];
	private cancelSearch: (() => void) | null = null;

	constructor(private cb: TagsPaneCallbacks) {}

	updateCallbacks(partial: Partial<TagsPaneCallbacks>): void {
		Object.assign(this.cb, partial);
	}

	destroy(): void {
		this.clearSearchTimer();
		this.clearObservers();
		this.aggCache.clear();
		this.aggCacheVersion = -1;
	}

	private clearObservers(): void {
		for (const obs of this.activeObservers) obs.disconnect();
		this.activeObservers = [];
	}

	private clearSearchTimer(): void {
		this.cancelSearch?.();
		this.cancelSearch = null;
	}

	render(container: HTMLElement, heroRightHost?: HTMLElement): void {
		this.clearSearchTimer();
		this.clearObservers();
		const { settings, spaceIndex } = this.cb;

		if (!settings.spaces.length) {
			const empty = container.createDiv('bc-empty-state');
			empty.createDiv({ text: t('empty_spaces_title'), cls: 'bc-empty-title' });
			empty.createDiv({ text: t('empty_spaces_desc'), cls: 'bc-empty-desc' });
			const cta = empty.createEl('button', { type: 'button', text: t('empty_spaces_cta'), cls: 'bc-btn bc-btn-accent' });
			cta.onclick = () => this.cb.onOpenSettings();
			return;
		}

		const space: SpaceConfig = settings.spaces.find(s => s.id === settings.activeSpaceId) ?? settings.spaces[0];
		const scopeKey = space.id;
		if (this.lastScopeKey !== scopeKey) {
			this.lastScopeKey = scopeKey;
			this.currentPage = 1;
		}

		const singleSchema: PropertyDescriptor[] = spaceIndex.getSchema(space);
		const singleRecords: VaultRecord[] = spaceIndex.getBaseRecords(space);

		const computeDefaultSpaceProps = (sp: SpaceConfig): string[] => {
			const discovered: string[] = [];
			const seen = new Set<string>();
			const pushProp = (k: string) => {
				const clean = k.trim();
				if (!clean || seen.has(clean)) return;
				seen.add(clean);
				discovered.push(clean);
			};
			for (const key of getCategoryCandidateFields(singleSchema, sp.roles.coverImage)) {
				pushProp(key);
			}
			if (singleSchema.some(p => p.kind === 'note' && p.key === 'tags')) {
				pushProp('tags');
			}
			const hasFileTags = singleRecords.some(r => {
				const ft = r.fileFields['file.tags'];
				return Array.isArray(ft) && ft.length > 0;
			});
			if (hasFileTags) pushProp('file.tags');
			if (!discovered.length) pushProp('file.tags');
			return discovered;
		};

		const applyFieldOrder = (keys: string[]): string[] => {
			const order = space.features.tagsFieldOrder;
			if (!Array.isArray(order) || !order.length) return keys;
			const keySet = new Set(keys);
			const ordered: string[] = [];
			const seen = new Set<string>();
			for (const raw of order) {
				const k = typeof raw === 'string' ? raw.trim() : '';
				if (k && keySet.has(k) && !seen.has(k)) {
					seen.add(k);
					ordered.push(k);
				}
			}
			for (const k of keys) {
				if (!seen.has(k)) {
					seen.add(k);
					ordered.push(k);
				}
			}
			return ordered;
		};

		const computeAvailableProps = (): string[] => {
			const explicit = space.features.tagsProperties;
			if (Array.isArray(explicit)) {
				const out: string[] = [];
				for (const raw of explicit) {
					const k = typeof raw === 'string' ? raw.trim() : '';
					if (k && !out.includes(k)) out.push(k);
				}
				return applyFieldOrder(out);
			}
			return applyFieldOrder(computeDefaultSpaceProps(space));
		};

		let availableProps = computeAvailableProps();
		let activeProp = this.activePropByScope.get(scopeKey) ?? '';
		if (!activeProp || !availableProps.includes(activeProp)) {
			activeProp = availableProps[0] ?? '';
			this.activePropByScope.set(scopeKey, activeProp);
		}

		const getViewMode = (): TagsViewMode => space.features.tagsViewMode ?? 'dense';

		// ── Shell + Unified Page Hero Band (or embedded Collection Hero Right Controls) ──
		const wrap = container.createDiv('bc-tags-container');
		let metaEl: HTMLElement | null = null;
		let subRight!: HTMLElement;
		if (heroRightHost) {
			heroRightHost.empty();
			subRight = heroRightHost;
		} else {
			renderPageHeroBand({
				parent: wrap,
				title: t('nav_tags'),
				subtitle: activeProp || space.name,
				accentColor: 'var(--bc-hue-1)',
				renderRight: (r) => {
					metaEl = r.createSpan({ cls: 'bc-subbar-meta' });
				},
			});
			const subbar = wrap.createDiv('bc-subbar bc-diary-subbar');
			subRight = subbar.createDiv('bc-subbar-right bc-diary-tools');
		}

		const minCountOptions: { value: MinCountFilter; label: string }[] = [
			{ value: '0',  label: t('tags_min_all') },
			{ value: '2',  label: t('tags_min_n', { n: 2 }) },
			{ value: '5',  label: t('tags_min_n', { n: 5 }) },
			{ value: '10', label: t('tags_min_n', { n: 10 }) },
			{ value: '20', label: t('tags_min_n', { n: 20 }) },
		];
		const sortOptions: { value: TagsSortMode; label: string }[] = [
			{ value: 'count', label: t('tags_sort_count') },
			{ value: 'alpha', label: t('tags_sort_alpha') },
		];

		const utilRow = createCompactUtilRow(subRight);

		// 1. Live debounced search
		createCompactUtilSearch({
			parent: utilRow,
			placeholder: t('tags_filter_ph'),
			value: this.searchQuery,
			debounceMs: 120,
			onInput: (val) => {
				this.searchQuery = val;
				this.currentPage = 1;
				if (gridHost.isConnected) renderGrid();
			},
			registerCleanup: (fn) => {
				this.cancelSearch = fn;
			},
		});

		const { views: colViews, globalFilters: colGlobalFilters, activeView: shelvesActiveView } = resolveCollectionViewState(space, 'shelvesActiveViewId');

		// 1b. Shared Collection Views & Record Filter icon buttons
		renderViewSwitcherButton({
			parent: utilRow,
			space,
			activeView: shelvesActiveView,
			schema: singleSchema,
			views: colViews,
			hideLayoutConfig: true,
			compactIcon: true,
			popKey: `tags-view-${space.id}`,
			onSelectViewId: (id) => {
				space.features.shelvesActiveViewId = id;
				this.aggCache.clear();
				this.currentPage = 1;
			},
			onSave: async (fullRefresh) => {
				await this.cb.onSave(fullRefresh);
			},
			rerender: () => {
				container.empty();
				this.render(container, heroRightHost);
			},
		});

		renderFilterPopoverButton(
			utilRow,
			space,
			shelvesActiveView,
			singleSchema,
			singleRecords,
			async () => {
				await this.cb.onSave(false);
				this.aggCache.clear();
				this.currentPage = 1;
				recomputeAggregation();
				renderGrid();
			},
			{ globalFiltersOverride: colGlobalFilters, compactIcon: true, key: `tags-record-filter-${space.id}` },
		);

		// 2. Unified Display / Options Popover (Layout + Sort + Min Items)
		const isDisplayCustomized = (): boolean =>
			getViewMode() !== 'dense' || this.sortMode !== 'count' || this.minCount !== '0';

		const getDisplayTip = (): string => {
			const mode = getViewMode();
			return `${t('hist_display_btn')}: ${mode === 'dense' ? t('tags_view_dense') : t('tags_view_cards')}`;
		};

		const dispBtn = createCompactUtilButton({
			parent: utilRow,
			icon: 'sliders-horizontal',
			label: t('hist_display_btn'),
			tooltip: getDisplayTip(),
			active: isDisplayCustomized(),
			hasMenu: true,
			onClick: (e) => {
				e.stopPropagation();
				const syncDisp = () => {
					dispBtn.setActive(isDisplayCustomized());
					dispBtn.setTooltip(getDisplayTip());
				};
				openPosterDisplayPopover<TagsViewMode>({
					host: dispBtn.el,
					key: `tags-display-${space.id}`,
					align: 'right',
					width: '256px',
					value: { cardSize: 160, imageFit: 'cover', aspectRatio: 0.67 },
					showPosterControls: false,
					layoutMode: {
						label: t('base_layout'),
						value: getViewMode(),
						options: [
							{ value: 'dense', label: t('tags_view_dense') },
							{ value: 'cards', label: t('tags_view_cards') },
						],
						onChange: async (nextMode) => {
							space.features.tagsViewMode = nextMode;
							syncDisp();
							renderGrid();
							await this.cb.onSave(false);
						},
					},
					extraSegmented: [
						{
							label: t('base_sort'),
							value: this.sortMode,
							options: sortOptions,
							onChange: (val) => {
								this.sortMode = val as TagsSortMode;
								this.currentPage = 1;
								syncDisp();
								renderGrid();
							},
						},
					],
					extraDropdowns: [
						{
							label: t('tags_min_all'),
							value: this.minCount,
							options: minCountOptions,
							onChange: (val) => {
								this.minCount = val as MinCountFilter;
								this.currentPage = 1;
								syncDisp();
								renderGrid();
							},
						},
					],
				});
			},
		});

		// ── Secondary Row: Property Chips (+ Property Picker Popover) ──
		const chipsRow = wrap.createDiv('bc-tax-chips');
		const gridHost = wrap.createDiv();

		let aggregated: AggregatedTag[] = [];

		const recomputeAggregation = () => {
			const ver = spaceIndex.getVersion();
			if (ver !== this.aggCacheVersion) {
				this.aggCache.clear();
				this.aggCacheVersion = ver;
			}
			if (!activeProp) {
				aggregated = [];
				return;
			}
			const cacheKey = `${scopeKey}|${activeProp}`;
			const cached = this.aggCache.get(cacheKey);
			if (cached) {
				aggregated = cached;
				return;
			}
			const computed = this.aggregateTags(space, activeProp);
			this.aggCache.set(cacheKey, computed);
			aggregated = computed;
		};

		let propBtn: HTMLButtonElement | null = null;

		const setActiveProp = (prop: string) => {
			if (activeProp !== prop) {
				this.currentPage = 1;
			}
			activeProp = prop;
			this.activePropByScope.set(scopeKey, prop);
		};

		const isPropsCustomized = (): boolean =>
			Array.isArray(space.features.tagsProperties) ||
			(Array.isArray(space.features.tagsFieldOrder) && space.features.tagsFieldOrder.length > 0);

		const refreshAll = () => {
			renderChipsRow();
			recomputeAggregation();
			renderGrid();
		};

		const commitVisibleProps = async (next: string[]) => {
			space.features.tagsProperties = next;
			refreshAll();
			await this.cb.onSave(false);
		};

		const resetVisibleProps = async () => {
			space.features.tagsProperties = undefined;
			space.features.tagsFieldOrder = undefined;
			refreshAll();
			await this.cb.onSave(false);
		};

		const openPropPopover = (host: HTMLElement) => {
			const buildItems = () => {
				const visible = computeAvailableProps();
				const rank = new Map(visible.map((k, i) => [k, i] as const));
				const cands = new Map<string, string>();
				for (const p of singleSchema) {
					if (p.kind === 'note' && p.key !== space.roles.coverImage && !cands.has(p.key)) {
						cands.set(p.key, p.type);
					}
				}
				for (const fk of ['file.tags', 'file.folder']) {
					if (!cands.has(fk)) cands.set(fk, 'file');
				}
				for (const k of visible) if (!cands.has(k)) cands.set(k, '');

				return [...cands.keys()]
					.sort((a, b) => {
						const ra = rank.get(a);
						const rb = rank.get(b);
						if (ra !== undefined && rb !== undefined) return ra - rb;
						if (ra !== undefined) return -1;
						if (rb !== undefined) return 1;
						return alphaCollator.compare(a, b);
					})
					.map(key => ({ key, label: key, type: cands.get(key) || undefined }));
			};

			openPropertyPickerPopover({
				host,
				key: 'tags-pin-prop',
				title: t('tags_pin_prop').replace(/^\+\s*/, ''),
				align: 'left',
				width: '272px',
				items: buildItems,
				getSelected: computeAvailableProps,
				onToggle: async (key, checked) => {
					const cur = computeAvailableProps();
					const next = checked
						? (cur.includes(key) ? cur : [...cur, key])
						: cur.filter(k => k !== key);
					if (checked) {
						setActiveProp(key);
					} else if (activeProp === key) {
						setActiveProp(next[0] ?? '');
					}
					await commitVisibleProps(next);
				},
				onReset: resetVisibleProps,
				isResetDisabled: () => !isPropsCustomized(),
			});
		};

		const renderChipsRow = () => {
			const prevScrollLeft = chipsRow.scrollLeft;
			chipsRow.empty();
			availableProps = computeAvailableProps();
			if (!availableProps.includes(activeProp)) {
				setActiveProp(availableProps[0] ?? '');
			}

			let draggedProp: string | null = null;
			let suppressClickUntil = 0;

			const clearDropIndicators = () => {
				chipsRow.querySelectorAll('.is-drop-before, .is-drop-after').forEach((node) => {
					node.classList.remove('is-drop-before', 'is-drop-after');
				});
			};

			const applyReorder = (srcProp: string, targetProp: string, insertAfter: boolean) => {
				if (!srcProp || !targetProp || srcProp === targetProp) return;
				const current = computeAvailableProps();
				const fromIdx = current.indexOf(srcProp);
				const targetIdx = current.indexOf(targetProp);
				if (fromIdx < 0 || targetIdx < 0) return;

				const next = current.filter((k) => k !== srcProp);
				const baseIdx = next.indexOf(targetProp);
				if (baseIdx < 0) return;
				const insertIdx = insertAfter ? baseIdx + 1 : baseIdx;
				next.splice(insertIdx, 0, srcProp);

				if (next.length === current.length && next.every((k, i) => k === current[i])) return;

				space.features.tagsFieldOrder = next;
				if (Array.isArray(space.features.tagsProperties)) {
					space.features.tagsProperties = [...next];
				}
				renderChipsRow();
				void this.cb.onSave?.(false);
			};

			for (const prop of availableProps) {
				const btn = chipsRow.createEl('button', { type: 'button', cls: 'bc-tax-chip is-draggable' });
				btn.draggable = true;
				btn.dataset.prop = prop;
				btn.dataset.active = String(prop === activeProp);
				if (prop === activeProp) btn.classList.add('is-active');
				btn.createSpan({ text: prop });

				btn.addEventListener('dragstart', (e: DragEvent) => {
					draggedProp = prop;
					btn.classList.add('is-dragging');
					if (e.dataTransfer) {
						e.dataTransfer.effectAllowed = 'move';
						e.dataTransfer.setData('text/plain', prop);
					}
				});

				btn.addEventListener('dragover', (e: DragEvent) => {
					const src = draggedProp;
					if (!src || src === prop) return;
					e.preventDefault();
					if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
					const rect = btn.getBoundingClientRect();
					const isAfter = e.clientX >= rect.left + rect.width / 2;
					clearDropIndicators();
					btn.classList.add(isAfter ? 'is-drop-after' : 'is-drop-before');
				});

				btn.addEventListener('dragleave', (e: DragEvent) => {
					const rel = e.relatedTarget as Node | null;
					if (rel && btn.contains(rel)) return;
					btn.classList.remove('is-drop-before', 'is-drop-after');
				});

				btn.addEventListener('drop', (e: DragEvent) => {
					const src = draggedProp || e.dataTransfer?.getData('text/plain') || null;
					if (!src || src === prop) {
						clearDropIndicators();
						return;
					}
					e.preventDefault();
					const rect = btn.getBoundingClientRect();
					const isAfter = e.clientX >= rect.left + rect.width / 2;
					clearDropIndicators();
					draggedProp = null;
					suppressClickUntil = Date.now() + 250;
					applyReorder(src, prop, isAfter);
				});

				btn.addEventListener('dragend', () => {
					draggedProp = null;
					suppressClickUntil = Date.now() + 250;
					btn.classList.remove('is-dragging');
					clearDropIndicators();
				});

				btn.onclick = () => {
					if (Date.now() < suppressClickUntil) return;
					if (activeProp === prop) return;
					setActiveProp(prop);
					renderChipsRow();
					recomputeAggregation();
					renderGrid();
				};
			}

			// Persistent `+ Property` button (kept alive across re-renders so its popover stays anchored)
			if (!propBtn) {
				const b = chipsRow.createEl('button', { type: 'button', cls: 'bc-tax-chip' });
				b.createSpan({ text: t('tags_pin_prop') });
				b.onclick = (e) => {
					e.stopPropagation();
					if (closePopoverForHost(b, 'tags-pin-prop')) return;
					openPropPopover(b);
				};
				propBtn = b;
			} else {
				chipsRow.appendChild(propBtn);
			}

			chipsRow.scrollLeft = prevScrollLeft;
		};

		const drillTag = (item: AggregatedTag) => {
			const drillField = activeProp;
			const drillValue = drillField === 'tags' && item.drillValue.startsWith('#')
				? item.drillValue.slice(1)
				: item.drillValue;

			this.cb.onDrillToRecords(space.id, drillField, drillValue, false, 'contains');
		};

		const scrollToTop = () => {
			const scrollRoot = wrap.closest<HTMLElement>('.bc-workspace');
			if (scrollRoot) scrollRoot.scrollTop = 0;
		};

		const renderGrid = () => {
			this.clearObservers();
			gridHost.empty();
			const q = this.searchQuery.trim().toLowerCase();
			const minN = Number(this.minCount) || 0;

			const filtered = aggregated.filter(item => {
				if (item.count < minN) return false;
				if (q && !item.label.toLowerCase().includes(q)) return false;
				return true;
			});

			if (this.sortMode === 'count') {
				filtered.sort((a, b) => b.count - a.count || alphaCollator.compare(a.label, b.label));
			} else {
				filtered.sort((a, b) => alphaCollator.compare(a.label, b.label));
			}

			if (!activeProp) {
				// Every property chip was toggled OFF: clean empty prompt with a one-click restore
				metaEl?.setText('');
				const emptyEl = gridHost.createDiv('bc-empty-state');
				emptyEl.createDiv({ text: t('tags_empty'), cls: 'bc-empty-desc' });
				const restore = emptyEl.createEl('button', { type: 'button', text: t('hdr_reset'), cls: 'bc-btn bc-btn-ghost bc-mono' });
				restore.onclick = () => { void resetVisibleProps(); };
				return;
			}

			metaEl?.setText(t('tags_values_meta', { prop: activeProp, count: formatLocaleNumber(filtered.length) }));

			if (!filtered.length) {
				gridHost.createDiv('bc-empty-state').createDiv({ text: t('tags_empty'), cls: 'bc-empty-desc' });
				return;
			}

			let maxCount = 1;
			for (let i = 0; i < filtered.length; i++) {
				if (filtered[i].count > maxCount) maxCount = filtered[i].count;
			}
			const viewMode = getViewMode();

			const getPrimaryHueCss = (_item: AggregatedTag, idx: number): string =>
				`var(--bc-hue-${(idx % 6) + 1})`;

			const createDenseTile = (item: AggregatedTag, idx: number): HTMLButtonElement => {
				const tile = createEl('button');
				tile.type = 'button';
				tile.className = 'bc-tag-tile';
				tile.onclick = () => drillTag(item);

				const leftEl = createDiv();
				leftEl.className = 'bc-tag-tile-left';

				const nameEl = createSpan();
				nameEl.className = 'bc-tag-name';
				nameEl.textContent = item.label;
				nameEl.setAttribute('aria-label', item.label);
				leftEl.appendChild(nameEl);
				tile.appendChild(leftEl);

				const rightEl = createDiv();
				rightEl.className = 'bc-tag-tile-right';

				const cntEl = createSpan();
				cntEl.className = 'bc-tag-count bc-mono';
				cntEl.textContent = formatLocaleNumber(item.count);
				rightEl.appendChild(cntEl);
				tile.appendChild(rightEl);

				const bar = createDiv();
				bar.className = 'bc-tag-bar';
				const pct = Math.max(4, Math.round((item.count / maxCount) * 100));
				bar.style.width = `${pct}%`;
				bar.style.setProperty('--bc-tag-hue', getPrimaryHueCss(item, idx));
				tile.appendChild(bar);

				return tile;
			};

			const createVisualCard = (item: AggregatedTag): HTMLButtonElement => {
				const card = createEl('button');
				card.type = 'button';
				card.className = 'bc-tag-card';
				card.onclick = () => drillTag(item);

				const collage = createDiv();
				const coverCount = item.covers.length;
				collage.className = `bc-tag-collage${coverCount === 1 ? ' count-1' : coverCount === 2 ? ' count-2' : ''}`;
				if (coverCount > 0) {
					for (const cov of item.covers) {
						const slot = createDiv();
						slot.className = 'bc-tag-collage-slot';
						const img = createEl('img');
						img.loading = 'lazy';
						img.decoding = 'async';
						img.alt = cov.title;
						img.src = cov.src;
						slot.appendChild(img);
						collage.appendChild(slot);
					}
				} else {
					const emptyCollage = createDiv();
					emptyCollage.className = 'bc-tag-collage-empty';
					createIcon(emptyCollage, 'layers', 22);
					collage.appendChild(emptyCollage);
				}
				card.appendChild(collage);

				const body = createDiv();
				body.className = 'bc-tag-card-body';

				const topRow = createDiv();
				topRow.className = 'bc-tag-card-top';
				const nameEl = createSpan();
				nameEl.className = 'bc-tag-name';
				nameEl.textContent = item.label;
				nameEl.setAttribute('aria-label', item.label);
				topRow.appendChild(nameEl);
				body.appendChild(topRow);

				const metaRow = createDiv();
				metaRow.className = 'bc-tag-card-meta';
				const cntSpan = createSpan();
				cntSpan.textContent = t('results_count', { count: item.count });
				metaRow.appendChild(cntSpan);
				body.appendChild(metaRow);

				card.appendChild(body);
				return card;
			};

			const usePagination = settings.listNavigationMode === 'pagination';
			const pageSize = Math.max(1, settings.listPageSize ?? 48);

			if (usePagination) {
				const gridEl = gridHost.createDiv(viewMode === 'dense' ? 'bc-tags-dense-grid' : 'bc-tags-cards-grid');
				const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
				if (this.currentPage > totalPages) this.currentPage = totalPages;
				if (this.currentPage < 1) this.currentPage = 1;
				const startIdx = (this.currentPage - 1) * pageSize;
				const endIdx = Math.min(filtered.length, startIdx + pageSize);
				const frag = createFragment();
				for (let i = startIdx; i < endIdx; i++) {
					frag.appendChild(viewMode === 'dense' ? createDenseTile(filtered[i], i) : createVisualCard(filtered[i]));
				}
				gridEl.appendChild(frag);
				renderPaginationBar({
					parent: gridHost,
					currentPage: this.currentPage,
					totalItems: filtered.length,
					pageSize,
					onPageChange: (p) => {
						this.currentPage = p;
						renderGrid();
						scrollToTop();
					},
				});
			} else {
				const resolveShelfGap = (w: number): number => {
					const studio = gridHost.closest<HTMLElement>('.curio-studio');
					const isMobile = studio?.dataset.uiMode ? studio.dataset.uiMode === 'mobile' : w <= 640;
					return isMobile ? 10 : 16;
				};
				renderVirtualPosterGrid({
					parent: gridHost,
					items: filtered,
					gapPx: resolveShelfGap,
					getColumns: viewMode === 'dense'
						? (w) => {
							const gap = resolveShelfGap(w);
							return w <= 580
								? computeCardGridColumns(w, 156, gap)
								: Math.max(3, computeCardGridColumns(w, 210, gap));
						}
						: (w) => {
							const gap = resolveShelfGap(w);
							if (w < 460) return 1;
							if (w <= 640) return computeCardGridColumns(w, 210, gap);
							return computeCardGridColumns(w, 230, gap);
						},
					estimateRowHeight: (w) => (viewMode === 'dense' ? 46 : 184) + resolveShelfGap(w),
					heightGroup: viewMode === 'dense' ? 'tag-dense-row' : 'poster-row',
					getItemKey: (item) => item.key,
					renderItem: (item, i) => (viewMode === 'dense' ? createDenseTile(item, i) : createVisualCard(item)),
					registerObserver: (obs) => this.activeObservers.push(obs),
				});
			}
		};

		renderChipsRow();
		recomputeAggregation();
		renderGrid();
	}

	private aggregateTags(sp: SpaceConfig, propKey: string): AggregatedTag[] {
		const { spaceIndex } = this.cb;
		const map = new Map<string, AggregatedTag>();
		const isTagMode = propKey === 'file.tags';

		const rawRecords = spaceIndex.getBaseRecords(sp);
		const { globalFilters: colGlobalFilters, activeView: shelvesActiveView } = resolveCollectionViewState(sp, 'shelvesActiveViewId');
		const hasFilter = (countFilterRules(colGlobalFilters) + countFilterRules(shelvesActiveView.filters)) > 0;
		const records = hasFilter
			? QueryEngine.filterRecords(rawRecords, {
				globalFilters: colGlobalFilters,
				viewFilters: shelvesActiveView.filters,
				formulas: sp.formulas,
			})
			: rawRecords;

		for (const rec of records) {
			const rawVal = FormulaEngine.getRecordValue(rec, propKey, sp.formulas);
			if (rawVal === undefined || rawVal === null || rawVal === '') continue;
			const arr = Array.isArray(rawVal) ? rawVal : [rawVal];
			const values: { label: string; drillValue: string }[] = [];
			for (const item of arr) {
				if (item === undefined || item === null) continue;
				const s = String(item).trim();
				if (!s) continue;
				const normalized = isTagMode ? (s.startsWith('#') ? s : `#${s}`) : s;
				values.push({ label: normalized, drillValue: normalized });
			}

			if (!values.length) continue;

			let resolvedCover: string | null | undefined;
			const getCover = (): string | null => {
				if (resolvedCover === undefined) {
					resolvedCover = resolveRecordCoverSrc(sp, rec, spaceIndex);
				}
				return resolvedCover;
			};

			const seenInRecord = new Set<string>();
			for (const val of values) {
				const key = val.label.replace(/^#+/, '').toLowerCase();
				if (!key || seenInRecord.has(key)) continue;
				seenInRecord.add(key);

				let entry = map.get(key);
				if (!entry) {
					entry = {
						key,
						label: val.label,
						drillValue: val.drillValue,
						count: 0,
						covers: [],
						seenCoverSrcs: new Set<string>(),
					};
					map.set(key, entry);
				}

				entry.count++;
				if (entry.covers.length < 3) {
					const src = getCover();
					if (src && !entry.seenCoverSrcs.has(src)) {
						entry.seenCoverSrcs.add(src);
						entry.covers.push({ src, title: rec.title });
					}
				}
			}
		}

		return Array.from(map.values());
	}
}
