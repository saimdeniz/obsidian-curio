import type { CurioSettings, DiaryLayoutMode, SpaceConfig, VaultRecord } from '../types';
import type { SpaceIndex } from '../core/SpaceIndex';
import {
	closePopoverForHost,
	createCompactUtilButton,
	createCompactUtilMenuButton,
	createCompactUtilRow,
	createCompactUtilSearch,
	createEditorialSegmented,
	createIcon,
	openPropertyPickerPopover,
	renderPaginationBar,
} from '../ui/primitives';
import {
	applyPosterDisplayVars,
	openPosterDisplayPopover,
} from '../ui/primitives/PosterDisplayPopover';
import { t, tList } from '../i18n';
import { resolveSpacePosterStyle } from './calendar/CalendarHelpers';
import {
	buildDiaryEventStream,
	MAX_DIARY_COLUMNS,
	parseDiaryRecords,
	resolveDiaryInProgressRuleLabel,
	type DiaryColumnMeta,
	type DiarySortMode,
	type DiaryTimelineMode,
	type ParsedDiaryRecord,
} from './diary/DiaryIndex';
import { resolveOnThisDay } from './home/HomeHelpers';
import {
	renderDiaryInProgressSection,
	renderDiaryOnThisDaySection,
} from './diary/DiaryRowRenderer';
import { openDiaryInProgressConfigPopover } from './diary/DiaryInProgressPopover';
import { renderDiaryLedgerView } from './diary/DiaryLedgerView';
import { renderDiaryPosterView } from './diary/DiaryPosterView';
import { renderDiaryHeatmapBar } from './diary/DiaryHeatmapBar';
import { renderPageHeroBand } from '../ui/PageHeroBand';

export interface DiaryPaneCallbacks {
	settings: CurioSettings;
	spaceIndex: SpaceIndex;
	onSave?: (fullRefresh?: boolean) => Promise<void>;
	onOpenSettings: () => void;
	onOpenFile: (filePath: string) => void;
	onOpenInspector: (space: SpaceConfig, records: VaultRecord[], filePath: string) => void;
}

/**
 * Editorial History (Diary) UI Controller:
 * - Supports both Ledger (DiaryLedgerView) and Poster History (DiaryPosterView)
 * - Dynamic per-Space Rating property normalized mathematically to 5-star with half-stars
 * - Sortable by Date or Rating with progressive BatchLoader / Pagination
 */
export class DiaryPane {
	private selectedYear: number | 'all' = 'all';
	private selectedMonth: number | null = null;
	private timelineMode: DiaryTimelineMode = 'completed';
	private sortMode: DiarySortMode = 'date-desc';
	private searchQuery = '';
	private showAllInProgress = false;
	private showAllOnThisDay = false;
	private onThisDayCollapsed = false;
	private inProgressCollapsed = false;
	private heatmapCollapsed = false;
	private observers: IntersectionObserver[] = [];
	private cancelSearch: (() => void) | null = null;
	private currentPage = 1;
	private lastSpaceId = '';

	private cacheKey = '';
	private cachedParsed: ParsedDiaryRecord[] = [];
	private cachedCols: DiaryColumnMeta[] = [];

	constructor(private cb: DiaryPaneCallbacks) {}

	updateCallbacks(partial: Partial<DiaryPaneCallbacks>): void {
		Object.assign(this.cb, partial);
	}

	public focusRecord(title: string): void {
		this.selectedYear = 'all';
		this.selectedMonth = null;
		this.searchQuery = title.trim();
		this.currentPage = 1;
	}

	public destroy(): void {
		this.clearObservers();
		this.cancelSearch?.();
		this.cancelSearch = null;
	}

	private clearObservers(): void {
		for (const obs of this.observers) obs.disconnect();
		this.observers = [];
	}

