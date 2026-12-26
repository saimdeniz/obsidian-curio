import type { CurioSettings, SpaceConfig, VaultRecord } from '../../types';
import type { SpaceIndex } from '../../core/SpaceIndex';
import { FormulaEngine } from '../../core/FormulaEngine';
import { extractDate, formatDateUTC } from '../../core/DateUtils';
import { extractRecordRating, getSpaceRatingConfig } from '../../core/RatingUtils';
import { isRecordFavorite } from '../../core/FavoritesUtils';
import { renderArchivePosterCard } from '../../ui/ArchivePosterCard';
import { renderPageHeroBand } from '../../ui/PageHeroBand';
import {
	createCompactUtilMenuButton,
	createCompactUtilRow,
	createCompactUtilSearch,
	renderPaginationBar,
	renderVirtualPosterGrid,
} from '../../ui/primitives';
import type { CurioActiveSelectionSource } from '../../core/ExtensionRegistry';
import { formatLocaleNumber, t } from '../../i18n';

export interface RatingsPaneCallbacks {
	settings: CurioSettings;
	spaceIndex: SpaceIndex;
	onOpenInspector: (space: SpaceConfig, records: VaultRecord[], filePath: string) => void;
	onOpenSettings: () => void;
}

type RatingsSort = 'rating_desc' | 'rating_asc' | 'date_desc' | 'title_asc';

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
 * - Mounts compact Sort / Layout / Search directly into Collection's Hero Band right slot (zero double-toolbar!).
 * - Zero-jump fixed-height distribution header (clicking any score bar never shifts layout!).
 */
export class RatingsPane {
	private sort: RatingsSort = 'rating_desc';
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

		const records = spaceIndex.getBaseRecords(space);
		const { field: ratingKey, scale: ratingScale } = getSpaceRatingConfig(space);
		const dateKey = space.features.diaryEndDate || space.roles.primaryDate;
		const coverKey = space.roles.coverImage;

		const allEntries: RatedEntry[] = [];
		const buckets = new Map<number, number>();
		for (let b = 0.5; b <= 5; b += 0.5) buckets.set(b, 0);

		let ratedCount = 0;
		let rawSum = 0;
		let favCount = 0;
		let fiveStarCount = 0;

		for (const rec of records) {
			const fav = isRecordFavorite(space, rec);
			if (fav) favCount++;
			const r = extractRecordRating(rec, space);
			if (r) {
				ratedCount++;
				rawSum += r.raw;
				const snapped = Math.max(0.5, Math.min(5, Math.round(r.stars * 2) / 2));
				buckets.set(snapped, (buckets.get(snapped) ?? 0) + 1);
				if (snapped >= 5) fiveStarCount++;
				const d = dateKey ? extractDate(FormulaEngine.getRecordValue(rec, dateKey, space.formulas)) : null;
				allEntries.push({
					rec,
					stars: snapped,
					raw: r.raw,
					dateMs: d ? d.getTime() : 0,
					dateStr: d ? formatDateUTC(d) : '',
					isFav: fav,
				});
			}
		}

		const wrap = container.createDiv('bc-arch-page');

