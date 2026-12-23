import type { CurioSettings, DiaryLayoutMode, SpaceConfig, VaultRecord } from '../types';
import type { SpaceIndex } from '../core/SpaceIndex';
import { daysBetweenInclusive, formatDateUTC, getIsoWeekdayIndex } from '../core/DateUtils';
import { appendStarRating } from '../core/RatingUtils';
import {
	attachBatchLoader,
	closePopoverForHost,
	createAnchoredPopover,
	createEditorialDropdown,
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
	appendDiaryTypedCell,
	renderDiaryInProgressSection,
	renderDiaryOnThisDaySection,
} from './diary/DiaryRowRenderer';
import { renderDiaryPosterView } from './diary/DiaryPosterView';
import { renderDiaryHeatmapBar } from './diary/DiaryHeatmapBar';
import { renderPageHeroBand } from '../ui/PageHeroBand';

const DIARY_BATCH_SIZE = 40;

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
 * - Supports both Ledger (Letterboxd style) and Poster History (Trakt History style)
 * - Dynamic per-Space Rating property normalized mathematically to 5★ with half-stars
 * - Sortable by Date or Rating with progressive BatchLoader scrolling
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
	private searchRaf: number | null = null;
	private rafWin: Window | null = null;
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
		if (this.searchRaf !== null) {
			(this.rafWin ?? window).cancelAnimationFrame(this.searchRaf);
			this.searchRaf = null;
		}
		this.rafWin = null;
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
		if (this.searchRaf !== null) { (this.rafWin ?? window).cancelAnimationFrame(this.searchRaf); this.searchRaf = null; }
		const doc = container.ownerDocument;
		this.rafWin = doc.defaultView ?? window;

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
				pillHost = r.createDiv('bc-s-49');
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
				renderBody();
			},
		});

		const yearHost = subRight.createDiv();
		const searchInput = heroRightEl.createEl('input', {
			type: 'text',
			cls: 'bc-input bc-u-toolbar-search',
			placeholder: t('base_search'),
			value: this.searchQuery,
		});
		searchInput.addEventListener('input', () => {
			this.searchQuery = searchInput.value;
			this.currentPage = 1;
			const win = this.rafWin ?? window;
			if (this.searchRaf !== null) win.cancelAnimationFrame(this.searchRaf);
			this.searchRaf = win.requestAnimationFrame(() => { this.searchRaf = null; renderBody(); });
		});
		searchInput.addEventListener('keydown', (e) => {
			if (e.key !== 'Escape' || searchInput.value.length === 0) return;
			e.preventDefault();
			e.stopPropagation();
			searchInput.value = '';
			this.searchQuery = '';
			this.currentPage = 1;
			renderBody();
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
			const colsBtn = subRight.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-ghost bc-tb-signal-btn' });
			colsBtn.dataset.signal = String(Array.isArray(space.features.diaryDisplayFields) && space.features.diaryDisplayFields.length > 0);
			createIcon(colsBtn, 'columns-3', 13);
			colsBtn.createSpan({ text: t('hist_columns_btn') });
			colsBtn.onclick = (e) => {
				e.stopPropagation();
				const popKey = `diary-cols-${space.id}`;
				if (closePopoverForHost(colsBtn, popKey)) return;
				openPropertyPickerPopover({
					host: colsBtn,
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
						colsBtn.dataset.signal = String(cur.length > 0);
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
						colsBtn.dataset.signal = 'false';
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
			};
		}

		// Unified Display Popover (Ledger <-> Poster History + live Card Size, Cover/Contain, Aspect Ratio!)
		const dispBtn = subRight.createEl('button', { type: 'button', cls: 'bc-btn bc-btn-ghost' });
		createIcon(dispBtn, 'sliders-horizontal', 13);
		dispBtn.createSpan({ text: t('hist_display_btn') });
		dispBtn.onclick = () => {
			const curLayout: DiaryLayoutMode = space.features.diaryLayout ?? 'ledger';
			const cur = resolveSpacePosterStyle(space, space.features.diaryPosterStyle);
			const applyLive = (st: typeof cur) => {
				applyPosterDisplayVars(ledgerHost, 'hist', st);
			};
			openPosterDisplayPopover<DiaryLayoutMode>({
				host: dispBtn,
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
				},
				onChange: async (next) => {
					space.features.diaryPosterStyle = { ...next };
					applyLive(next);
					await this.cb.onSave?.(false);
				},
				resetToDefault: curLayout === 'posters' ? {
					label: t('hist_display_reset'),
					visible: Boolean(space.features.diaryPosterStyle),
					onReset: async () => {
						space.features.diaryPosterStyle = undefined;
						applyLive(resolveSpacePosterStyle(space));
						await this.cb.onSave?.(false);
					},
				} : undefined,
			});
		};
		const monthsShort = tList('months_short');
		const daysShort = tList('days_short');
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

			createEditorialDropdown({
				parent: yearHost,
				align: 'right',
				minWidth: '108px',
				mono: true,
				value: String(this.selectedYear),
				options: [
					{ value: 'all', label: t('diary_all_years'), meta: String(events.length) },
					...years.map(y => ({ value: String(y), label: String(y), meta: String(yearCounts.get(y) ?? 0) })),
				],
				onChange: (val) => {
					this.selectedYear = val === 'all' ? 'all' : Number(val);
					this.selectedMonth = null;
					this.currentPage = 1;
					rebuildAll();
				},
			});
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
				const openInProgConfig = (anchor: HTMLElement) => {
					const popKey = `diary-inprog-${space.id}`;
					if (closePopoverForHost(anchor, popKey)) return;
					const pop = createAnchoredPopover({ host: anchor, key: popKey, align: 'right', width: '272px' });
					const schema = spaceIndex.getSchema(space).filter(p => p.kind === 'note');

					const drawCfg = () => {
						pop.el.empty();
						const sec = pop.el.createDiv('bc-pop-section bc-bases-pop-compact');
						sec.createDiv({ text: t('diary_inprog_rule_cfg'), cls: 'bc-pop-title' });

						const curMode = space.features.diaryInProgressMode ?? 'date_span';
						createEditorialSegmented<'date_span' | 'property'>({
							parent: sec,
							fullWidth: true,
							value: curMode,
							options: [
								{ value: 'date_span', label: t('diary_inprog_mode_dates') },
								{ value: 'property', label: t('diary_inprog_mode_prop') },
							],
							onChange: async (nextMode) => {
								space.features.diaryInProgressMode = nextMode;
								this.cacheKey = '';
								await this.cb.onSave?.(false);
								drawCfg();
								rebuildAll();
							},
						});

						if (curMode === 'property') {
							createEditorialDropdown({
								parent: sec,
								fullWidth: true,
								mono: true,
								searchable: schema.length > 6,
								value: space.features.diaryInProgressField ?? '',
								options: [{ value: '', label: t('none') }, ...schema.map(p => ({ value: p.key, label: p.key, meta: p.type }))],
								onChange: async (prop) => {
									space.features.diaryInProgressField = prop || undefined;
									this.cacheKey = '';
									await this.cb.onSave?.(false);
									drawCfg();
									rebuildAll();
								},
							});

							const valIn = sec.createEl('input', {
								type: 'text',
								cls: 'bc-input bc-mono bc-w-full',
								placeholder: t('diary_inprog_val_ph'),
							});
							valIn.value = space.features.diaryInProgressValue ?? '';
							valIn.addEventListener('change', () => {
								space.features.diaryInProgressValue = valIn.value.trim() || undefined;
								this.cacheKey = '';
								void this.cb.onSave?.(false).then(() => rebuildAll());
							});
						} else {
							sec.createDiv({
								text: startKey ? `${startKey} → ${endKey || '…'}` : t('diary_unconfigured'),
								cls: 'bc-mono bc-diary-inprog-hint',
							});
						}

						const hideBtn = sec.createEl('button', {
							type: 'button',
							text: t('diary_inprog_hide'),
							cls: 'bc-btn bc-btn-ghost bc-mono bc-w-full',
						});
						hideBtn.onclick = async () => {
							space.features.diaryShowInProgress = false;
							pop.close();
							await this.cb.onSave?.(false);
							container.empty();
							this.render(container);
						};
					};
					drawCfg();
				};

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
					onOpenInspector: this.cb.onOpenInspector,
					onConfigureRule: openInProgConfig,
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
					onFilterMonth: (yr, mo) => {
						if (this.selectedYear === yr && this.selectedMonth === mo) this.selectedMonth = null;
						else { this.selectedYear = yr; this.selectedMonth = mo; }
						this.currentPage = 1;
						rebuildAll();
					},
					onFilterYear: (yr) => {
						if (this.selectedYear === yr && this.selectedMonth === null) this.selectedYear = 'all';
						else { this.selectedYear = yr; this.selectedMonth = null; }
						this.currentPage = 1;
						rebuildAll();
					},
					onOpenInspector: this.cb.onOpenInspector,
				});
				appendBottomPagination();
				return;
			}

			// Classic Editorial Ledger (Letterboxd-style + 5★ Rating column)
			const ledgerWrap = historyBand.createDiv('bc-diary-ledger-scroll bc-scroll');
			const ledger = ledgerWrap.createDiv('bc-diary-ledger');

			const ledgerGridTemplate = getLedgerGridTemplate();
			const headRow = ledger.createDiv('bc-diary-ledger-head');
			headRow.style.gridTemplateColumns = ledgerGridTemplate;
			headRow.createDiv({ text: t('diary_col_month'), cls: 'bc-diary-lh-cell' });
			headRow.createDiv({ text: t('diary_col_day'), cls: 'bc-diary-lh-cell bc-diary-lh-center' });
			headRow.createDiv({ text: t('diary_col_entry'), cls: 'bc-diary-lh-cell' });
			if (hasSpanCol) headRow.createDiv({ text: t('diary_col_span'), cls: 'bc-diary-lh-cell' });
			if (hasRatingCol) headRow.createDiv({ text: t('hist_col_rating'), cls: 'bc-diary-lh-cell' });
			for (const col of activeColumns) {
				const alignCls = col.type === 'number' ? 'bc-diary-lh-right' : col.type === 'boolean' ? 'bc-diary-lh-center' : '';
				headRow.createDiv({ text: col.key, cls: `bc-diary-lh-cell ${alignCls}` });
			}
			headRow.createDiv({ cls: 'bc-diary-lh-cell' });

			const rowsHost = ledger.createDiv('bc-diary-ledger-rows');
			let lastRenderedYm = '';
			const forceStampEveryRow = this.sortMode === 'rating-desc' || this.sortMode === 'rating-asc';

			const renderLedgerRange = (sourceEvents: typeof visibleEvents, startIdx: number, endIdx: number) => {
				const frag = createFragment();
				for (let i = startIdx; i < endIdx; i++) {
					const ev = sourceEvents[i];
					const yr = ev.anchorDate.getUTCFullYear();
					const mo = ev.anchorDate.getUTCMonth() + 1;
					const ym = `${yr}-${String(mo).padStart(2, '0')}`;
					const isNewMonth = forceStampEveryRow || ym !== lastRenderedYm;
					lastRenderedYm = ym;

					const row = createDiv();
					row.className = `bc-diary-ledger-row ${!forceStampEveryRow && isNewMonth && i > 0 ? 'bc-diary-month-break' : ''}`;
					row.style.gridTemplateColumns = ledgerGridTemplate;
					row.onclick = () => this.cb.onOpenInspector(space, allOrdered, ev.rec.filePath);

					// 1. Clickable MONTH / YEAR Archival Stamp
					const monthCell = createDiv();
					monthCell.className = 'bc-diary-month-cell';
					if (isNewMonth) {
						const stamp = createDiv();
						stamp.className = 'bc-diary-stamp';

						const moBtn = createEl('button');
						moBtn.type = 'button';
						moBtn.className = 'bc-diary-stamp-mo';
						moBtn.textContent = monthsShort[mo - 1].toUpperCase();
						moBtn.title = t('diary_filter_month_tip', { month: monthsShort[mo - 1], year: yr });
						moBtn.dataset.active = String(this.selectedYear === yr && this.selectedMonth === mo);
						moBtn.onclick = (e) => {
							e.stopPropagation();
							if (this.selectedYear === yr && this.selectedMonth === mo) this.selectedMonth = null;
							else { this.selectedYear = yr; this.selectedMonth = mo; }
							this.currentPage = 1;
							rebuildAll();
						};

						const yrBtn = createEl('button');
						yrBtn.type = 'button';
						yrBtn.className = 'bc-diary-stamp-yr';
						yrBtn.textContent = String(yr);
						yrBtn.title = t('diary_filter_year_tip', { year: yr });
						yrBtn.dataset.active = String(this.selectedYear === yr && this.selectedMonth === null);
						yrBtn.onclick = (e) => {
							e.stopPropagation();
							if (this.selectedYear === yr && this.selectedMonth === null) this.selectedYear = 'all';
							else { this.selectedYear = yr; this.selectedMonth = null; }
							this.currentPage = 1;
							rebuildAll();
						};

						stamp.appendChild(moBtn);
						stamp.appendChild(yrBtn);
						monthCell.appendChild(stamp);
					}
					row.appendChild(monthCell);

					// 2. DAY + Weekday
					const dayCell = createDiv();
					dayCell.className = 'bc-diary-day-cell';
					const dayBig = createDiv();
					dayBig.className = 'bc-diary-day-num';
					dayBig.textContent = String(ev.anchorDate.getUTCDate()).padStart(2, '0');
					const wk = createDiv();
					wk.className = 'bc-diary-day-wk';
					wk.textContent = daysShort[getIsoWeekdayIndex(ev.anchorDate)];
					dayCell.appendChild(dayBig);
					dayCell.appendChild(wk);
					row.appendChild(dayCell);

					// 3. ENTRY
					const entryCell = createDiv();
					entryCell.className = 'bc-diary-entry-cell';
					if (coverKey) {
						const src = spaceIndex.resolveImageSrc(ev.rec.fields[coverKey]);
						if (src) {
							const img = createEl('img');
							img.className = 'bc-diary-thumb';
							img.loading = 'lazy';
							img.decoding = 'async';
							img.src = src;
							entryCell.appendChild(img);
						}
					}
					const titleWrap = createDiv();
					titleWrap.className = 'bc-diary-title-wrap';
					const ttl = createDiv();
					ttl.className = 'bc-diary-entry-title bc-display';
					ttl.textContent = ev.rec.title;
					ttl.title = ev.rec.title;
					titleWrap.appendChild(ttl);
					if (this.timelineMode === 'both') {
						const badge = createSpan();
						badge.className = ev.kind === 'start' ? 'bc-diary-kind-start' : 'bc-diary-kind-end';
						badge.classList.add('bc-s-203');
						createIcon(badge, ev.kind === 'start' ? 'play' : 'check', 10);
						const bTxt = createSpan();
						bTxt.textContent = ev.kind === 'start' ? t('diary_started_badge') : t('diary_finished_badge');
						badge.appendChild(bTxt);
						titleWrap.appendChild(badge);
					}
					entryCell.appendChild(titleWrap);
					row.appendChild(entryCell);

					// 4. SPAN Column
					if (hasSpanCol) {
						const spanCell = createDiv();
						spanCell.className = 'bc-diary-span-cell';
						const sTxt = createSpan();
						sTxt.className = 'bc-diary-span-text';
						if (ev.start && ev.end) {
							sTxt.textContent = `${fmtShort(ev.start)} → ${fmtShort(ev.end)}`;
							spanCell.appendChild(sTxt);
							if (ev.durationDays) {
								const dur = createSpan();
								dur.className = 'bc-diary-dur-pill';
								dur.textContent = `${ev.durationDays}${t('unit_day_short')}`;
								spanCell.appendChild(dur);
							}
						} else if (ev.start) {
							sTxt.textContent = `${fmtShort(ev.start)} → …`;
							spanCell.appendChild(sTxt);
							const act = createSpan();
							act.className = 'bc-diary-dur-pill';
							act.textContent = t('diary_day_n', { n: daysBetweenInclusive(ev.start, today) });
							spanCell.appendChild(act);
						} else {
							sTxt.textContent = formatDateUTC(ev.anchorDate);
							spanCell.appendChild(sTxt);
						}
						row.appendChild(spanCell);
					}

					// 5. Dynamic 5★ Rating Column
					if (hasRatingCol) {
						const rCell = createDiv();
						rCell.className = 'bc-diary-rating-cell';
						appendStarRating(rCell, ev.ratingRaw, ratingScale, 12);
						row.appendChild(rCell);
					}

					activeColumns.forEach((col, cIdx) => appendDiaryTypedCell(row, col, ev.colRawValues[cIdx]));

					// Open in Vault hover action
					const actCell = createDiv();
					actCell.className = 'bc-diary-act-cell';
					const openBtn = createEl('button');
					openBtn.type = 'button';
					openBtn.className = 'bc-diary-open-btn';
					createIcon(openBtn, 'arrow-up-right', 13);
					openBtn.title = t('inspector_open');
					openBtn.onclick = (e) => { e.stopPropagation(); this.cb.onOpenFile(ev.rec.filePath); };
					actCell.appendChild(openBtn);
					row.appendChild(actCell);

					frag.appendChild(row);
				}
				rowsHost.appendChild(frag);
			};

			if (isPaginated) {
				renderLedgerRange(activeEvents, 0, activeEvents.length);
				appendBottomPagination();
			} else {
				attachBatchLoader({
					parent: historyBand,
					total: visibleEvents.length,
					batchSize: DIARY_BATCH_SIZE,
					rootMargin: '360px',
					registerObserver: (obs) => this.observers.push(obs),
					onRenderBatch: (startIdx, endIdx) => renderLedgerRange(visibleEvents, startIdx, endIdx),
				});
			}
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
				onSelectMonth: (yr, mo) => {
					if (this.selectedYear === yr && this.selectedMonth === mo) {
						this.selectedMonth = null;
					} else {
						this.selectedYear = yr;
						this.selectedMonth = mo;
					}
					this.currentPage = 1;
					rebuildAll();
				},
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