	private ensureIndex(space: SpaceConfig, records: VaultRecord[], startKey?: string, endKey?: string) {
		const hasExplicit = Array.isArray(space.features.diaryDisplayFields);
		const userCols = (space.features.diaryDisplayFields ?? []).slice(0, MAX_DIARY_COLUMNS);
		const ratingKey = space.features.diaryRatingField ?? '';
		const ratingScale = space.features.diaryRatingScale ?? 10;
		const inProgKey = `${space.features.diaryInProgressMode ?? 'date_span'}:${space.features.diaryInProgressField ?? ''}:${space.features.diaryInProgressValue ?? ''}`;
		const indexVersion = (this.cb.spaceIndex as { getVersion?: () => number }).getVersion?.() ?? 0;
		const key = [
			space.id, indexVersion, startKey ?? '', endKey ?? '', ratingKey, ratingScale,
			hasExplicit ? 'exp' : 'auto', userCols.join(','), inProgKey,
			records.length, records[0]?.filePath ?? '', records[records.length - 1]?.filePath ?? '',
		].join('|');

		if (this.cacheKey !== key) {
			const res = parseDiaryRecords(space, records, this.cb.spaceIndex.getSchema(space), startKey, endKey);
			this.cacheKey = key;
			this.cachedParsed = res.parsed;
			this.cachedCols = res.columns;
		}
		return { parsed: this.cachedParsed, columns: this.cachedCols };
	}