		const sortOptions: { value: RatingsSort; label: string }[] = [
			{ value: 'rating_desc', label: t('hist_sort_rating_desc') },
			{ value: 'rating_asc', label: t('hist_sort_rating_asc') },
			{ value: 'date_desc', label: t('hist_sort_date_desc') },
			{ value: 'title_asc', label: t('edit_shelf_sort_title') },
		];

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
					paintResults();
				},
				registerCleanup: (fn) => {
					this.cancelSearch = fn;
				},
			});

			createCompactUtilMenuButton<RatingsSort>({
				parent: utilRow,
				key: 'ratings-sort',
				icon: 'arrow-up-down',
				label: t('base_sort'),
				menuTitle: t('base_sort'),
				width: '216px',
				mono: true,
				options: sortOptions,
				getValue: () => this.sort,
				defaultValue: 'rating_desc',
				onSelect: (next) => {
					this.sort = next;
					this.currentPage = 1;
					paintResults();
				},
			});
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

		// ── Full-Bleed Tonal Ratings Summary + Colorful Spectrum Distribution (Zero-Jump!) ──
		const avgNum = ratedCount > 0 ? rawSum / ratedCount : 0;
		const avgStr = ratedCount > 0 ? avgNum.toFixed(2) : '—';
		const gaugeFrac = ratedCount > 0 ? Math.max(0.03, Math.min(1, avgNum / Math.max(1, ratingScale))) : 0;
		const topTierPct = ratedCount > 0 ? Math.round((fiveStarCount / ratedCount) * 100) : 0;

		const band = wrap.createEl('section', { cls: 'bc-stats-band bc-fullbleed-band bc-rat-hero-band' });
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
		mkMini(t('rat_kpi_five'), `${formatLocaleNumber(fiveStarCount)} (${topTierPct}%)`, '#22c55e', () => selectBucket(5));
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
					text: `${this.selectedBucket.toFixed(1)}★ ×`,
				});
				clr.style.setProperty('--bc-rk-c', spectrumColorForStar(this.selectedBucket));
				clr.onclick = () => selectBucket(null);
			} else {
				filterSlot.createSpan({
					text: `${formatLocaleNumber(ratedCount)} · ${ratingKey}`,
					cls: 'bc-rat-filter-hint bc-mono',
				});
			}
			for (const [starVal, btn] of barButtons.entries()) {
				btn.dataset.active = String(this.selectedBucket === starVal);
				btn.dataset.dimmed = String(this.selectedBucket !== null && this.selectedBucket !== starVal);
			}
		};

		const selectBucket = (next: number | null) => {
			this.selectedBucket = this.selectedBucket === next ? null : next;
			this.currentPage = 1;
			syncFilterChrome();
			paintResults();
		};

		for (const [starVal, cnt] of buckets.entries()) {
			const barColor = spectrumColorForStar(starVal);
			const col = barsWrap.createEl('button', {
				type: 'button',
				cls: 'bc-rat-bar-col',
				attr: { title: `${starVal.toFixed(1)}★ · ${cnt}` },
			});
			col.style.setProperty('--bc-bar-c', barColor);
			col.dataset.active = String(this.selectedBucket === starVal);
			col.dataset.zero = String(cnt === 0);
			col.createSpan({ text: cnt > 0 ? String(cnt) : '', cls: 'bc-rat-bar-cnt bc-mono' });
			const track = col.createDiv('bc-rat-bar-track');
			const fill = track.createDiv('bc-rat-bar-fill');
			fill.style.setProperty('--bc-bar-pct', `${cnt > 0 ? Math.max(10, Math.round((cnt / maxCnt) * 100)) : 0}%`);
			col.createSpan({ text: Number.isInteger(starVal) ? `${starVal}★` : `${starVal}`, cls: 'bc-rat-bar-lbl bc-mono' });
			col.onclick = () => selectBucket(starVal);
			barButtons.set(starVal, col);
		}

		const resultsHost = wrap.createDiv();

		const paintResults = () => {
			for (const obs of this.observers) obs.disconnect();
			this.observers = [];
			resultsHost.empty();

			const q = this.searchQuery.trim().toLowerCase();
			let list = allEntries.filter(e => {
				if (this.selectedBucket !== null && e.stars !== this.selectedBucket) return false;
				if (q && !e.rec.title.toLowerCase().includes(q)) return false;
				return true;
			});

			list = [...list].sort((a, b) => {
				if (this.sort === 'rating_desc') return b.stars - a.stars || b.dateMs - a.dateMs || a.rec.title.localeCompare(b.rec.title);
				if (this.sort === 'rating_asc') return a.stars - b.stars || b.dateMs - a.dateMs || a.rec.title.localeCompare(b.rec.title);
				if (this.sort === 'date_desc') return b.dateMs - a.dateMs || b.stars - a.stars;
				return a.rec.title.localeCompare(b.rec.title);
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

		syncFilterChrome();
		paintResults();
	}
}
