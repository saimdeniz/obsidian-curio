import type { CurioSettings, FilterGroup, FilterOperator, SpaceConfig, SpaceListConfig, VaultRecord } from '../../types';
import type { SpaceIndex } from '../../core/SpaceIndex';
import { FormulaEngine } from '../../core/FormulaEngine';
import { QueryEngine } from '../../core/QueryEngine';
import { extractRecordRating, getSpaceRatingConfig } from '../../core/RatingUtils';
import { isRecordFavorite } from '../../core/FavoritesUtils';
import { uid } from '../../core/utils';
import { renderCoverStudioOverlays } from '../../ui/CoverStudioRenderer';
import { renderArchivePosterCard } from '../../ui/ArchivePosterCard';
import { renderFilterGroupEditor } from '../../ui/FilterGroupEditor';
import { renderPageHeroBand } from '../../ui/PageHeroBand';
import { openRecordPickerModal } from '../../ui/RecordPickerModal';
import {
	attachBatchLoader,
	attachEditorialSuggester,
	createEditorialDropdown,
	createEditorialSegmented,
	createIcon,
	renderPaginationBar,
} from '../../ui/primitives';
import type { CurioActiveSelectionSource } from '../../core/ExtensionRegistry';
import { formatLocaleNumber, t } from '../../i18n';

export interface ListsPaneCallbacks {
	studioRoot: HTMLElement;
	settings: CurioSettings;
	spaceIndex: SpaceIndex;
	onSave: (fullRefresh?: boolean) => Promise<void>;
	onOpenInspector: (space: SpaceConfig, records: VaultRecord[], filePath: string) => void;
	onSubNavChanged?: () => void;
}

type ListsViewMode = 'showcase' | 'cards';
type ListDetailSort = 'rank' | 'title' | 'rating';

const PROGRESS_OPS: FilterOperator[] = ['is', 'is_not', 'contains', 'not_contains', 'not_empty', 'empty', 'gt', 'gte', 'lt', 'lte'];

function resolveListRecords(
	list: SpaceListConfig,
	allRecords: VaultRecord[],
	recByPath: Map<string, VaultRecord>,
	space: SpaceConfig,
): VaultRecord[] {
	if (list.kind === 'dynamic') {
		const fg: FilterGroup = list.filters ?? { logic: 'and', rules: [] };
		return allRecords.filter(r => QueryEngine.matchesGroup(r, fg, space.formulas));
	}
	const out: VaultRecord[] = [];
	for (const p of list.itemPaths ?? []) {
		const r = recByPath.get(p);
		if (r) out.push(r);
	}
	return out;
}

function evaluateListProgress(
	list: SpaceListConfig,
	items: VaultRecord[],
	space: SpaceConfig,
): { done: number; total: number; pct: number; doneSet: Set<string> } | null {
	const rule = list.progressRule;
	if (!rule?.property) return null;
	const fg: FilterGroup = { logic: 'and', rules: [rule] };
	const doneSet = new Set<string>();
	for (const r of items) {
		if (QueryEngine.matchesGroup(r, fg, space.formulas)) {
			doneSet.add(r.filePath);
		}
	}
	const total = items.length;
	const done = doneSet.size;
	const pct = total > 0 ? Math.round((done / total) * 100) : 0;
	return { done, total, pct, doneSet };
}

/**
 * WeTrakr-Inspired Lists View (Images 7 & 8):
 * - Directory supports Showcase Rows (horizontal ranked poster strips with `<- ->` arrows) & 5-Cover Fan Cards.
 * - Detail View renders a Full-Bleed Blurred-Cover Hero, 3-bar mini breakdown, Full-Bleed Toolbar + Progress Bar,
 *   and clean ranked poster grid with shared Visual Poster Picker Modal.
 */
export class ListsPane {
	private activeListId: string | null = null;
	private pendingListOverride = false;
	private kindFilter: 'all' | 'static' | 'dynamic' = 'all';
	private viewMode: ListsViewMode = 'showcase';
	private listSearch = '';
	private detailEditOpen = false;
	private detailSearch = '';
	private detailSort: ListDetailSort = 'rank';
	private detailPage = 1;
	private lastSpaceId = '';
	private lastDetailSelection: { spaceId: string; listId: string; listName: string; records: VaultRecord[] } | null = null;
	private lastHeroRightHost?: HTMLElement;
	private observers: IntersectionObserver[] = [];
	private searchRaf: number | null = null;

	constructor(private cb: ListsPaneCallbacks) {}

	public updateCallbacks(partial: Partial<ListsPaneCallbacks>): void {
		Object.assign(this.cb, partial);
	}