	render(container: HTMLElement): void {
		this.clearObservers();
		this.cancelSearch?.();
		this.cancelSearch = null;
		const studioRoot = container.closest<HTMLElement>('.curio-studio');
		const isMobileMode = (): boolean =>
			(studioRoot ?? container.closest<HTMLElement>('.curio-studio'))?.dataset.uiMode === 'mobile'
			|| Boolean(container.closest('.bc-mobile-mode'));

		const { settings, spaceIndex } = this.cb;
		const space = settings.spaces.find(s => s.id === settings.activeSpaceId);
		if (!space) return;
		if (this.lastSpaceId !== space.id) {
			this.lastSpaceId = space.id;
			this.searchQuery = '';
			this.selectedYear = 'all';
			this.selectedMonth = null;
			this.currentPage = 1;
		}

		const startKey = space.features.diaryStartDate;
		const endKey = space.features.diaryEndDate;
		const coverKey = space.roles.coverImage;
		const showInProgress = space.features.diaryShowInProgress ?? true;
		const layout: DiaryLayoutMode = space.features.diaryLayout ?? 'ledger';
		const ratingKey = space.features.diaryRatingField;
		const ratingScale = space.features.diaryRatingScale ?? 10;

		const wrap = container.createDiv('bc-diary-container');
		const datePairSub = startKey && endKey ? `${startKey} → ${endKey}` : (endKey || startKey || '');
		let pillHost!: HTMLElement;
		let heroRightEl!: HTMLElement;
		renderPageHeroBand({
			parent: wrap,
			title: t('nav_diary'),
			subtitle: datePairSub,
			renderRight: (r) => {
				heroRightEl = r;
				pillHost = r.createDiv('bc-s-49 bc-diary-filter-pill-host');
			},
		});

		const subbar = wrap.createDiv('bc-subbar bc-diary-subbar bc-action-band bc-fullbleed-band');
		const subLeft = subbar.createDiv('bc-subbar-left');

		if (!startKey && !endKey) {
			const empty = wrap.createDiv('bc-empty-state');
			empty.createDiv({ text: t('diary_unconfigured'), cls: 'bc-empty-desc' });
			const cta = empty.createEl('button', { type: 'button', text: t('nav_settings'), cls: 'bc-btn bc-btn-accent' });
			cta.onclick = () => this.cb.onOpenSettings();
			return;
		}

		if (!startKey && this.timelineMode !== 'completed') this.timelineMode = 'completed';
		if (!endKey && startKey) this.timelineMode = 'started';

		const records = spaceIndex.getBaseRecords(space);
		const initialIdx = this.ensureIndex(space, records, startKey, endKey);
		let activeParsed = initialIdx.parsed;
		let activeColumns = initialIdx.columns;

		const subRight = subbar.createDiv('bc-subbar-right bc-diary-tools');

		if (startKey && endKey) {
			createEditorialSegmented<DiaryTimelineMode>({
				parent: subLeft,
				value: this.timelineMode,
				options: [
					{ value: 'completed', label: t('diary_mode_completed') },
					{ value: 'started',   label: t('diary_mode_started') },
					{ value: 'both',      label: t('diary_mode_both') },
				],
				onChange: (mode) => { this.timelineMode = mode; this.currentPage = 1; rebuildAll(); },
			});
		}

		const sortOptions: { value: DiarySortMode; label: string }[] = [
			{ value: 'date-desc', label: t('hist_sort_date_desc') },
			{ value: 'date-asc',  label: t('hist_sort_date_asc') },
			...(ratingKey ? [
				{ value: 'rating-desc' as DiarySortMode, label: t('hist_sort_rating_desc') },
				{ value: 'rating-asc' as DiarySortMode,  label: t('hist_sort_rating_asc') },
			] : []),
		];
		if (!ratingKey && (this.sortMode === 'rating-desc' || this.sortMode === 'rating-asc')) {
			this.sortMode = 'date-desc';
		}

		const utilRow = createCompactUtilRow(subRight, 'is-end');

		createCompactUtilMenuButton<DiarySortMode>({
			parent: utilRow,
			key: 'diary-sort',
			icon: 'arrow-up-down',
			label: t('base_sort'),
			menuTitle: t('base_sort'),
			width: '216px',
			mono: true,
			options: sortOptions,
			getValue: () => this.sortMode,
			defaultValue: 'date-desc',
			onSelect: (val) => {
				this.sortMode = val;
				this.currentPage = 1;
				renderBody();
			},
		});

		const yearHost = utilRow.createDiv('bc-diary-year-slot');

		createCompactUtilSearch({
			parent: heroRightEl,
			cls: 'bc-diary-search bc-mobile-search-slot',
			placeholder: t('base_search'),
			value: this.searchQuery,
			debounceMs: 0,
			onInput: (val) => {
				this.searchQuery = val;
				this.currentPage = 1;
				renderBody();
			},
			registerCleanup: (fn) => {
				this.cancelSearch = fn;
			},
		});

		const heatmapHost = wrap.createEl('section', { cls: 'bc-diary-hm-host bc-stats-band bc-fullbleed-band bc-diary-band' });
		heatmapHost.dataset.tint = 'indigo';
		const ledgerHost = wrap.createDiv('bc-diary-bands');

		// Customizable Ledger Columns picker (up to 4 user-chosen note/formula properties)
		if (layout === 'ledger') {
			const schema = spaceIndex.getSchema(space);
			const candidateCols = schema.filter(p =>
				(p.kind === 'note' || p.kind === 'formula') &&
				p.key !== startKey &&
				p.key !== endKey &&
				p.key !== ratingKey &&
				p.key !== coverKey &&
				p.key !== 'title',
			);
			createCompactUtilButton({
				parent: utilRow,
				icon: 'columns-3',
				label: t('hist_columns_btn'),
				active: Array.isArray(space.features.diaryDisplayFields) && space.features.diaryDisplayFields.length > 0,
				hasMenu: true,
				onClick: (e, handle) => {
					e.stopPropagation();
					const popKey = `diary-cols-${space.id}`;
					if (closePopoverForHost(handle.el, popKey)) return;
					openPropertyPickerPopover({
						host: handle.el,
						key: popKey,
						title: `${t('set_diary_columns')} (${MAX_DIARY_COLUMNS})`,
						align: 'right',
						width: '268px',
						maxSelected: MAX_DIARY_COLUMNS,
						items: () => candidateCols.map(p => ({ key: p.key, label: p.key, type: p.type })),
						getSelected: () => activeColumns.map(c => c.key),
						onToggle: async (key, checked) => {
							const cur = activeColumns.map(c => c.key);
							if (checked) {
								if (!cur.includes(key)) {
									if (cur.length >= MAX_DIARY_COLUMNS) return;
									cur.push(key);
								}
							} else {
								const idx = cur.indexOf(key);
								if (idx >= 0) cur.splice(idx, 1);
							}
							space.features.diaryDisplayFields = cur;
							handle.setActive(cur.length > 0);
							this.cacheKey = '';
							const next = this.ensureIndex(space, records, startKey, endKey);
							activeParsed = next.parsed;
							activeColumns = next.columns;
							cachedStream = null;
							renderBody();
							await this.cb.onSave?.(false);
						},
						onReset: async () => {
							space.features.diaryDisplayFields = undefined;
							handle.setActive(false);
							this.cacheKey = '';
							const next = this.ensureIndex(space, records, startKey, endKey);
							activeParsed = next.parsed;
							activeColumns = next.columns;
							cachedStream = null;
							renderBody();
							await this.cb.onSave?.(false);
						},
						isResetDisabled: () => space.features.diaryDisplayFields === undefined,
					});
				},
			});
		}

		// Unified Display Popover (Ledger <-> Poster History + live Card Size, Cover/Contain, Aspect Ratio!)
		const isDisplayCustomized = () =>
			(space.features.diaryLayout ?? 'ledger') !== 'ledger' || Boolean(space.features.diaryPosterStyle);
		const dispTooltip = `${t('hist_display_btn')}: ${layout === 'posters' ? t('hist_layout_posters') : t('hist_layout_ledger')}`;
		createCompactUtilButton({
			parent: utilRow,
			icon: 'sliders-horizontal',
			label: t('hist_display_btn'),
			tooltip: dispTooltip,
			active: isDisplayCustomized(),
			hasMenu: true,
			onClick: (e, handle) => {
				e.stopPropagation();
				const curLayout: DiaryLayoutMode = space.features.diaryLayout ?? 'ledger';
				const cur = resolveSpacePosterStyle(space, space.features.diaryPosterStyle);
				const applyLive = (st: typeof cur) => {
					applyPosterDisplayVars(ledgerHost, 'hist', st);
				};
				openPosterDisplayPopover<DiaryLayoutMode>({
					host: handle.el,
					align: 'right',
					width: '258px',
					value: cur,
					layoutMode: {
						label: t('set_diary_layout'),
						value: curLayout,
						closeOnChange: true,
						options: [
							{ value: 'ledger',  label: t('hist_layout_ledger') },
							{ value: 'posters', label: t('hist_layout_posters') },
						],
						onChange: async (nextLay) => {
							space.features.diaryLayout = nextLay;
							await this.cb.onSave?.(false);
							container.empty();
							this.render(container);
						},
					},
					showPosterControls: curLayout === 'posters',
					cardSize: { min: 100, max: 220, step: 4 },
					aspectRatio: { min: 0.6, max: 2.0, step: 0.05 },
					onInput: (next) => {
						space.features.diaryPosterStyle = { ...next };
						applyLive(next);
						handle.setActive(isDisplayCustomized());
					},
					onChange: async (next) => {
						space.features.diaryPosterStyle = { ...next };
						applyLive(next);
						handle.setActive(isDisplayCustomized());
						await this.cb.onSave?.(false);
					},
					resetToDefault: curLayout === 'posters' ? {
						label: t('hist_display_reset'),
						visible: Boolean(space.features.diaryPosterStyle),
						onReset: async () => {
							space.features.diaryPosterStyle = undefined;
							applyLive(resolveSpacePosterStyle(space));
							handle.setActive(isDisplayCustomized());
							await this.cb.onSave?.(false);
						},
					} : undefined,
				});
			},
		});

		const monthsShort = tList('months_short');
		const fmtShort = (d: Date) => `${monthsShort[d.getUTCMonth()]} ${String(d.getUTCDate()).padStart(2, '0')}`;
		const today = new Date();
		const hasSpanCol = Boolean(startKey && endKey);
		const hasRatingCol = Boolean(ratingKey);

		const getLedgerGridTemplate = () => {
			const colWidths = activeColumns.map(c => c.type === 'boolean' ? '56px' : c.type === 'number' ? '76px' : '118px');
			return [
				'58px',
				'44px',
				'minmax(180px, 1fr)',
				...(hasSpanCol ? ['144px'] : []),
				...(hasRatingCol ? ['92px'] : []),
				...colWidths,
				'26px',
			].join(' ');
		};

		const renderFilterPill = () => {
			pillHost.empty();
			if (this.selectedYear !== 'all') {
				const label = this.selectedMonth !== null
					? `${monthsShort[this.selectedMonth - 1]} ${this.selectedYear}`
					: String(this.selectedYear);
				const pill = pillHost.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-ghost bc-mono' });
				pill.createSpan({ text: label });
				createIcon(pill, 'x', 12);
				pill.dataset.signal = 'true';
				pill.classList.add('bc-s-101');
				pill.onclick = () => {
					if (this.selectedMonth !== null) this.selectedMonth = null;
					else this.selectedYear = 'all';
					this.currentPage = 1;
					rebuildAll();
				};
			}
		};

		type DiaryEventStream = ReturnType<typeof buildDiaryEventStream>;
		let cachedStreamKey = '';
		let cachedStream: DiaryEventStream | null = null;
		const getStream = (): DiaryEventStream => {
			const key = `${this.timelineMode}|${this.sortMode}`;
			if (!cachedStream || cachedStreamKey !== key) {
				cachedStreamKey = key;
				cachedStream = buildDiaryEventStream(activeParsed, this.timelineMode, this.sortMode);
			}
			return cachedStream;
		};

		const rebuildYearDropdown = (stream: DiaryEventStream) => {
			yearHost.empty();
			const { events, yearCounts } = stream;
			const years = [...yearCounts.keys()].sort((a, b) => b - a);
			if (this.selectedYear !== 'all' && !yearCounts.has(this.selectedYear)) {
				this.selectedYear = 'all';
				this.selectedMonth = null;
			}
			if (years.length <= 1) return;

			createCompactUtilMenuButton({
				parent: yearHost,
				key: 'diary-year',
				icon: 'calendar',
				label: t('diary_all_years'),
				menuTitle: t('diary_all_years'),
				width: '188px',
				mono: true,
				options: [
					{ value: 'all', label: t('diary_all_years'), meta: String(events.length) },
					...years.map(y => ({ value: String(y), label: String(y), meta: String(yearCounts.get(y) ?? 0) })),
				],
				getValue: () => String(this.selectedYear),
				defaultValue: 'all',
				onSelect: (val) => {
					this.selectedYear = val === 'all' ? 'all' : Number(val);
					this.selectedMonth = null;
					this.currentPage = 1;
					rebuildAll();
				},
			});
		};

		const toggleMonthFilter = (yr: number, mo: number) => {
			if (this.selectedYear === yr && this.selectedMonth === mo) this.selectedMonth = null;
			else { this.selectedYear = yr; this.selectedMonth = mo; }
			this.currentPage = 1;
			rebuildAll();
		};

		const toggleYearFilter = (yr: number) => {
			if (this.selectedYear === yr && this.selectedMonth === null) this.selectedYear = 'all';
			else { this.selectedYear = yr; this.selectedMonth = null; }
			this.currentPage = 1;
			rebuildAll();
		};

		const renderBody = (precomputed?: DiaryEventStream) => {
			this.clearObservers();
			ledgerHost.empty();
			renderFilterPill();

			const { inProgress: rawInProg, events: rawEvents } = precomputed ?? getStream();
			const q = this.searchQuery.trim().toLowerCase();
			const inProgress = q ? rawInProg.filter(p => p.haystack.includes(q)) : rawInProg;
			const visibleEvents = rawEvents.filter(ev => {
				if (this.selectedYear !== 'all' && ev.anchorDate.getUTCFullYear() !== this.selectedYear) return false;
				if (this.selectedMonth !== null && (ev.anchorDate.getUTCMonth() + 1) !== this.selectedMonth) return false;
				return !q || ev.haystack.includes(q);
			});

			const isPaginated = settings.listNavigationMode === 'pagination';
			const pageSize = Math.max(1, Math.floor(settings.listPageSize ?? 48));
			if (isPaginated) {
				const totalPages = Math.max(1, Math.ceil(visibleEvents.length / pageSize));
				this.currentPage = Math.max(1, Math.min(this.currentPage, totalPages));
			}

			const onThisDayRes = (!q && this.selectedYear === 'all' && this.selectedMonth === null && (!isPaginated || this.currentPage === 1))
				? resolveOnThisDay({ space, records, dateField: endKey || startKey || space.roles.primaryDate, today })
				: { field: undefined, hits: [] };

			const hasInProgBand = showInProgress && this.selectedYear === 'all' && this.selectedMonth === null && inProgress.length > 0 && this.timelineMode !== 'started';
			const showInProgBand = hasInProgBand && (!isPaginated || this.currentPage === 1);
			if (!hasInProgBand && !visibleEvents.length && !onThisDayRes.hits.length) {
				ledgerHost.createDiv('bc-empty-state').createDiv({ text: t('empty_diary'), cls: 'bc-empty-desc' });
				return;
			}

			const seen = new Set<string>();
			const allOrdered: VaultRecord[] = [];
			const pushRec = (r: VaultRecord) => { if (!seen.has(r.filePath)) { seen.add(r.filePath); allOrdered.push(r); } };
			if (hasInProgBand) inProgress.forEach(x => pushRec(x.rec));
			visibleEvents.forEach(x => pushRec(x.rec));

			if (onThisDayRes.hits.length > 0) {
				const otdBand = ledgerHost.createEl('section', { cls: 'bc-stats-band bc-fullbleed-band bc-diary-band' });
				otdBand.dataset.tint = 'violet';
				renderDiaryOnThisDaySection({
					parent: otdBand,
					layout,
					space,
					spaceIndex,
					hits: onThisDayRes.hits,
					dateField: onThisDayRes.field,
					coverKey,
					collapsed: this.onThisDayCollapsed,
					today,
					ledgerGridTemplate: getLedgerGridTemplate(),
					hasSpanCol,
					hasRatingCol,
					columns: activeColumns,
					isMobileMode: isMobileMode(),
					showAllOnThisDay: this.showAllOnThisDay,
					onExpandAllOnThisDay: () => {
						this.showAllOnThisDay = true;
						renderBody(precomputed ?? getStream());
					},
					onFilterMonth: (yr, mo) => {
						this.selectedYear = yr;
						this.selectedMonth = mo;
						this.currentPage = 1;
						rebuildAll();
					},
					onFilterYear: (yr) => {
						this.selectedYear = yr;
						this.selectedMonth = null;
						this.currentPage = 1;
						rebuildAll();
					},
					onToggleCollapse: () => {
						this.onThisDayCollapsed = !this.onThisDayCollapsed;
						renderBody(precomputed ?? getStream());
					},
					onOpenInspector: this.cb.onOpenInspector,
				});
			}

			if (showInProgBand) {
				const inProgBand = ledgerHost.createEl('section', { cls: `bc-stats-band bc-fullbleed-band bc-diary-band${this.inProgressCollapsed ? ' is-collapsed' : ''}` });
				inProgBand.dataset.tint = 'charcoal';
				renderDiaryInProgressSection({
					parent: inProgBand,
					layout,
					space,
					spaceIndex,
					inProgress,
					allOrdered,
					coverKey,
					ruleLabel: resolveDiaryInProgressRuleLabel(space, startKey),
					collapsed: this.inProgressCollapsed,
					showAllInProgress: this.showAllInProgress,
					fmtShort,
					today,
					ledgerGridTemplate: getLedgerGridTemplate(),
					hasSpanCol,
					hasRatingCol,
					columns: activeColumns,
					isMobileMode: isMobileMode(),
					onOpenInspector: this.cb.onOpenInspector,
					onConfigureRule: (anchor) => openDiaryInProgressConfigPopover({
						anchor,
						space,
						spaceIndex,
						startKey,
						endKey,
						onInvalidateCache: () => { this.cacheKey = ''; },
						onSave: this.cb.onSave,
						onRebuildAll: rebuildAll,
						onHideSection: async () => {
							await this.cb.onSave?.(false);
							container.empty();
							this.render(container);
						},
					}),
					onToggleCollapse: () => {
						this.inProgressCollapsed = !this.inProgressCollapsed;
						renderBody(precomputed ?? getStream());
					},
					onExpandAll: () => { this.showAllInProgress = true; renderBody(); },
				});
			}
			if (!visibleEvents.length) return;

			const activeEvents = isPaginated
				? visibleEvents.slice((this.currentPage - 1) * pageSize, this.currentPage * pageSize)
				: visibleEvents;

			const historyBand = ledgerHost.createEl('section', { cls: 'bc-stats-band bc-fullbleed-band bc-diary-band' });
			historyBand.dataset.tint = 'teal';

			const appendBottomPagination = () => {
				if (!isPaginated) return;
				renderPaginationBar({
					parent: historyBand,
					currentPage: this.currentPage,
					totalItems: visibleEvents.length,
					pageSize,
					onPageChange: (nextPage) => {
						this.currentPage = nextPage;
						renderBody(precomputed ?? getStream());
						const scroller = ledgerHost.closest('.bc-workspace');
						if (scroller) scroller.scrollTop = 0;
					},
				});
			};

			if (layout === 'posters') {
				renderDiaryPosterView({
					parent: historyBand,
					space,
					spaceIndex,
					events: activeEvents,
					allOrdered,
					sortMode: this.sortMode,
					registerObserver: (obs) => this.observers.push(obs),
					onFilterMonth: toggleMonthFilter,
					onFilterYear: toggleYearFilter,
					onOpenInspector: this.cb.onOpenInspector,
				});
				appendBottomPagination();
				return;
			}

			renderDiaryLedgerView({
				parent: historyBand,
				space,
				spaceIndex,
				visibleEvents,
				activeEvents,
				allOrdered,
				activeColumns,
				ledgerGridTemplate: getLedgerGridTemplate(),
				hasSpanCol,
				hasRatingCol,
				coverKey,
				ratingScale,
				timelineMode: this.timelineMode,
				sortMode: this.sortMode,
				selectedYear: this.selectedYear,
				selectedMonth: this.selectedMonth,
				isPaginated,
				isMobileMode: isMobileMode(),
				today,
				fmtShort,
				registerObserver: (obs) => this.observers.push(obs),
				onFilterMonth: toggleMonthFilter,
				onFilterYear: toggleYearFilter,
				onOpenInspector: this.cb.onOpenInspector,
				onOpenFile: this.cb.onOpenFile,
				appendBottomPagination,
			});
		};

		const renderHeatmapOnly = (stream: ReturnType<typeof getStream>) => {
			heatmapHost.dataset.tint = this.heatmapCollapsed ? 'charcoal' : 'indigo';
			heatmapHost.classList.toggle('is-collapsed', this.heatmapCollapsed);
			renderDiaryHeatmapBar({
				host: heatmapHost,
				stream: stream.events,
				selectedYear: this.selectedYear,
				selectedMonth: this.selectedMonth,
				collapsed: this.heatmapCollapsed,
				onToggleCollapsed: () => {
					this.heatmapCollapsed = !this.heatmapCollapsed;
					renderHeatmapOnly(stream);
				},
				onSelectYear: (yr) => {
					this.selectedYear = yr;
					this.selectedMonth = null;
					this.currentPage = 1;
					rebuildAll();
				},
				onSelectMonth: toggleMonthFilter,
			});
		};

		const rebuildAll = () => {
			const stream = getStream();
			rebuildYearDropdown(stream);
			renderHeatmapOnly(stream);
			renderBody(stream);
		};
		rebuildAll();
	}
}
