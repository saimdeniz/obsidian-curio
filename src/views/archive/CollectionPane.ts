import { TFile, type App } from 'obsidian';
import type { CurioSettings, SpaceConfig, VaultRecord } from '../../types';
import type { SpaceIndex } from '../../core/SpaceIndex';
import { FormulaEngine } from '../../core/FormulaEngine';
import { countFilterRules, QueryEngine } from '../../core/QueryEngine';
import { resolveRecordCoverSrc } from '../../core/CoverResolver';
import { renderFilterPopoverButton } from '../records/RecordsToolbarPopovers';
import { renderViewSwitcherButton, resolveCollectionViewState } from '../records/RecordsViewConfig';
import { extractDate, formatDateUTC } from '../../core/DateUtils';
import { extractRecordRating, getSpaceRatingConfig } from '../../core/RatingUtils';
import { isRecordFavorite } from '../../core/FavoritesUtils';
import {
	hasBodyContentInCache,
	hasHeadingContentInCache,
	readSingleNoteContent,
} from '../../core/NotesExtractor';
import { renderArchivePosterCard } from '../../ui/ArchivePosterCard';
import { renderPageHeroBand } from '../../ui/PageHeroBand';
import {
	createCompactUtilRow,
	createCompactUtilSearch,
	createIcon,
	renderPaginationBar,
	renderVirtualPosterGrid,
} from '../../ui/primitives';
import { formatLocaleNumber, t } from '../../i18n';
import type { CurioActiveSelectionSource } from '../../core/ExtensionRegistry';
import type { RatingsPane } from './RatingsPane';
import type { ListsPane } from './ListsPane';
import type { NotesPane } from '../NotesPane';
import type { TagsPane } from '../TagsPane';

export type CollectionSubTab = 'summary' | 'favorites' | 'ratings' | 'lists' | 'notes' | 'shelves';

export interface CollectionPaneCallbacks {
	app: App;
	settings: CurioSettings;
	spaceIndex: SpaceIndex;
	ratingsPane: RatingsPane;
	listsPane: ListsPane;
	notesPane: NotesPane;
	tagsPane: TagsPane;
	onSave?: (fullRefresh?: boolean) => Promise<void>;
	onOpenInspector: (space: SpaceConfig, records: VaultRecord[], filePath: string) => void;
	onSubNavChanged?: () => void;
}

