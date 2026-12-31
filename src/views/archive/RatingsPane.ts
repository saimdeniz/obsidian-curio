import type { CurioSettings, SpaceConfig, VaultRecord } from '../../types';
import type { SpaceIndex } from '../../core/SpaceIndex';
import { FormulaEngine } from '../../core/FormulaEngine';
import { comparePropertyValues, countFilterRules, QueryEngine } from '../../core/QueryEngine';
import { extractDate, formatDateUTC } from '../../core/DateUtils';
import { extractRecordRating, getSpaceRatingConfig } from '../../core/RatingUtils';
import { isRecordFavorite } from '../../core/FavoritesUtils';
import { renderArchivePosterCard } from '../../ui/ArchivePosterCard';
import { renderPageHeroBand } from '../../ui/PageHeroBand';
import {
	createCompactUtilRow,
	createCompactUtilSearch,
	renderPaginationBar,
	renderVirtualPosterGrid,
} from '../../ui/primitives';
import { renderFilterPopoverButton, renderSortPopoverButton } from '../records/RecordsToolbarPopovers';
import { renderViewSwitcherButton, resolveCollectionViewState } from '../records/RecordsViewConfig';
import type { CurioActiveSelectionSource } from '../../core/ExtensionRegistry';
import { formatLocaleNumber, t } from '../../i18n';

export interface RatingsPaneCallbacks {
	settings: CurioSettings;
	spaceIndex: SpaceIndex;
	onSave?: (fullRefresh?: boolean) => Promise<void>;
	onOpenInspector: (space: SpaceConfig, records: VaultRecord[], filePath: string) => void;
	onOpenSettings: () => void;
}

interface RatedEntry {
	rec: VaultRecord;
	stars: number;
	raw: number | null;
	dateMs: number;
	dateStr: string;
	isFav: boolean;
}

const SCORE_SPECTRUM: readonly string[] = [
	'#ef4444', '#f05252', '#f97316', '#fb923c', '#f59e0b',
	'#eab308', '#84cc16', '#4ade80', '#22c55e', '#10b981',
];

function spectrumColorForStar(starVal: number): string {
	const idx = Math.max(0, Math.min(9, Math.round(starVal * 2) - 1));
	return SCORE_SPECTRUM[idx];
}

/**
 * Redesigned Ratings View (Full-Bleed Tonal Semicircle Gauge + Spectrum Distribution):
 * - Mounts compact Filter / Sort / Search directly into Collection's Hero Band right slot (zero double-toolbar!).
 * - Zero-jump fixed-height distribution header (clicking any score bar never shifts layout!).
 */
export class RatingsPane {
	private selectedBucket: number | null = null;
	private searchQuery = '';
	private currentPage = 1;
	private lastSpaceId = '';
	private lastSelection: { spaceId: string; records: VaultRecord[] } | null = null;
	private observers: { disconnect(): void }[] = [];
	private cancelSearch: (() => void) | null = null;

	constructor(private cb: RatingsPaneCallbacks) {}

	public updateCallbacks(partial: Partial<RatingsPaneCallbacks>): void {
		Object.assign(this.cb, partial);
	}

	public destroy(): void {
		for (const obs of this.observers) obs.disconnect();
		this.observers = [];
		this.cancelSearch?.();
		this.cancelSearch = null;
	}

	public getActiveSelection(space: SpaceConfig): { records: VaultRecord[]; label: string; source: CurioActiveSelectionSource } | null {
		if (!this.lastSelection || this.lastSelection.spaceId !== space.id) return null;
		const parts: string[] = [];
		if (this.selectedBucket !== null) parts.push(`${this.selectedBucket.toFixed(1)}★`);
		const q = this.searchQuery.trim();
		if (q) parts.push(`"${q}"`);
		const suffix = parts.length > 0 ? ` (${parts.join(' · ')})` : '';
		return {
			records: this.lastSelection.records,
			label: `${space.name} · ${t('nav_ratings')}${suffix}`,
			source: 'ratings',
		};
	}

