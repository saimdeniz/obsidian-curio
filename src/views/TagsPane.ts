import type { CurioSettings, FilterOperator, PropertyDescriptor, SpaceConfig, TagsViewMode, VaultRecord } from '../types';
import type { SpaceIndex } from '../core/SpaceIndex';
import { FormulaEngine } from '../core/FormulaEngine';
import {
	attachBatchLoader,
	closePopoverForHost,
	createEditorialDropdown,
	createEditorialSegmented,
	createIcon,
	openPropertyPickerPopover,
	renderPaginationBar,
} from '../ui/primitives';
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
	private activeObservers: IntersectionObserver[] = [];
	private searchTimer: number | null = null;
	private timerWin: Window | null = null;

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
		if (this.searchTimer !== null) {
			(this.timerWin ?? window).clearTimeout(this.searchTimer);
			this.searchTimer = null;
		}
		this.timerWin = null;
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

		const computeAvailableProps = (): string[] => {
			const explicit = space.features.tagsProperties;
			if (Array.isArray(explicit)) {
				const out: string[] = [];
				for (const raw of explicit) {
					const k = typeof raw === 'string' ? raw.trim() : '';
					if (k && !out.includes(k)) out.push(k);
				}
				return out;
			}
			return computeDefaultSpaceProps(space);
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

		// 1. Min-Count Compact Dropdown (Min: All | 2+ | 5+ | 10+ | 20+)
		const doc = container.ownerDocument;
		const win = doc.defaultView ?? window;
		createEditorialDropdown<MinCountFilter>({
			parent: subRight,
			align: 'right',
			minWidth: '104px',
			mono: true,
			value: this.minCount,
			options: [
				{ value: '0',  label: t('tags_min_all') },
				{ value: '2',  label: t('tags_min_n', { n: 2 }) },
				{ value: '5',  label: t('tags_min_n', { n: 5 }) },
				{ value: '10', label: t('tags_min_n', { n: 10 }) },
				{ value: '20', label: t('tags_min_n', { n: 20 }) },
			],
			onChange: (val) => {
				this.minCount = val;
				this.currentPage = 1;
				renderGrid();
			},
		});

		// 2. Sort Dropdown (Most Used | A → Z)
		const sortOptions: { value: TagsSortMode; label: string }[] = [
			{ value: 'count', label: t('tags_sort_count') },
			{ value: 'alpha', label: t('tags_sort_alpha') },
		];
		createEditorialDropdown({
			parent: subRight,
			align: 'right',
			minWidth: '132px',
			mono: true,
			value: this.sortMode,
			options: sortOptions,
			onChange: (val) => {
				this.sortMode = val;
				this.currentPage = 1;
				renderGrid();
			},
		});

		// 3. View Switcher (Dense Index | Visual Cards)
		createEditorialSegmented<TagsViewMode>({
			parent: subRight,
			value: getViewMode(),
			options: [
				{ value: 'dense', label: t('tags_view_dense') },
				{ value: 'cards', label: t('tags_view_cards') },
			],
			onChange: async (mode) => {
				space.features.tagsViewMode = mode;
				renderGrid();
				await this.cb.onSave(false);
			},
		});

		// 4. Live debounced search always far-right (unified 200px alignment across Collection tabs)
		const searchInput = subRight.createEl('input', {
			type: 'text',
			cls: 'bc-input bc-tags-search',
			placeholder: t('tags_filter_ph'),
			value: this.searchQuery,
		});
		searchInput.classList.add('bc-u-toolbar-search');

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

		const isPropsCustomized = (): boolean => Array.isArray(space.features.tagsProperties);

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
			chipsRow.empty();
			availableProps = computeAvailableProps();
			if (!availableProps.includes(activeProp)) {
				setActiveProp(availableProps[0] ?? '');
			}

			for (const prop of availableProps) {
				const btn = chipsRow.createEl('button', { type: 'button', cls: 'bc-tax-chip' });
				btn.dataset.active = String(prop === activeProp);
				if (prop === activeProp) btn.classList.add('is-active');
				btn.createSpan({ text: prop });
				btn.onclick = () => {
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
				nameEl.title = item.label;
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
				nameEl.title = item.label;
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
			const gridEl = gridHost.createDiv(viewMode === 'dense' ? 'bc-tags-dense-grid' : 'bc-tags-cards-grid');

			const appendSlice = (start: number, end: number) => {
				const frag = createFragment();
				for (let i = start; i < end; i++) {
					frag.appendChild(viewMode === 'dense' ? createDenseTile(filtered[i], i) : createVisualCard(filtered[i]));
				}
				gridEl.appendChild(frag);
			};

			if (usePagination) {
				const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
				if (this.currentPage > totalPages) this.currentPage = totalPages;
				if (this.currentPage < 1) this.currentPage = 1;
				const startIdx = (this.currentPage - 1) * pageSize;
				const endIdx = Math.min(filtered.length, startIdx + pageSize);
				appendSlice(startIdx, endIdx);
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
				attachBatchLoader({
					parent: gridHost,
					total: filtered.length,
					batchSize: viewMode === 'cards' ? 18 : 60,
					rootMargin: '400px',
					registerObserver: (obs) => this.activeObservers.push(obs),
					onRenderBatch: (start, end) => appendSlice(start, end),
				});
			}
		};

		searchInput.addEventListener('input', () => {
			this.searchQuery = searchInput.value;
			this.currentPage = 1;
			this.clearSearchTimer();
			this.timerWin = win;
			this.searchTimer = win.setTimeout(() => {
				this.searchTimer = null;
				this.timerWin = null;
				if (!gridHost.isConnected) return;
				renderGrid();
			}, 120);
		});
		searchInput.addEventListener('keydown', (e) => {
			if (e.key !== 'Escape' || searchInput.value.length === 0) return;
			e.preventDefault();
			e.stopPropagation();
			this.clearSearchTimer();
			searchInput.value = '';
			this.searchQuery = '';
			this.currentPage = 1;
			renderGrid();
		});

		renderChipsRow();
		recomputeAggregation();
		renderGrid();
	}

	private aggregateTags(sp: SpaceConfig, propKey: string): AggregatedTag[] {
		const { spaceIndex } = this.cb;
		const map = new Map<string, AggregatedTag>();
		const isTagMode = propKey === 'file.tags';

		const records = spaceIndex.getBaseRecords(sp);
		const coverKey = sp.roles.coverImage;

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
					resolvedCover = coverKey ? spaceIndex.resolveImageSrc(rec.fields[coverKey]) : null;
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