function stripMarkdownPreview(md: string): string {
	return md
		.replace(/```[\s\S]*?```/g, ' ')
		.replace(/`([^`]+)`/g, '$1')
		.replace(/!\[\[[^\]]+\]\]/g, '')
		.replace(/\[\[(?:[^\]|]+\|)?([^\]]+)\]\]/g, '$1')
		.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
		.replace(/^#{1,6}\s+/gm, '')
		.replace(/^[-*+]\s+/gm, '')
		.replace(/[*_~>]/g, '')
		.replace(/\s+/g, ' ')
		.trim();
}

function findNoteCandidatesFast(app: App, space: SpaceConfig, records: VaultRecord[]): { rec: VaultRecord; file: TFile; sortMs: number }[] {
	const mode = space.features.notesSourceMode ?? 'heading';
	const propKey = (space.features.notesProperty ?? '').trim();
	const headings = Array.from(new Set(
		[space.features.notesHeading || 'Notes', ...(space.features.notesHeadings ?? [])]
			.map(h => h.trim())
			.filter(Boolean),
	));
	const dateKey = space.features.diaryEndDate || space.roles.primaryDate;
	const out: { rec: VaultRecord; file: TFile; sortMs: number }[] = [];

	for (const rec of records) {
		const af = app.vault.getAbstractFileByPath(rec.filePath);
		if (!(af instanceof TFile)) continue;
		let hasNote = false;
		if (mode === 'property') {
			if (propKey) {
				const raw = rec.fields[propKey];
				hasNote = typeof raw === 'string'
					? raw.trim().length > 0
					: Array.isArray(raw)
						? raw.length > 0
						: raw !== null && raw !== undefined && raw !== '';
			}
		} else {
			const fc = app.metadataCache.getFileCache(af);
			if (mode === 'body') hasNote = hasBodyContentInCache(fc);
			else hasNote = headings.some(h => hasHeadingContentInCache(fc, h, af.stat.size));
		}
		if (!hasNote) continue;
		const d = dateKey ? extractDate(FormulaEngine.getRecordValue(rec, dateKey, space.formulas)) : null;
		out.push({ rec, file: af, sortMs: d ? d.getTime() : af.stat.mtime });
	}
	out.sort((a, b) => b.sortMs - a.sortMs || a.rec.title.localeCompare(b.rec.title));
	return out;
}

/**
 * WeTrakr-Inspired Collection Hub (`Summary · Favorites · Ratings · Notes · Shelves`):
 * Keeps the main Profile sub-nav bar clean & breathable while organizing Favorites, Ratings,
 * Notes, and Shelves behind a crisp colored sub-pill bar with zero duplicated engines.
 */
export class CollectionPane {
	private activeSub: CollectionSubTab = 'summary';
	private pendingSubOverride = false;
	private favSearch = '';
	private favPage = 1;
	private pillBarScrollLeft = 0;
	private lastSpaceId = '';
	private lastFavRecords: { spaceId: string; records: VaultRecord[] } | null = null;
	private observers: { disconnect(): void }[] = [];
	private resizeObserver: ResizeObserver | null = null;
	private cancelSearch: (() => void) | null = null;
	private summaryNoteToken = 0;
	private noteCandCacheKey = '';
	private noteCandCache: { rec: VaultRecord; file: TFile; sortMs: number }[] = [];

	constructor(private cb: CollectionPaneCallbacks) {}

	public updateCallbacks(partial: Partial<CollectionPaneCallbacks>): void {
		Object.assign(this.cb, partial);
	}

	public destroy(): void {
		this.clearOwnResources();
		this.cb.ratingsPane.destroy();
		this.cb.listsPane.destroy();
		this.cb.notesPane.destroy();
		this.cb.tagsPane.destroy();
	}

	private clearOwnResources(): void {
		this.summaryNoteToken++;
		for (const obs of this.observers) obs.disconnect();
		this.observers = [];
		if (this.resizeObserver) {
			this.resizeObserver.disconnect();
			this.resizeObserver = null;
		}
		if (this.cancelSearch) {
			this.cancelSearch();
			this.cancelSearch = null;
		}
	}

	public getSubTab(): CollectionSubTab {
		return this.activeSub;
	}

	public setSubTab(sub: CollectionSubTab): void {
		this.activeSub = sub;
		this.pendingSubOverride = true;
	}

	public getActiveSelection(space: SpaceConfig): { records: VaultRecord[]; label: string; source: CurioActiveSelectionSource } | null {
		if (this.activeSub === 'favorites') {
			if (!this.lastFavRecords || this.lastFavRecords.spaceId !== space.id) return null;
			const q = this.favSearch.trim();
			return {
				records: this.lastFavRecords.records,
				label: q ? `${space.name} · ${t('prof_favorites')} ("${q}")` : `${space.name} · ${t('prof_favorites')}`,
				source: 'favorites',
			};
		}
		if (this.activeSub === 'ratings') {
			return this.cb.ratingsPane.getActiveSelection(space);
		}
		if (this.activeSub === 'lists') {
			return this.cb.listsPane.getActiveSelection(space);
		}
		if (this.activeSub === 'notes') {
			return this.cb.notesPane.getActiveSelection(space);
		}
		return null;
	}

	public render(container: HTMLElement): void {
		this.clearOwnResources();
		const { settings, spaceIndex } = this.cb;
		const space = settings.spaces.find(s => s.id === settings.activeSpaceId);
		if (!space) return;

		if (this.lastSpaceId !== space.id) {
			this.lastSpaceId = space.id;
			if (!this.pendingSubOverride) {
				this.activeSub = 'summary';
			}
			this.favSearch = '';
			this.favPage = 1;
			this.pillBarScrollLeft = 0;
		}
		this.pendingSubOverride = false;

		const records = spaceIndex.getBaseRecords(space);
		const coverKey = space.roles.coverImage;
		const { scale: ratingScale } = getSpaceRatingConfig(space);
		const showRatings = space.features.ratingsEnabled !== false;
		const showLists = space.features.listsEnabled !== false;
		const showNotes = Boolean(space.features.notesEnabled);
		const showShelves = space.features.tagsEnabled !== false;

		const tabs: { id: CollectionSubTab; label: string; icon: string; color: string; visible: boolean }[] = [
			{ id: 'summary',   label: t('col_summary'),    icon: 'layout-grid', color: 'var(--bc-hue-1)', visible: true },
			{ id: 'favorites', label: t('prof_favorites'), icon: 'heart',       color: 'var(--bc-hue-5)', visible: true },
			{ id: 'ratings',   label: t('nav_ratings'),    icon: 'star',        color: 'var(--bc-hue-2)', visible: showRatings },
			{ id: 'lists',     label: t('nav_lists'),      icon: 'list-checks', color: 'var(--bc-hue-1)', visible: showLists },
			{ id: 'notes',     label: t('nav_notes'),      icon: 'file-text',   color: 'var(--bc-hue-3)', visible: showNotes },
			{ id: 'shelves',   label: t('nav_tags'),       icon: 'layers',      color: 'var(--bc-hue-4)', visible: showShelves },
		];

		if (!tabs.some(tb => tb.id === this.activeSub && tb.visible)) {
			this.activeSub = 'summary';
		}

		const isMobile = container.closest<HTMLElement>('.curio-studio')?.dataset.uiMode === 'mobile';
		const wrap = container.createDiv('bc-arch-page bc-col-page');

		const activeMeta = tabs.find(tb => tb.id === this.activeSub) ?? tabs[0];
		const subDescMap: Record<CollectionSubTab, string> = {
			summary:   t('col_summary_sub'),
			favorites: t('col_favs_sub'),
			ratings:   t('col_ratings_sub'),
			lists:     t('lst_sub'),
			notes:     t('set_enable_notes_desc'),
			shelves:   t('set_enable_tags_desc'),
		};

		let heroRightEl!: HTMLElement;
		renderPageHeroBand({
			parent: wrap,
			title: this.activeSub === 'summary' ? t('nav_collection') : activeMeta.label,
			subtitle: subDescMap[this.activeSub],
			accentColor: activeMeta.color,
			renderRight: (r) => { heroRightEl = r; },
		});

		// Full-Bleed Colored Sub-Pill Bar directly below the unified Hero Band
		const pillBar = wrap.createDiv('bc-sub-pill-bar bc-col-pills-below');
		const switchSub = (next: CollectionSubTab) => {
			if (this.activeSub === next) return;
			this.destroy();
			this.activeSub = next;
			this.cb.onSubNavChanged?.();
			container.empty();
			this.render(container);
		};

		let activePillBtn: HTMLButtonElement | null = null;
		for (const tb of tabs) {
			if (!tb.visible) continue;
			const btn = pillBar.createEl('button', { type: 'button', cls: 'bc-sub-pill' });
			const isActive = tb.id === this.activeSub;
			btn.dataset.active = String(isActive);
			btn.style.setProperty('--bc-pill-c', tb.color);
			createIcon(btn, tb.icon, 13);
			btn.createSpan({ text: tb.label });
			btn.onclick = () => switchSub(tb.id);
			if (isActive) activePillBtn = btn;
		}

		pillBar.addEventListener('scroll', () => {
			this.pillBarScrollLeft = pillBar.scrollLeft;
		}, { passive: true });

		if (isMobile) {
			const win = container.ownerDocument.defaultView ?? window;
			win.requestAnimationFrame(() => {
				if (!pillBar.isConnected) return;
				pillBar.scrollLeft = this.pillBarScrollLeft;
				if (activePillBtn && activePillBtn.isConnected) {
					const barRect = pillBar.getBoundingClientRect();
					const btnRect = activePillBtn.getBoundingClientRect();
					if (btnRect.left < barRect.left) {
						pillBar.scrollLeft -= (barRect.left - btnRect.left) + 12;
					} else if (btnRect.right > barRect.right) {
						pillBar.scrollLeft += (btnRect.right - barRect.right) + 12;
					}
					this.pillBarScrollLeft = pillBar.scrollLeft;
				}
			});
		}

		const bodyHost = wrap.createDiv('bc-col-body');

		if (this.activeSub === 'ratings') {
			bodyHost.addClass('bc-col-embedded');
			this.cb.ratingsPane.render(bodyHost, heroRightEl);
			return;
		}
		if (this.activeSub === 'lists') {
			bodyHost.addClass('bc-col-embedded');
			this.cb.listsPane.render(bodyHost, heroRightEl);
			return;
		}
		if (this.activeSub === 'notes') {
			bodyHost.addClass('bc-col-embedded');
			this.cb.notesPane.render(bodyHost, heroRightEl);
			return;
		}
		if (this.activeSub === 'shelves') {
			bodyHost.addClass('bc-col-embedded');
			this.cb.tagsPane.render(bodyHost, heroRightEl);
			return;
		}

		// Collect Favorites & Ratings once for Summary / Favorites views
		const favRecords: VaultRecord[] = [];
		const ratedRecords: { rec: VaultRecord; stars: number; raw: number }[] = [];
		let rawSum = 0;

		for (const rec of records) {
			if (isRecordFavorite(space, rec)) favRecords.push(rec);
			const r = extractRecordRating(rec, space);
			if (r) {
				rawSum += r.raw;
				ratedRecords.push({ rec, stars: r.stars, raw: r.raw });
			}
		}
		ratedRecords.sort((a, b) => b.stars - a.stars || a.rec.title.localeCompare(b.rec.title));

		const renderPoster = (rec: VaultRecord, pool: VaultRecord[], rating?: { stars: number; raw: number }): HTMLElement =>
			renderArchivePosterCard({
				rec,
				space,
				spaceIndex,
				coverKey,
				rating: rating ? { raw: rating.raw, scale: ratingScale } : null,
				onOpen: () => this.cb.onOpenInspector(space, pool, rec.filePath),
			});

		if (this.activeSub === 'favorites') {
			const favSchema = spaceIndex.getSchema(space);
			const { views: colViews, globalFilters: colGlobalFilters, activeView: favActiveView } = resolveCollectionViewState(space, 'favoritesActiveViewId');
			const utilRow = createCompactUtilRow(heroRightEl);
			createCompactUtilSearch({
				parent: utilRow,
				placeholder: t('base_search'),
				value: this.favSearch,
				debounceMs: 0,
				onInput: (val) => {
					this.favSearch = val;
					this.favPage = 1;
					paintFavGrid();
				},
				registerCleanup: (fn) => {
					this.cancelSearch = fn;
				},
			});

			renderViewSwitcherButton({
				parent: utilRow,
				space,
				activeView: favActiveView,
				schema: favSchema,
				views: colViews,
				hideLayoutConfig: true,
				compactIcon: true,
				popKey: `favs-view-${space.id}`,
				onSelectViewId: (id) => {
					space.features.favoritesActiveViewId = id;
					this.favPage = 1;
				},
				onSave: async (fullRefresh) => {
					await this.cb.onSave?.(fullRefresh);
				},
				rerender: () => {
					container.empty();
					this.render(container);
				},
			});

			renderFilterPopoverButton(
				utilRow,
				space,
				favActiveView,
				favSchema,
				favRecords,
				async () => {
					await this.cb.onSave?.(false);
					this.favPage = 1;
					paintFavGrid();
				},
				{ globalFiltersOverride: colGlobalFilters, compactIcon: true, key: `favs-filter-${space.id}` },
			);

			const favHost = bodyHost.createDiv();
			const paintFavGrid = () => {
				for (const obs of this.observers) obs.disconnect();
				this.observers = [];
				favHost.empty();
				const hasFavFilter = (countFilterRules(colGlobalFilters) + countFilterRules(favActiveView.filters)) > 0;
				const baseFavs = hasFavFilter
					? QueryEngine.filterRecords(favRecords, {
						globalFilters: colGlobalFilters,
						viewFilters: favActiveView.filters,
						formulas: space.formulas,
					})
					: favRecords;
				const q = this.favSearch.trim().toLowerCase();
				const filtered = q ? baseFavs.filter(r => r.title.toLowerCase().includes(q)) : baseFavs;
				this.lastFavRecords = { spaceId: space.id, records: filtered };
				if (!filtered.length) {
					favHost.createDiv({ text: t('fav_empty_heart'), cls: 'bc-empty-state bc-empty-desc' });
					return;
				}
				const usePagination = settings.listNavigationMode === 'pagination';
				const pageSize = Math.max(12, settings.listPageSize ?? 48);
				const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
				if (this.favPage > totalPages) this.favPage = totalPages;

				if (usePagination) {
					const grid = favHost.createDiv('bc-rat-grid');
					const start = (this.favPage - 1) * pageSize;
					const slice = filtered.slice(start, start + pageSize);
					const frag = createFragment();
					for (const rec of slice) {
						const r = extractRecordRating(rec, space);
						frag.appendChild(renderPoster(rec, filtered, r ? { stars: r.stars, raw: r.raw } : undefined));
					}
					grid.appendChild(frag);
					if (totalPages > 1) {
						renderPaginationBar({
							parent: favHost,
							currentPage: this.favPage,
							totalItems: filtered.length,
							pageSize,
							onPageChange: (nextPage) => {
								this.favPage = nextPage;
								paintFavGrid();
								const ws = container.closest('.bc-workspace');
								if (ws) ws.scrollTop = 0;
							},
						});
					}
				} else {
					renderVirtualPosterGrid({
						parent: favHost,
						items: filtered,
						cardMinWidth: 142,
						gapPx: 16,
						aspectRatio: 1.5,
						extraRowHeight: 58,
						heightGroup: 'poster-row',
						getItemKey: (rec) => rec.filePath,
						renderItem: (rec) => {
							const r = extractRecordRating(rec, space);
							return renderPoster(rec, filtered, r ? { stars: r.stars, raw: r.raw } : undefined);
						},
						registerObserver: (obs) => this.observers.push(obs),
					});
				}
			};
			paintFavGrid();
			return;
		}

		// ── Summary Sub-View ──

		const schema = spaceIndex.getSchema(space);
		const shelfPropCount = schema.filter(p => p.kind === 'note' && (p.type === 'list' || p.type === 'text')).length;
		const avgTxt = ratedRecords.length > 0 ? `${t('home_avg_rating')} ${(rawSum / ratedRecords.length).toFixed(2)}` : '—';
		const getCachedNoteCandidates = () => {
			if (!showNotes) return [];
			const idxVer = (spaceIndex as { getVersion?: () => number }).getVersion?.() ?? 0;
			const mode = space.features.notesSourceMode ?? 'heading';
			const key = [
				space.id,
				idxVer,
				records.length,
				mode,
				space.features.notesHeading ?? 'Notes',
				(space.features.notesHeadings ?? []).join(','),
				space.features.notesProperty ?? '',
				space.features.diaryEndDate ?? '',
				space.roles.primaryDate ?? '',
			].join('|');
			if (this.noteCandCacheKey !== key) {
				this.noteCandCacheKey = key;
				this.noteCandCache = findNoteCandidatesFast(this.cb.app, space, records);
			}
			return this.noteCandCache;
		};
		const noteCandidates = getCachedNoteCandidates();

		const tiles = bodyHost.createDiv('bc-wt-tile-grid');
		const addTile = (label: string, icon: string, big: string, unit: string, color: string, target: CollectionSubTab) => {
			const tile = tiles.createEl('button', { type: 'button', cls: 'bc-wt-tile' });
			tile.style.setProperty('--bc-tile-c', color);
			const top = tile.createDiv('bc-wt-tile-top');
			createIcon(top, icon, 14);
			top.createSpan({ text: label });
			const nums = tile.createDiv('bc-wt-tile-nums');
			nums.createSpan({ text: big, cls: 'bc-wt-tile-big bc-display' });
			nums.createSpan({ text: unit, cls: 'bc-wt-tile-unit bc-mono' });
			tile.onclick = () => switchSub(target);
		};

		addTile(t('prof_favorites'), 'heart', formatLocaleNumber(favRecords.length), space.name, 'var(--bc-hue-5)', 'favorites');
		if (showRatings) {
			addTile(t('nav_ratings'), 'star', formatLocaleNumber(ratedRecords.length), avgTxt, 'var(--bc-hue-2)', 'ratings');
		}
		if (showLists) {
			addTile(t('nav_lists'), 'list-checks', formatLocaleNumber(space.lists?.length ?? 0), t('nav_lists'), 'var(--bc-hue-1)', 'lists');
		}
		if (showNotes) {
			addTile(t('nav_notes'), 'file-text', formatLocaleNumber(noteCandidates.length), t('nav_notes'), 'var(--bc-hue-3)', 'notes');
		}
		if (showShelves) {
			addTile(t('nav_tags'), 'layers', formatLocaleNumber(shelfPropCount), t('col_shelves_unit'), 'var(--bc-hue-4)', 'shelves');
		}

		// Responsive Preview Strips — dynamically fill exact viewport width with zero trailing gap!
		const stripsHost = bodyHost.createDiv('bc-col-body');
		const mkPreviewHead = (parent: HTMLElement, title: string, count: number, color: string, target: CollectionSubTab) => {
			const h = parent.createDiv('bc-wt-sec-head');
			const btn = h.createEl('button', { type: 'button', cls: 'bc-wt-sec-btn' });
			const bar = btn.createSpan('bc-wt-sec-bar');
			bar.style.setProperty('--bc-sec-c', color);
			btn.createSpan({ text: title });
			createIcon(btn, 'chevron-right', 14);
			btn.onclick = () => switchSub(target);
			h.createSpan({ text: t('results_count', { count }), cls: 'bc-mono bc-wt-sec-meta' });
		};

		const measureCols = (hostEl: HTMLElement): { posterCols: number; noteLimit: number } => {
			const w = hostEl.clientWidth || container.clientWidth || container.closest<HTMLElement>('.bc-workspace')?.clientWidth || 1100;
			const posterCols = Math.max(4, Math.floor((w + 12) / (136 + 12)));
			const noteCols = Math.max(2, Math.floor((w + 12) / (290 + 12)));
			return { posterCols, noteLimit: noteCols * 2 };
		};

		let lastPosterCols = -1;
		let lastNoteLimit = -1;
		const excerptCache = new Map<string, string>();

		const paintSummaryStrips = () => {
			const { posterCols, noteLimit } = measureCols(stripsHost);
			if (posterCols === lastPosterCols && noteLimit === lastNoteLimit) return;
			lastPosterCols = posterCols;
			lastNoteLimit = noteLimit;

			stripsHost.empty();

			if (favRecords.length > 0) {
				mkPreviewHead(stripsHost, t('prof_favorites'), favRecords.length, 'var(--bc-hue-5)', 'favorites');
				const favStrip = stripsHost.createDiv('bc-wt-poster-strip');
				for (const rec of favRecords.slice(0, posterCols)) {
					const r = extractRecordRating(rec, space);
					favStrip.appendChild(renderPoster(rec, favRecords, r ? { stars: r.stars, raw: r.raw } : undefined));
				}
			}

			if (showRatings && ratedRecords.length > 0) {
				mkPreviewHead(stripsHost, t('nav_ratings'), ratedRecords.length, 'var(--bc-hue-2)', 'ratings');
				const ratStrip = stripsHost.createDiv('bc-wt-poster-strip');
				const pool = ratedRecords.map(x => x.rec);
				for (const item of ratedRecords.slice(0, posterCols)) {
					ratStrip.appendChild(renderPoster(item.rec, pool, { stars: item.stars, raw: item.raw }));
				}
			}

			if (showNotes && noteCandidates.length > 0) {
				mkPreviewHead(stripsHost, t('nav_notes'), noteCandidates.length, 'var(--bc-hue-3)', 'notes');
				const notesGrid = stripsHost.createDiv('bc-col-notes-grid');
				const topNotes = noteCandidates.slice(0, noteLimit);
				const notePool = noteCandidates.map(x => x.rec);
				const myToken = ++this.summaryNoteToken;
				const toLoad: { entry: typeof topNotes[number]; el: HTMLElement }[] = [];

				for (const entry of topNotes) {
					const card = notesGrid.createEl('button', { type: 'button', cls: 'bc-col-note-card' });
					card.onclick = () => this.cb.onOpenInspector(space, notePool, entry.rec.filePath);

					const thumb = card.createDiv('bc-col-note-thumb');
					const src = resolveRecordCoverSrc(space, entry.rec, spaceIndex);
					if (src) {
						thumb.createEl('img', { attr: { loading: 'lazy', decoding: 'async', alt: entry.rec.title, src } });
					} else {
						thumb.createSpan({ text: entry.rec.title.slice(0, 2).toUpperCase(), cls: 'bc-display' });
					}

					const body = card.createDiv('bc-col-note-body');
					const head = body.createDiv('bc-col-note-head');
					head.createSpan({ text: entry.rec.title, cls: 'bc-col-note-title', attr: { 'aria-label': entry.rec.title } });
					const r = extractRecordRating(entry.rec, space);
					const metaStr = r ? `★ ${r.raw}` : formatDateUTC(new Date(entry.sortMs));
					head.createSpan({ text: metaStr, cls: 'bc-col-note-meta bc-mono' });

					const cached = excerptCache.get(entry.rec.filePath);
					const exEl = body.createDiv({ cls: 'bc-col-note-excerpt', text: cached ?? '…' });
					if (cached === undefined) toLoad.push({ entry, el: exEl });
				}

				if (toLoad.length > 0) {
					void (async () => {
						for (const { entry, el } of toLoad) {
							if (this.summaryNoteToken !== myToken) return;
							const md = await readSingleNoteContent(this.cb.app, entry.file, space);
							if (this.summaryNoteToken !== myToken) return;
							const clean = stripMarkdownPreview(md);
							const formatted = clean ? (clean.length > 150 ? `${clean.slice(0, 150)}…` : clean) : '—';
							excerptCache.set(entry.rec.filePath, formatted);
							if (el.isConnected) el.setText(formatted);
						}
					})();
				}
			}
		};

		paintSummaryStrips();
		const win = container.ownerDocument.defaultView ?? window;
		const ResizeObsCtor = win.ResizeObserver ?? (typeof ResizeObserver !== 'undefined' ? ResizeObserver : null);
		if (ResizeObsCtor) {
			this.resizeObserver = new ResizeObsCtor(() => paintSummaryStrips());
			this.resizeObserver.observe(stripsHost);
		}
	}
}