	public render(container: HTMLElement, heroRightHost?: HTMLElement): void {
		this.destroy();
		const { settings, spaceIndex } = this.cb;
		const space = settings.spaces.find(s => s.id === settings.activeSpaceId);
		if (!space) return;
		if (this.lastSpaceId !== space.id) {
			this.lastSpaceId = space.id;
			this.selectedBucket = null;
			this.searchQuery = '';
			this.currentPage = 1;
		}

		const schema = spaceIndex.getSchema(space);
		const allSpaceRecords = spaceIndex.getBaseRecords(space);
		const { views: colViews, globalFilters: colGlobalFilters, activeView } = resolveCollectionViewState(space, 'ratingsActiveViewId');
		const { field: ratingKey, scale: ratingScale } = getSpaceRatingConfig(space);
		const dateKey = space.features.diaryEndDate || space.roles.primaryDate;
		const coverKey = space.roles.coverImage;

		const wrap = container.createDiv('bc-arch-page');
		let paintResultsRef: (() => void) | null = null;
		let renderContentRef: (() => void) | null = null;

		const mountControls = (r: HTMLElement) => {
			r.empty();
			const utilRow = createCompactUtilRow(r);

			createCompactUtilSearch({
				parent: utilRow,
				placeholder: t('base_search'),
				value: this.searchQuery,
				debounceMs: 0,
				onInput: (val) => {
					this.searchQuery = val;
					this.currentPage = 1;
					paintResultsRef?.();
				},
				registerCleanup: (fn) => {
					this.cancelSearch = fn;
				},
			});

			renderViewSwitcherButton({
				parent: utilRow,
				space,
				activeView,
				schema,
				views: colViews,
				hideLayoutConfig: true,
				compactIcon: true,
				popKey: `ratings-view-${space.id}`,
				onSelectViewId: (id) => {
					space.features.ratingsActiveViewId = id;
					this.selectedBucket = null;
					this.currentPage = 1;
				},
				onSave: async (fullRefresh) => {
					await this.cb.onSave?.(fullRefresh);
				},
				rerender: () => {
					container.empty();
					this.render(container, heroRightHost);
				},
			});

			renderFilterPopoverButton(
				utilRow,
				space,
				activeView,
				schema,
				allSpaceRecords,
				async () => {
					await this.cb.onSave?.(false);
					this.selectedBucket = null;
					this.currentPage = 1;
					renderContentRef?.();
				},
				{ globalFiltersOverride: colGlobalFilters, compactIcon: true, key: `ratings-filter-${space.id}` },
			);

			renderSortPopoverButton(
				utilRow,
				activeView,
				schema,
				async () => {
					await this.cb.onSave?.(false);
					this.currentPage = 1;
					paintResultsRef?.();
				},
				false,
				{ compactIcon: true, key: `ratings-sort-${space.id}` },
			);
		};

		if (heroRightHost) {
			mountControls(heroRightHost);
		} else {
			renderPageHeroBand({
				parent: wrap,
				title: t('nav_ratings'),
				subtitle: ratingKey ? `${ratingKey} · / ${ratingScale}` : t('col_ratings_sub'),
				accentColor: 'var(--bc-hue-2)',
				renderRight: mountControls,
			});
		}

		if (!ratingKey) {
			const empty = wrap.createDiv('bc-empty-state');
			empty.createDiv({ text: t('rat_unconfigured'), cls: 'bc-empty-desc' });
			const cta = empty.createEl('button', { type: 'button', text: t('nav_settings'), cls: 'bc-btn bc-btn-accent' });
			cta.onclick = () => this.cb.onOpenSettings();
			return;
		}

		const contentHost = wrap.createDiv();

		const renderContent = () => {
			for (const obs of this.observers) obs.disconnect();
			this.observers = [];
			contentHost.empty();

			const hasActiveFilters = (countFilterRules(colGlobalFilters) + countFilterRules(activeView.filters)) > 0;
			const records = hasActiveFilters
				? QueryEngine.filterRecords(allSpaceRecords, {
					globalFilters: colGlobalFilters,
					viewFilters: activeView.filters,
					formulas: space.formulas,
				})
				: allSpaceRecords;

			const allEntries: RatedEntry[] = [];
			let ratedCount = 0;
			let rawSum = 0;
			let favCount = 0;
			let fiveStarCount = 0;
			let hasFractionalOnWideScale = false;
			const distinctRawValues = new Set<number>();

			for (const rec of records) {
				const fav = isRecordFavorite(space, rec);
				if (fav) favCount++;
				const r = extractRecordRating(rec, space);
				if (r) {
					ratedCount++;
					rawSum += r.raw;
					const roundedRaw = Math.round(r.raw * 100) / 100;
					distinctRawValues.add(roundedRaw);
					if (ratingScale > 5 && ratingScale <= 20 && !Number.isInteger(roundedRaw)) {
						hasFractionalOnWideScale = true;
					}
					const snapped = Math.max(0.5, Math.min(5, Math.round(r.stars * 2) / 2));
					if (roundedRaw >= ratingScale - 1e-6) fiveStarCount++;
					const d = dateKey ? extractDate(FormulaEngine.getRecordValue(rec, dateKey, space.formulas)) : null;
					allEntries.push({
						rec,
						stars: snapped,
						raw: roundedRaw,
						dateMs: d ? d.getTime() : 0,
						dateStr: d ? formatDateUTC(d) : '',
						isFav: fav,
					});
				}
			}

			// Use exact numeric buckets when a >5 scale (e.g. /10) has fractional ratings (e.g. 7.5, 8.5, 9.5)
			const useRawBuckets = hasFractionalOnWideScale && distinctRawValues.size <= 22;
			const buckets = new Map<number, number>();
			if (useRawBuckets) {
				const sortedKeys = [...distinctRawValues].sort((a, b) => a - b);
				for (const k of sortedKeys) buckets.set(k, 0);
				for (const e of allEntries) {
					if (e.raw !== null) buckets.set(e.raw, (buckets.get(e.raw) ?? 0) + 1);
				}
			} else {
				for (let b = 0.5; b <= 5; b += 0.5) buckets.set(b, 0);
				for (const e of allEntries) {
					buckets.set(e.stars, (buckets.get(e.stars) ?? 0) + 1);
				}
			}
			const bucketColorFor = (bucketVal: number): string =>
				spectrumColorForStar(useRawBuckets ? Math.max(0.5, Math.min(5, (bucketVal / ratingScale) * 5)) : bucketVal);
			const formatBucketLabel = (bucketVal: number): string =>
				useRawBuckets
					? (Number.isInteger(bucketVal) ? String(bucketVal) : String(Math.round(bucketVal * 100) / 100))
					: (Number.isInteger(bucketVal) ? `${bucketVal}★` : `${bucketVal}`);
			const formatBucketPill = (bucketVal: number): string =>
				useRawBuckets ? `${formatBucketLabel(bucketVal)} / ${ratingScale}` : `${bucketVal.toFixed(1)}★`;

			// ── Full-Bleed Tonal Ratings Summary + Colorful Spectrum Distribution (Zero-Jump!) ──
			const avgNum = ratedCount > 0 ? rawSum / ratedCount : 0;
			const avgStr = ratedCount > 0 ? avgNum.toFixed(2) : '—';
			const gaugeFrac = ratedCount > 0 ? Math.max(0.03, Math.min(1, avgNum / Math.max(1, ratingScale))) : 0;
			const topTierPct = ratedCount > 0 ? Math.round((fiveStarCount / ratedCount) * 100) : 0;

			const band = contentHost.createEl('section', { cls: 'bc-stats-band bc-fullbleed-band bc-rat-hero-band' });
			band.dataset.tint = 'violet';

			const bandGrid = band.createDiv('bc-rat-band-grid');

			// Left: Semicircle Gauge + Clean Compact KPIs
			const gaugeCard = bandGrid.createDiv('bc-rat-glass-card bc-rat-gauge-card');
			const svgNs = 'http://www.w3.org/2000/svg';
			const doc = gaugeCard.ownerDocument;
			const svg = doc.createElementNS(svgNs, 'svg');
			svg.setAttribute('viewBox', '0 0 180 104');
			svg.setAttribute('class', 'bc-rat-gauge-svg');

			const defs = doc.createElementNS(svgNs, 'defs');
			const gradId = `bc-rat-grad-${space.id.replace(/[^a-zA-Z0-9_-]/g, '')}`;
			const lg = doc.createElementNS(svgNs, 'linearGradient');
			lg.setAttribute('id', gradId);
			lg.setAttribute('x1', '0%');
			lg.setAttribute('y1', '0%');
			lg.setAttribute('x2', '100%');
			lg.setAttribute('y2', '0%');
			const stops: [string, string][] = [
				['0%', '#ef4444'],
				['48%', '#f59e0b'],
				['100%', '#22c55e'],
			];
			for (const [offset, color] of stops) {
				const st = doc.createElementNS(svgNs, 'stop');
				st.setAttribute('offset', offset);
				st.setAttribute('stop-color', color);
				lg.appendChild(st);
			}
			defs.appendChild(lg);
			svg.appendChild(defs);

			const trackArc = doc.createElementNS(svgNs, 'path');
			trackArc.setAttribute('d', 'M 22 90 A 68 68 0 0 1 158 90');
			trackArc.setAttribute('class', 'bc-gauge-track');
			svg.appendChild(trackArc);

			const arcLen = Math.PI * 68;
			const fillArc = doc.createElementNS(svgNs, 'path');
			fillArc.setAttribute('d', 'M 22 90 A 68 68 0 0 1 158 90');
			fillArc.setAttribute('class', 'bc-gauge-arc');
			fillArc.setAttribute('stroke', `url(#${gradId})`);
			fillArc.setAttribute('stroke-dasharray', `${(arcLen * gaugeFrac).toFixed(1)} ${arcLen.toFixed(1)}`);
			svg.appendChild(fillArc);

			const valText = doc.createElementNS(svgNs, 'text');
			valText.setAttribute('x', '90');
			valText.setAttribute('y', '78');
			valText.setAttribute('text-anchor', 'middle');
			valText.setAttribute('class', 'bc-gauge-val bc-display');
			valText.textContent = avgStr;
			svg.appendChild(valText);

			const subText = doc.createElementNS(svgNs, 'text');
			subText.setAttribute('x', '90');
			subText.setAttribute('y', '96');
			subText.setAttribute('text-anchor', 'middle');
			subText.setAttribute('class', 'bc-rat-gauge-scale bc-mono');
			subText.textContent = `/ ${ratingScale}`;
			svg.appendChild(subText);
			gaugeCard.appendChild(svg);

			const miniRow = gaugeCard.createDiv('bc-rat-mini-kpis');
			const mkMini = (lbl: string, val: string, accent: string, onClick?: () => void) => {
				const item = miniRow.createEl(onClick ? 'button' : 'div', {
					type: onClick ? 'button' : undefined,
					cls: 'bc-rat-mini-kpi',
				});
				item.style.setProperty('--bc-rk-c', accent);
				item.createDiv({ text: val, cls: 'bc-rat-mini-val bc-display' });
				item.createDiv({ text: lbl, cls: 'bc-rat-mini-lbl bc-mono' });
				if (onClick) item.onclick = onClick;
			};
			mkMini(t('rat_kpi_rated'), formatLocaleNumber(ratedCount), '#818cf8', () => selectBucket(null));
			mkMini(t('rat_kpi_five'), `${formatLocaleNumber(fiveStarCount)} (${topTierPct}%)`, '#22c55e', () => selectBucket(useRawBuckets ? ratingScale : 5));
			mkMini(t('prof_favorites'), formatLocaleNumber(favCount), '#f43f5e');

			// Right: Vivid Color-Spectrum Distribution Histogram with Fixed-Height Header Slot (Zero Layout Shift!)
			const distCard = bandGrid.createDiv('bc-rat-glass-card bc-rat-dist');
			const distHead = distCard.createDiv('bc-rat-dist-head');
			distHead.createSpan({ text: t('rat_dist_title'), cls: 'bc-mono bc-rat-dist-lbl' });
			const filterSlot = distHead.createDiv('bc-rat-filter-slot');

			const barsWrap = distCard.createDiv('bc-rat-bars');
			const maxCnt = Math.max(1, ...buckets.values());
			const barButtons = new Map<number, HTMLButtonElement>();

			const syncFilterChrome = () => {
				filterSlot.empty();
				if (this.selectedBucket !== null) {
					const clr = filterSlot.createEl('button', {
						type: 'button',
						cls: 'bc-rat-clear-pill bc-mono',
						text: `${formatBucketPill(this.selectedBucket)} ×`,
					});
					clr.style.setProperty('--bc-rk-c', bucketColorFor(this.selectedBucket));
					clr.onclick = () => selectBucket(null);
				} else {
					filterSlot.createSpan({
						text: `${formatLocaleNumber(ratedCount)} · ${ratingKey}`,
						cls: 'bc-rat-filter-hint bc-mono',
					});
				}
				for (const [bVal, btn] of barButtons.entries()) {
					btn.dataset.active = String(this.selectedBucket === bVal);
					btn.dataset.dimmed = String(this.selectedBucket !== null && this.selectedBucket !== bVal);
				}
			};

			const selectBucket = (next: number | null) => {
				this.selectedBucket = this.selectedBucket === next ? null : next;
				this.currentPage = 1;
				syncFilterChrome();
				paintResults();
			};

			for (const [bVal, cnt] of buckets.entries()) {
				const barColor = bucketColorFor(bVal);
				const col = barsWrap.createEl('button', {
					type: 'button',
					cls: 'bc-rat-bar-col',
					attr: { 'aria-label': `${formatBucketPill(bVal)} · ${cnt}` },
				});
				col.style.setProperty('--bc-bar-c', barColor);
				col.dataset.active = String(this.selectedBucket === bVal);
				col.dataset.zero = String(cnt === 0);
				col.createSpan({ text: cnt > 0 ? String(cnt) : '', cls: 'bc-rat-bar-cnt bc-mono' });
				const track = col.createDiv('bc-rat-bar-track');
				const fill = track.createDiv('bc-rat-bar-fill');
				fill.style.setProperty('--bc-bar-pct', `${cnt > 0 ? Math.max(10, Math.round((cnt / maxCnt) * 100)) : 0}%`);
				col.createSpan({ text: formatBucketLabel(bVal), cls: 'bc-rat-bar-lbl bc-mono' });
				col.onclick = () => selectBucket(bVal);
				barButtons.set(bVal, col);
			}

			const resultsHost = contentHost.createDiv();

			const paintResults = () => {
				for (const obs of this.observers) obs.disconnect();
				this.observers = [];
				resultsHost.empty();

				const q = this.searchQuery.trim().toLowerCase();
				let list = allEntries.filter(e => {
					if (this.selectedBucket !== null) {
						const entryVal = useRawBuckets ? e.raw : e.stars;
						if (entryVal !== this.selectedBucket) return false;
					}
					if (q && !e.rec.title.toLowerCase().includes(q)) return false;
					return true;
				});

				const activeSorts = activeView.sorts.filter(s => Boolean(s.property));
				list = [...list].sort((a, b) => {
					if (activeSorts.length > 0) {
						for (const rule of activeSorts) {
							const av = FormulaEngine.getRecordValue(a.rec, rule.property, space.formulas);
							const bv = FormulaEngine.getRecordValue(b.rec, rule.property, space.formulas);
							const cmp = comparePropertyValues(av, bv, rule.direction);
							if (cmp !== 0) return cmp;
						}
					}
					const aScore = a.raw ?? a.stars;
					const bScore = b.raw ?? b.stars;
					return bScore - aScore || b.dateMs - a.dateMs || a.rec.title.localeCompare(b.rec.title);
				});

				this.lastSelection = { spaceId: space.id, records: list.map(e => e.rec) };

				if (!list.length) {
					const empty = resultsHost.createDiv('bc-empty-state');
					empty.createDiv({ text: t('empty_records'), cls: 'bc-empty-desc' });
					return;
				}

				const pool = list.map(e => e.rec);
				const renderPosterCard = (e: RatedEntry): HTMLElement =>
					renderArchivePosterCard({
						rec: e.rec,
						space,
						spaceIndex,
						coverKey,
						rating: e.raw !== null ? { raw: e.raw, scale: ratingScale } : null,
						fallbackMeta: e.dateStr,
						onOpen: () => this.cb.onOpenInspector(space, pool, e.rec.filePath),
					});

				const usePagination = settings.listNavigationMode === 'pagination';
				const pageSize = Math.max(12, settings.listPageSize ?? 48);
				const totalPages = Math.max(1, Math.ceil(list.length / pageSize));
				if (this.currentPage > totalPages) this.currentPage = totalPages;

				if (usePagination) {
					const grid = resultsHost.createDiv('bc-rat-grid');
					const start = (this.currentPage - 1) * pageSize;
					const end = Math.min(list.length, start + pageSize);
					const frag = createFragment();
					for (let i = start; i < end; i++) frag.appendChild(renderPosterCard(list[i]));
					grid.appendChild(frag);
					if (totalPages > 1) {
						renderPaginationBar({
							parent: resultsHost,
							currentPage: this.currentPage,
							totalItems: list.length,
							pageSize,
							onPageChange: (nextPage) => {
								this.currentPage = nextPage;
								paintResults();
								const ws = container.closest('.bc-workspace');
								if (ws) ws.scrollTop = 0;
							},
						});
					}
				} else {
					renderVirtualPosterGrid({
						parent: resultsHost,
						items: list,
						cardMinWidth: 142,
						gapPx: 16,
						aspectRatio: 1.5,
						extraRowHeight: 58,
						heightGroup: 'poster-row',
						getItemKey: (e) => e.rec.filePath,
						renderItem: (e) => renderPosterCard(e),
						registerObserver: (obs) => this.observers.push(obs),
					});
				}
			};

			paintResultsRef = paintResults;
			syncFilterChrome();
			paintResults();
		};

		renderContentRef = renderContent;
		renderContent();
	}
}