	public destroy(): void {
		for (const obs of this.observers) obs.disconnect();
		this.observers = [];
		if (this.searchRaf !== null) {
			window.cancelAnimationFrame(this.searchRaf);
			this.searchRaf = null;
		}
	}

	public getActiveListId(): string | null {
		return this.activeListId;
	}

	public getActiveSelection(space: SpaceConfig): { records: VaultRecord[]; label: string; source: CurioActiveSelectionSource } | null {
		if (!this.activeListId || !this.lastDetailSelection) return null;
		if (this.lastDetailSelection.spaceId !== space.id || this.lastDetailSelection.listId !== this.activeListId) return null;
		const q = this.detailSearch.trim();
		const suffix = q ? ` ("${q}")` : '';
		return {
			records: this.lastDetailSelection.records,
			label: `${space.name} · ${this.lastDetailSelection.listName}${suffix}`,
			source: 'list',
		};
	}

	public setActiveListId(id: string | null): void {
		this.activeListId = id;
		this.pendingListOverride = true;
		this.detailEditOpen = false;
		this.detailPage = 1;
	}

	public render(container: HTMLElement, heroRightHost?: HTMLElement): void {
		this.destroy();
		const { settings, spaceIndex } = this.cb;
		const space = settings.spaces.find(s => s.id === settings.activeSpaceId);
		if (!space) return;
		this.lastHeroRightHost = heroRightHost;

		if (this.lastSpaceId !== space.id) {
			this.lastSpaceId = space.id;
			if (!this.pendingListOverride) {
				this.activeListId = null;
			}
			this.listSearch = '';
			this.detailEditOpen = false;
			this.detailSearch = '';
			this.detailPage = 1;
		}
		this.pendingListOverride = false;

		if (!space.lists) space.lists = [];
		const allRecords = spaceIndex.getBaseRecords(space);
		const schema = spaceIndex.getSchema(space);
		const recByPath = new Map<string, VaultRecord>(allRecords.map(r => [r.filePath, r]));
		const coverKey = space.roles.coverImage;

		const wrap = container.createDiv('bc-arch-page');
		const activeList = this.activeListId
			? space.lists.find(l => l.id === this.activeListId) ?? null
			: null;

		if (activeList) {
			this.renderDetail(wrap, container, space, activeList, allRecords, schema, recByPath, coverKey, heroRightHost);
			return;
		}
		this.lastDetailSelection = null;

		const rerender = () => {
			container.empty();
			this.render(container, heroRightHost);
		};

		const createList = async (kind: 'static' | 'dynamic') => {
			const nl: SpaceListConfig = {
				id: uid('list'),
				name: kind === 'static' ? t('lst_new_static_name') : t('lst_new_dynamic_name'),
				kind,
				...(kind === 'static' ? { itemPaths: [] } : { filters: { logic: 'and', rules: [] } }),
				createdAt: Date.now(),
			};
			space.lists!.unshift(nl);
			this.activeListId = nl.id;
			this.detailEditOpen = true;
			this.cb.onSubNavChanged?.();
			await this.cb.onSave(false);
			rerender();
		};

		// ── Full-Bleed Hero Band / Embedded Collection Hero Right Controls ──
		const mountHeaderControls = (r: HTMLElement) => {
			r.empty();
			createEditorialSegmented<ListsViewMode>({
				parent: r,
				value: this.viewMode,
				options: [
					{ value: 'showcase', label: t('lst_view_showcase'), icon: 'rows-3' },
					{ value: 'cards', label: t('lst_view_cards'), icon: 'layout-grid' },
				],
				onChange: (next) => {
					this.viewMode = next;
					rerender();
				},
			});

			const newStaticBtn = r.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-accent bc-mono' });
			createIcon(newStaticBtn, 'plus', 12);
			newStaticBtn.createSpan({ text: t('lst_new_static') });
			newStaticBtn.onclick = () => void createList('static');

			const newDynBtn = r.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-ghost bc-mono' });
			createIcon(newDynBtn, 'sparkles', 12);
			newDynBtn.createSpan({ text: t('lst_new_dynamic') });
			newDynBtn.onclick = () => void createList('dynamic');

			const sIn = r.createEl('input', {
				type: 'text',
				cls: 'bc-input bc-u-toolbar-search',
				placeholder: t('base_search'),
				value: this.listSearch,
			});
			sIn.addEventListener('input', () => {
				this.listSearch = sIn.value;
				if (this.searchRaf !== null) window.cancelAnimationFrame(this.searchRaf);
				this.searchRaf = window.requestAnimationFrame(() => {
					this.searchRaf = null;
					paintListsBody();
				});
			});
		};

		if (heroRightHost) {
			mountHeaderControls(heroRightHost);
		} else {
			renderPageHeroBand({
				parent: wrap,
				title: t('nav_lists'),
				subtitle: t('lst_sub'),
				accentColor: 'var(--bc-hue-1)',
				renderRight: mountHeaderControls,
			});
		}

		// ── Summary Stat Tiles (Precompute list records ONCE per directory render) ──
		const resolvedByListId = new Map<string, VaultRecord[]>();
		let staticListsCnt = 0;
		let dynamicListsCnt = 0;
		let staticItemsTotal = 0;
		let dynItemsTotal = 0;
		for (const lst of space.lists) {
			const recs = resolveListRecords(lst, allRecords, recByPath, space);
			resolvedByListId.set(lst.id, recs);
			if (lst.kind === 'static') {
				staticListsCnt++;
				staticItemsTotal += recs.length;
			} else {
				dynamicListsCnt++;
				dynItemsTotal += recs.length;
			}
		}

		const tileGrid = wrap.createDiv('bc-wt-tile-grid is-cols-2');
		const mkTile = (label: string, icon: string, listsCnt: number, itemsCnt: number, color: string, filter: 'static' | 'dynamic') => {
			const tile = tileGrid.createEl('button', { type: 'button', cls: 'bc-wt-tile' });
			tile.style.setProperty('--bc-tile-c', color);
			tile.dataset.active = String(this.kindFilter === filter);
			const top = tile.createDiv('bc-wt-tile-top');
			createIcon(top, icon, 14);
			top.createSpan({ text: label });
			const nums = tile.createDiv('bc-wt-tile-nums');
			const g1 = nums.createDiv('bc-wt-tile-grp');
			g1.createSpan({ text: formatLocaleNumber(listsCnt), cls: 'bc-wt-tile-big bc-display' });
			g1.createSpan({ text: t('nav_lists'), cls: 'bc-wt-tile-unit bc-mono' });
			const g2 = nums.createDiv('bc-wt-tile-grp');
			g2.createSpan({ text: formatLocaleNumber(itemsCnt), cls: 'bc-wt-tile-big bc-display' });
			g2.createSpan({ text: t('lst_items_unit'), cls: 'bc-wt-tile-unit bc-mono' });
			tile.onclick = () => {
				this.kindFilter = this.kindFilter === filter ? 'all' : filter;
				rerender();
			};
		};
		mkTile(t('lst_kind_static'), 'list', staticListsCnt, staticItemsTotal, 'var(--bc-hue-1)', 'static');
		mkTile(t('lst_kind_dynamic'), 'refresh-cw', dynamicListsCnt, dynItemsTotal, 'var(--bc-hue-3)', 'dynamic');

		const listsBodyHost = wrap.createDiv();
		const paintListsBody = () => {
			listsBodyHost.empty();
			const q = this.listSearch.trim().toLowerCase();
			const filteredLists = space.lists!.filter(l => {
				if (this.kindFilter !== 'all' && l.kind !== this.kindFilter) return false;
				if (q && !l.name.toLowerCase().includes(q) && !(l.description ?? '').toLowerCase().includes(q)) return false;
				return true;
			});

			if (!filteredLists.length) {
				const empty = listsBodyHost.createDiv('bc-empty-state');
				empty.createDiv({ text: t('lst_empty'), cls: 'bc-empty-desc' });
				return;
			}

			if (this.viewMode === 'showcase') {
				// ── WeTrakr Showcase Rows (Image 8: Ranked Horizontal Poster Strips!) ──
				const listWrap = listsBodyHost.createDiv('bc-lst-showcase-col');
			filteredLists.forEach((lst, lIdx) => {
				const items = resolvedByListId.get(lst.id) ?? [];
				const prog = evaluateListProgress(lst, items, space);

				const box = listWrap.createEl('section', { cls: 'bc-lst-showcase' });
				const head = box.createDiv('bc-lst-sh-head');
				const headL = head.createDiv('bc-lst-sh-l');
				headL.createSpan({ text: `#${lIdx + 1}`, cls: 'bc-lst-sh-rank bc-mono' });

				const openDetail = () => {
					this.activeListId = lst.id;
					this.detailEditOpen = false;
					this.detailSearch = '';
					this.detailSort = 'rank';
					this.detailPage = 1;
					this.cb.onSubNavChanged?.();
					rerender();
				};

				const titleWrap = headL.createDiv('bc-lst-sh-titles');
				const titleBtn = titleWrap.createEl('button', { type: 'button', cls: 'bc-lst-sh-title-btn' });
				titleBtn.createSpan({ text: lst.name });
				createIcon(titleBtn, 'chevron-right', 14);
				titleBtn.onclick = openDetail;

				const subParts = [
					lst.kind === 'dynamic' ? t('lst_kind_dynamic') : t('lst_kind_static'),
					`${formatLocaleNumber(items.length)} ${t('lst_items_unit')}`,
					...(prog ? [`${prog.pct}% (${prog.done}/${prog.total})`] : []),
				];
				titleWrap.createDiv({ text: subParts.join(' · '), cls: 'bc-lst-sh-sub bc-mono' });

				const headR = head.createDiv('bc-lst-sh-r');
				headR.createSpan({ text: t('results_count', { count: items.length }), cls: 'bc-mono bc-wt-sec-meta' });

				const prevBtn = headR.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-ghost bc-btn-icon', attr: { 'aria-label': 'Scroll left' } });
				createIcon(prevBtn, 'chevron-left', 13);
				const nextBtn = headR.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-ghost bc-btn-icon', attr: { 'aria-label': 'Scroll right' } });
				createIcon(nextBtn, 'chevron-right', 13);

				if (!items.length) {
					const emptyStrip = box.createDiv('bc-lst-sh-empty bc-mono');
					emptyStrip.createSpan({ text: t('empty_records') });
					const openBtn = emptyStrip.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-ghost bc-mono', text: t('lst_add_item') });
					openBtn.onclick = openDetail;
					return;
				}

				const rail = box.createDiv('bc-lst-sh-rail bc-scroll');
				prevBtn.onclick = () => rail.scrollBy({ left: -460, behavior: 'smooth' });
				nextBtn.onclick = () => rail.scrollBy({ left: 460, behavior: 'smooth' });

				items.slice(0, 24).forEach((rec, rIdx) => {
					const isDone = prog?.doneSet.has(rec.filePath) ?? false;
					const rating = extractRecordRating(rec, space);
					const card = rail.createEl('article', { cls: `bc-lst-sh-card${isDone ? ' is-done' : ''}` });
					card.onclick = () => this.cb.onOpenInspector(space, items, rec.filePath);

					const media = card.createDiv('bc-lst-sh-media bc-card-media');
					const rawImg = coverKey ? FormulaEngine.getRecordValue(rec, coverKey, space.formulas) : null;
					const src = rawImg ? spaceIndex.resolveImageSrc(rawImg) : null;
					if (src) {
						media.createEl('img', { attr: { loading: 'lazy', decoding: 'async', alt: rec.title, src } });
					} else {
						media.createDiv({ text: rec.title.slice(0, 2).toUpperCase(), cls: 'bc-rat-ph bc-display' });
					}
					renderCoverStudioOverlays(media, rec, space, spaceIndex);

					const bar = card.createDiv('bc-lst-sh-bar bc-mono');
					bar.createSpan({ text: `#${rIdx + 1}`, cls: 'bc-lst-sh-idx' });
					if (rating) {
						bar.createSpan({ text: String(rating.raw), cls: 'bc-lst-sh-score' });
					}
					if (isDone) {
						const ck = bar.createSpan('bc-lst-sh-done');
						createIcon(ck, 'check', 10);
					}
					card.createDiv({ text: rec.title, cls: 'bc-lst-sh-name', attr: { title: rec.title } });
				});
			});
			return;
		}

			// ── Cards View: 5-Cover Fanned Collage Grid ──
			const grid = listsBodyHost.createDiv('bc-lst-grid-wt');
		for (const lst of filteredLists) {
			const items = resolvedByListId.get(lst.id) ?? [];
			const prog = evaluateListProgress(lst, items, space);

			const card = grid.createEl('article', { cls: 'bc-lst-card-wt' });
			card.onclick = () => {
				this.activeListId = lst.id;
				this.detailEditOpen = false;
				this.detailSearch = '';
				this.detailSort = 'rank';
				this.detailPage = 1;
				this.cb.onSubNavChanged?.();
				rerender();
			};

			const fan = card.createDiv('bc-lst-fan');
			const thumbs = items.slice(0, 5);
			for (let i = 0; i < 5; i++) {
				const slot = fan.createDiv('bc-lst-fan-slot');
				const rec = thumbs[i];
				if (rec && coverKey) {
					const rawImg = FormulaEngine.getRecordValue(rec, coverKey, space.formulas);
					const src = spaceIndex.resolveImageSrc(rawImg);
					if (src) {
						slot.createEl('img', { attr: { loading: 'lazy', decoding: 'async', alt: '', src } });
						continue;
					}
				}
				if (rec) slot.createSpan({ text: rec.title.slice(0, 2).toUpperCase(), cls: 'bc-mono bc-lst-ph' });
			}

			const pBar = card.createDiv('bc-lst-wt-prog');
			if (prog) {
				const fill = pBar.createDiv('bc-lst-wt-prog-fill');
				fill.style.setProperty('--bc-prog-pct', `${prog.pct}%`);
				fill.style.setProperty('--bc-prog-c', lst.kind === 'dynamic' ? 'var(--bc-hue-3)' : 'var(--bc-hue-2)');
				const pMeta = pBar.createDiv('bc-lst-wt-prog-meta bc-mono');
				pMeta.createSpan({ text: `✓ ${formatLocaleNumber(prog.done)}` });
				pMeta.createSpan({ text: `□ ${formatLocaleNumber(Math.max(0, prog.total - prog.done))}` });
				pMeta.createSpan({ text: `${prog.pct}%` });
			} else {
				const pMeta = pBar.createDiv('bc-lst-wt-prog-meta bc-mono');
				pMeta.createSpan({ text: `${formatLocaleNumber(items.length)} ${t('lst_items_unit')}` });
			}

			const info = card.createDiv('bc-lst-wt-body');
			info.createDiv({ text: lst.name, cls: 'bc-lst-wt-title', attr: { title: lst.name } });
			if (lst.description?.trim()) {
				info.createDiv({ text: lst.description.trim(), cls: 'bc-lst-card-desc' });
			}
			const chips = info.createDiv('bc-lst-wt-chips bc-mono');
			chips.createSpan({
				text: lst.kind === 'dynamic' ? t('lst_kind_dynamic') : t('lst_kind_static'),
				cls: `bc-lst-kind-badge${lst.kind === 'dynamic' ? ' is-dyn' : ''}`,
			});
			chips.createSpan({ text: `${formatLocaleNumber(items.length)} ${t('lst_items_unit')}`, cls: 'bc-lst-kind-badge' });
		}
		};

		paintListsBody();
	}

	private renderDetail(
		wrap: HTMLElement,
		container: HTMLElement,
		space: SpaceConfig,
		list: SpaceListConfig,
		allRecords: VaultRecord[],
		schema: ReturnType<SpaceIndex['getSchema']>,
		recByPath: Map<string, VaultRecord>,
		coverKey: string | undefined,
		heroRightHost?: HTMLElement,
	): void {
		const { spaceIndex, studioRoot } = this.cb;
		const redraw = () => { container.empty(); this.render(container, this.lastHeroRightHost); };

		const items = resolveListRecords(list, allRecords, recByPath, space);
		const prog = evaluateListProgress(list, items, space);

		// Stats for right-side breakdown bars (Done %, Rated %, Favorites %)
		let ratedInList = 0;
		let favInList = 0;
		for (const r of items) {
			if (extractRecordRating(r, space)) ratedInList++;
			if (isRecordFavorite(space, r)) favInList++;
		}
		const denom = Math.max(1, items.length);
		const ratedPct = Math.round((ratedInList / denom) * 100);
		const favPct = Math.round((favInList / denom) * 100);

		// ── Full-Bleed Blurred-Cover Hero (Integrated Item Count & Progress Track — Zero Extra Strip!) ──
		const hero = wrap.createDiv('bc-lst-detail-hero bc-fullbleed-band');
		const firstCoverRaw = items[0] && coverKey ? FormulaEngine.getRecordValue(items[0], coverKey, space.formulas) : null;
		const firstCoverSrc = firstCoverRaw ? spaceIndex.resolveImageSrc(firstCoverRaw) : null;
		if (firstCoverSrc) {
			const bg = hero.createEl('img', { cls: 'bc-lst-detail-bg', attr: { src: firstCoverSrc, alt: '' } });
			bg.decoding = 'async';
		}
		hero.createDiv('bc-lst-detail-scrim');

		const heroInner = hero.createDiv('bc-lst-detail-inner');
		const heroL = heroInner.createDiv('bc-lst-detail-l');
		const backBtn = heroL.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-ghost bc-mono bc-lst-back-btn' });
		createIcon(backBtn, 'arrow-left', 12);
		backBtn.createSpan({ text: t('nav_lists') });
		backBtn.onclick = () => {
			this.activeListId = null;
			this.detailEditOpen = false;
			this.cb.onSubNavChanged?.();
			redraw();
		};

		heroL.createEl('h1', { text: list.name, cls: 'bc-lst-detail-title' });
		const metaParts = [
			`${formatLocaleNumber(items.length)} ${t('lst_items_unit')}`,
			list.kind === 'dynamic' ? t('lst_kind_dynamic') : t('lst_kind_static'),
			...(prog ? [`✓ ${formatLocaleNumber(prog.done)} / ${formatLocaleNumber(prog.total)}`] : []),
			...(list.description?.trim() ? [list.description.trim()] : []),
		];
		heroL.createDiv({ text: metaParts.join(' · '), cls: 'bc-lst-detail-sub' });

		// Right-side 3-Bar Progress Breakdown
		const heroR = heroInner.createDiv('bc-lst-detail-bars');
		const mkMiniBar = (pct: number, lbl: string, color: string) => {
			const col = heroR.createDiv('bc-lst-dbar-col');
			const track = col.createDiv('bc-lst-dbar-track');
			const fill = track.createDiv('bc-lst-dbar-fill');
			fill.style.height = `${Math.max(6, pct)}%`;
			fill.style.background = color;
			col.createSpan({ text: `${pct}%`, cls: 'bc-mono bc-lst-dbar-pct' });
			col.createSpan({ text: lbl, cls: 'bc-mono bc-lst-dbar-lbl' });
		};
		if (prog) mkMiniBar(prog.pct, t('lst_done_short'), 'var(--bc-hue-1)');
		mkMiniBar(ratedPct, t('act_f_rated'), 'var(--bc-hue-2)');
		mkMiniBar(favPct, t('prof_favorites'), 'var(--bc-hue-5)');

		if (prog) {
			const track = hero.createDiv('bc-lst-prog-track bc-lst-hero-prog');
			const fill = track.createDiv('bc-lst-prog-fill');
			fill.style.setProperty('--bc-prog-pct', `${prog.pct}%`);
		}

		// ── Unified Top Hero Controls (Same exact pattern as Shelves / Ratings / Notes — Search far-right, fixed Edit toggle!) ──
		let searchIn!: HTMLInputElement;
		const mountDetailControls = (target: HTMLElement) => {
			target.empty();
			createEditorialDropdown<ListDetailSort>({
				parent: target,
				align: 'right',
				mono: true,
				value: this.detailSort,
				options: [
					{ value: 'rank', label: t('lst_sort_rank') },
					{ value: 'title', label: t('notes_sort_title') },
					{ value: 'rating', label: t('notes_sort_rating') },
				],
				onChange: (v) => {
					this.detailSort = v;
					this.detailPage = 1;
					paintGrid();
				},
			});

			if (list.kind === 'static') {
				const addRecBtn = target.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-accent bc-mono' });
				createIcon(addRecBtn, 'plus', 12);
				addRecBtn.createSpan({ text: t('lst_add_item') });
				addRecBtn.onclick = () => {
					openRecordPickerModal({
						studioRoot,
						space,
						spaceIndex,
						title: `${t('lst_add_item')} · ${list.name}`,
						subtitle: t('results_count', { count: allRecords.length }),
						records: allRecords,
						excludePaths: new Set(list.itemPaths ?? []),
						onSelect: async (rec) => {
							if (!list.itemPaths) list.itemPaths = [];
							if (!list.itemPaths.includes(rec.filePath)) {
								list.itemPaths.push(rec.filePath);
							}
							await this.cb.onSave(false);
							redraw();
						},
					});
				};
			}

			// Fixed-label Edit toggle button (zero text change -> zero margin shift!)
			const editBtn = target.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-ghost bc-mono bc-tb-signal-btn' });
			editBtn.dataset.signal = String(this.detailEditOpen);
			editBtn.dataset.active = String(this.detailEditOpen);
			createIcon(editBtn, 'pencil', 12);
			editBtn.createSpan({ text: t('notes_edit_btn') });
			editBtn.onclick = () => {
				this.detailEditOpen = !this.detailEditOpen;
				redraw();
			};

			searchIn = target.createEl('input', {
				type: 'text',
				cls: 'bc-input bc-u-toolbar-search',
				placeholder: t('base_search'),
				value: this.detailSearch,
			});
		};

		if (heroRightHost) {
			mountDetailControls(heroRightHost);
		} else {
			const fallbackBar = wrap.createDiv('bc-lst-detail-tb-r');
			mountDetailControls(fallbackBar);
		}

		// ── Refined Editorial List Edit / Progress Rule / Dynamic Filter Card ──
		if (this.detailEditOpen) {
			const drawer = wrap.createDiv('bc-lst-edit-drawer');
			const topRow = drawer.createDiv('bc-lst-edit-top');

			const nameCol = topRow.createDiv('bc-lst-edit-field');
			nameCol.createDiv({ text: t('dtab_name_label'), cls: 'bc-lst-edit-lbl bc-mono' });
			const nameIn = nameCol.createEl('input', { type: 'text', cls: 'bc-input bc-lst-title-in', value: list.name });
			nameIn.addEventListener('change', () => {
				list.name = nameIn.value.trim() || t('lst_new_static_name');
				void this.cb.onSave(false).then(redraw);
			});

			const descCol = topRow.createDiv('bc-lst-edit-field is-grow');
			descCol.createDiv({ text: t('lst_desc_ph').replace(/…$/, ''), cls: 'bc-lst-edit-lbl bc-mono' });
			const descIn = descCol.createEl('input', {
				type: 'text',
				cls: 'bc-input bc-lst-desc-in',
				placeholder: t('lst_desc_ph'),
				value: list.description ?? '',
			});
			descIn.addEventListener('change', () => {
				list.description = descIn.value.trim() || undefined;
				void this.cb.onSave(false).then(redraw);
			});

			const delWrap = topRow.createDiv('bc-lst-edit-del-wrap');
			const delBtn = delWrap.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-ghost bc-btn-danger bc-mono bc-lst-edit-del' });
			createIcon(delBtn, 'trash-2', 12);
			delBtn.createSpan({ text: t('remove_btn') });
			delBtn.onclick = async () => {
				space.lists = (space.lists ?? []).filter(l => l.id !== list.id);
				this.activeListId = null;
				this.detailEditOpen = false;
				this.cb.onSubNavChanged?.();
				await this.cb.onSave(false);
				redraw();
			};

			// Zero-Hardcoding Progress Rule Strip
			const progRow = drawer.createDiv('bc-lst-prog-row bc-lst-edit-rule-bar');
			progRow.createSpan({ text: t('lst_progress_rule'), cls: 'bc-mono bc-arch-lbl' });

			const propOptions = [
				{ value: '', label: t('none') },
				...schema.filter(p => p.kind === 'note' || p.kind === 'formula').map(p => ({ value: p.key, label: p.key, meta: p.type })),
			];
			const curRule = list.progressRule;
			createEditorialDropdown({
				parent: progRow,
				mono: true,
				searchable: propOptions.length > 8,
				value: curRule?.property ?? '',
				options: propOptions,
				onChange: async (propKey) => {
					if (!propKey) {
						list.progressRule = undefined;
					} else {
						const desc = schema.find(p => p.key === propKey);
						list.progressRule = {
							id: 'lst-prog',
							property: propKey,
							operator: desc?.type === 'boolean' ? 'is' : 'not_empty',
							value: desc?.type === 'boolean' ? 'true' : '',
						};
					}
					await this.cb.onSave(false);
					redraw();
				},
			});

			if (curRule?.property) {
				createEditorialDropdown<FilterOperator>({
					parent: progRow,
					mono: true,
					value: curRule.operator,
					options: PROGRESS_OPS.map(op => ({ value: op, label: op.replace('_', ' ') })),
					onChange: async (op) => {
						curRule.operator = op;
						await this.cb.onSave(false);
						redraw();
					},
				});

				if (curRule.operator !== 'empty' && curRule.operator !== 'not_empty') {
					const valIn = progRow.createEl('input', {
						type: 'text',
						cls: 'bc-input bc-mono bc-lst-prog-val',
						placeholder: t('edit_shelf_prop_val'),
						value: curRule.value,
					});
					const desc = schema.find(p => p.key === curRule.property);
					attachEditorialSuggester({
						input: valIn,
						cacheCandidates: true,
						getCandidates: () => desc?.type === 'boolean' ? ['true', 'false'] : (desc?.sampleValues ?? []),
						onSelect: (v) => {
							valIn.value = v;
							curRule.value = v;
							void this.cb.onSave(false).then(redraw);
						},
					});
					valIn.addEventListener('change', () => {
						curRule.value = valIn.value.trim();
						void this.cb.onSave(false).then(redraw);
					});
				}
			}

			if (list.kind === 'dynamic') {
				if (!list.filters) list.filters = { logic: 'and', rules: [] };
				const rulesBox = drawer.createDiv('bc-lst-dyn-rules');
				renderFilterGroupEditor({
					host: rulesBox,
					title: t('lst_dynamic_rules'),
					group: list.filters,
					schema,
					records: allRecords,
					formulas: space.formulas,
					suggestionCache: new Map(),
					onChanged: async () => { await this.cb.onSave(false); },
					onRedraw: redraw,
				});
			}
		}

		// ── Ranked 6-Column Poster Grid ──
		const gridHost = wrap.createDiv();
		const paintGrid = () => {
			for (const obs of this.observers) obs.disconnect();
			this.observers = [];
			gridHost.empty();
			const q = this.detailSearch.trim().toLowerCase();
			let listPool = items.map((rec, origIdx) => ({ rec, origIdx, rating: extractRecordRating(rec, space) }));
			if (q) listPool = listPool.filter(x => x.rec.title.toLowerCase().includes(q));
			if (this.detailSort === 'title') {
				listPool.sort((a, b) => a.rec.title.localeCompare(b.rec.title));
			} else if (this.detailSort === 'rating') {
				listPool.sort((a, b) => (b.rating?.stars ?? -1) - (a.rating?.stars ?? -1) || a.origIdx - b.origIdx);
			}

			this.lastDetailSelection = {
				spaceId: space.id,
				listId: list.id,
				listName: list.name,
				records: listPool.map(x => x.rec),
			};

			if (!listPool.length) {
				gridHost.createDiv({ text: t('empty_records'), cls: 'bc-empty-state bc-empty-desc' });
				return;
			}

			const orderedRecs = listPool.map(x => x.rec);
			const ratingScale = getSpaceRatingConfig(space).scale;
			const canReorder = list.kind === 'static' && this.detailEditOpen && this.detailSort === 'rank' && !q;
			const buildCard = (entry: typeof listPool[number]): HTMLElement => {
				const { rec, origIdx, rating } = entry;
				const isDone = prog?.doneSet.has(rec.filePath) ?? false;
				return renderArchivePosterCard({
					rec,
					space,
					spaceIndex,
					coverKey,
					isDone,
					rankIndex: origIdx + 1,
					rating: rating ? { raw: rating.raw, scale: ratingScale } : null,
					clickTarget: 'media',
					onOpen: () => this.cb.onOpenInspector(space, orderedRecs, rec.filePath),
					renderBodyExtra: list.kind === 'static' && this.detailEditOpen
						? (body) => {
							const actRow = body.createDiv('bc-aw-entry-tools');
							const swapAdjacent = async (delta: -1 | 1) => {
								const neighbor = items[origIdx + delta];
								if (!neighbor || !list.itemPaths) return;
								const idxA = list.itemPaths.indexOf(rec.filePath);
								const idxB = list.itemPaths.indexOf(neighbor.filePath);
								if (idxA < 0 || idxB < 0) return;
								[list.itemPaths[idxA], list.itemPaths[idxB]] = [list.itemPaths[idxB], list.itemPaths[idxA]];
								await this.cb.onSave(false);
								redraw();
							};
							if (canReorder && origIdx > 0) {
								const upBtn = actRow.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-ghost', attr: { 'aria-label': t('edit_move_up') } });
								createIcon(upBtn, 'chevron-left', 11);
								upBtn.onclick = () => void swapAdjacent(-1);
							}
							if (canReorder && origIdx < items.length - 1) {
								const dnBtn = actRow.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-ghost', attr: { 'aria-label': t('edit_move_down') } });
								createIcon(dnBtn, 'chevron-right', 11);
								dnBtn.onclick = () => void swapAdjacent(1);
							}
							const rmBtn = actRow.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-ghost bc-btn-danger', attr: { 'aria-label': t('remove_btn') } });
							createIcon(rmBtn, 'x', 11);
							rmBtn.onclick = async () => {
								list.itemPaths = (list.itemPaths ?? []).filter(p => p !== rec.filePath);
								await this.cb.onSave(false);
								redraw();
							};
						}
						: undefined,
				});
			};

			const grid = gridHost.createDiv('bc-rat-grid');
			const usePagination = this.cb.settings.listNavigationMode === 'pagination';
			const pageSize = Math.max(12, this.cb.settings.listPageSize ?? 48);
			const totalPages = Math.max(1, Math.ceil(listPool.length / pageSize));
			if (this.detailPage > totalPages) this.detailPage = totalPages;

			if (usePagination) {
				const start = (this.detailPage - 1) * pageSize;
				const end = Math.min(listPool.length, start + pageSize);
				const frag = createFragment();
				for (let i = start; i < end; i++) frag.appendChild(buildCard(listPool[i]));
				grid.appendChild(frag);
				if (totalPages > 1) {
					renderPaginationBar({
						parent: gridHost,
						currentPage: this.detailPage,
						totalItems: listPool.length,
						pageSize,
						onPageChange: (nextPage) => {
							this.detailPage = nextPage;
							paintGrid();
							const ws = wrap.closest('.bc-workspace');
							if (ws) ws.scrollTop = 0;
						},
					});
				}
			} else {
				attachBatchLoader({
					parent: gridHost,
					total: listPool.length,
					batchSize: 48,
					rootMargin: '420px',
					registerObserver: (obs) => this.observers.push(obs),
					onRenderBatch: (start, end) => {
						const frag = createFragment();
						for (let i = start; i < end; i++) frag.appendChild(buildCard(listPool[i]));
						grid.appendChild(frag);
					},
				});
			}
		};

		searchIn.addEventListener('input', () => {
			this.detailSearch = searchIn.value;
			this.detailPage = 1;
			if (this.searchRaf !== null) window.cancelAnimationFrame(this.searchRaf);
			this.searchRaf = window.requestAnimationFrame(() => {
				this.searchRaf = null;
				paintGrid();
			});
		});
		paintGrid();
	}
}
