import type {
	CalendarDimMode,
	CalendarLayoutMode,
	CalendarPreset,
	PosterDisplayConfig,
	PropertyDescriptor,
	SpaceConfig,
	VaultRecord,
} from '../../types';
import type { SpaceIndex } from '../../core/SpaceIndex';
import { resolveRecordCoverSrc } from '../../core/CoverResolver';
import { formatDateUTC, getIsoWeekdayIndex } from '../../core/DateUtils';
import { FormulaEngine } from '../../core/FormulaEngine';
import { appendStarRating, extractRecordRating } from '../../core/RatingUtils';
import { safeStr, scrollElementInsideContainer } from '../../core/utils';
import { createIcon } from '../../ui/primitives';
import { t, tList } from '../../i18n';
import {
	applyCalendarSecondaryBadge,
	extractMetaSnippets,
	matchesDimRule,
	renderPosterCard,
	resolveSpacePosterStyle,
} from './CalendarHelpers';
import type { CalendarSecondaryLayer } from './CalendarGridView';
import {
	CalendarMobileFiltersSheet,
	countActiveCalendarMobileFilters,
	type CalendarMobileFiltersState,
} from './CalendarMobileFiltersSheet';

export type CalendarMobileGridMode = 'week' | 'month';

export interface CalendarMobileViewParams {
	container: HTMLElement;
	studioRoot: HTMLElement | null;
	space: SpaceConfig;
	spaceIndex: SpaceIndex;
	anchorDate: Date;
	gridMode: CalendarMobileGridMode;
	dateProps: string[];
	defaultDateField: string;
	schema: PropertyDescriptor[];
	activeDateField: string;
	secondaryDateField: string;
	layout: CalendarLayoutMode;
	searchQuery: string;
	showCovers: boolean;
	hasCoverRole: boolean;
	hideEmptyDays: boolean;
	buildActiveIndex: () => Map<string, VaultRecord[]>;
	buildSecondaryLayer: () => CalendarSecondaryLayer | undefined;
	onAnchorDateChange: (nextDate: Date) => void;
	onGridModeChange: (nextMode: CalendarMobileGridMode) => void;
	onChangeLayout: (layout: CalendarLayoutMode) => Promise<void>;
	onChangeDateField: (field: string) => Promise<void>;
	onChangeSecondaryDateField: (field: string) => Promise<void>;
	onSearchChange: (q: string) => void;
	onToggleCovers: (show: boolean) => Promise<void>;
	onToggleHideEmpty: (hide: boolean) => Promise<void>;
	onChangeDimRule: (prop: string, value: string, mode: CalendarDimMode) => Promise<void>;
	onToggleMetaField: (field: string) => void;
	onApplyPreset: (preset: CalendarPreset) => Promise<void>;
	onSavePreset: (name: string) => Promise<void>;
	onDeletePreset: (presetId: string) => Promise<void>;
	onResetFilters: () => Promise<void>;
	onOpenInspector: (space: SpaceConfig, records: VaultRecord[], filePath: string) => void;
	onDrillToRecords: (spaceId: string, field: string, value: string | null) => void;
	onUpdateSelection: (records: VaultRecord[], label: string) => void;
}

export interface CalendarMobileViewHandle {
	focusIso: (iso: string, smooth?: boolean) => void;
	stepPeriod: (delta: -1 | 1) => void;
	jumpToToday: () => void;
	openFilters: () => void;
	destroy: () => void;
}

interface MobileMetaChip {
	label: string;
	hue: number;
}

function hashMetaHue(seed: string): number {
	let h = 2166136261;
	for (let i = 0; i < seed.length; i++) {
		h ^= seed.charCodeAt(i);
		h = Math.imul(h, 16777619);
	}
	return (Math.abs(h) % 6) + 1;
}

function extractColoredChips(record: VaultRecord, space: SpaceConfig, fields: string[]): MobileMetaChip[] {
	const out: MobileMetaChip[] = [];
	for (const key of fields.slice(0, 2)) {
		const raw = FormulaEngine.getRecordValue(record, key, space.formulas);
		if (raw === undefined || raw === null || raw === '') continue;
		let label = '';
		if (typeof raw === 'boolean') {
			if (raw) label = key;
		} else if (Array.isArray(raw)) {
			const first = raw.map(v => String(v ?? '').trim()).filter(v => v && v !== '-' && v !== '—')[0];
			if (first) label = first;
		} else {
			const clean = safeStr(raw).trim();
			if (clean && clean !== '-' && clean !== '—') label = clean;
		}
		if (label) out.push({ label, hue: hashMetaHue(`${key}:${label.toLowerCase()}`) });
	}
	return out;
}

function parseIsoUTC(iso: string): Date {
	const [y, m, d] = iso.split('-').map(Number);
	return new Date(Date.UTC(y, m - 1, d));
}

function getMondayUTC(date: Date): Date {
	const idx = getIsoWeekdayIndex(date);
	return new Date(date.getTime() - idx * 86400000);
}

/**
 * Trakt.tv-Inspired Mobile Calendar View:
 * - Compact Header: < Month YYYY > Today + ⧖ Filter [badge]
 * - Active Filter Chips + inline [Week | Month] segmented toggle
 * - 7-Day Week Strip with accent pill & event dots + smooth in-place Mini-Month Grid accordion
 * - Immediate Zero-Scroll Day Feed underneath (Agenda / List / Grid) with independent scroll
 */
export function renderCalendarMobileView(params: CalendarMobileViewParams): CalendarMobileViewHandle {
	const {
		container, studioRoot, space, spaceIndex, dateProps, defaultDateField, schema, hasCoverRole,
		buildActiveIndex, buildSecondaryLayer,
		onAnchorDateChange, onGridModeChange, onOpenInspector, onDrillToRecords, onUpdateSelection,
	} = params;

	const win = container.ownerDocument.defaultView ?? window;
	const monthsShort = tList('months_short');
	const monthsFull = tList('months_full');
	const daysShort = tList('days_short');

	// Live mutable mirror so Filter Sheet & Week/Month toggles animate smoothly in place
	let anchorDate = new Date(params.anchorDate.getTime());
	let gridMode: CalendarMobileGridMode = params.gridMode;
	let activeDateField = params.activeDateField;
	let secondaryDateField = params.secondaryDateField;
	let layout: CalendarLayoutMode = params.layout;
	let searchQuery = params.searchQuery;
	let showCovers = params.showCovers;
	let hideEmptyDays = params.hideEmptyDays;

	let searchTimer: number | null = null;
	let pulseTimer: number | null = null;
	let rafId: number | null = null;
	let destroyed = false;
	let renderedStartIso = '';
	let renderedEndIso = '';

	const getFiltersState = (): CalendarMobileFiltersState => ({
		space,
		dateProps,
		defaultDateField,
		schema,
		activeDateField,
		secondaryDateField,
		layout,
		searchQuery,
		showCovers,
		hasCoverRole,
		hideEmptyDays,
	});

	const shell = container.createDiv('bc-cal-mob-shell');
	const applyPosterVars = (st: PosterDisplayConfig) => {
		shell.style.setProperty('--bc-cal-card-w', `${st.cardSize}px`);
		shell.style.setProperty('--bc-cal-aspect', `${(1 / st.aspectRatio).toFixed(4)}`);
		shell.style.setProperty('--bc-cal-fit', st.imageFit);
	};
	applyPosterVars(resolveSpacePosterStyle(space, space.calendarPosterStyle));

	// ── 1. Sticky Compact Top Chrome ────────────────────────────────────────
	const chrome = shell.createDiv('bc-cal-mob-chrome');

	// Row 1: < Month YYYY > Today  |  ⧖ Filter [N]
	const headRow = chrome.createDiv('bc-cal-mob-head');
	const navGroup = headRow.createDiv('bc-cal-mob-nav');

	const prevBtn = navGroup.createEl('button', {
		type: 'button',
		cls: 'bc-cal-mob-step-btn',
		attr: { 'aria-label': t('inspector_prev') },
	});
	createIcon(prevBtn, 'chevron-left', 15);

	const monthLabelEl = navGroup.createSpan({ cls: 'bc-cal-mob-month-title' });

	const nextBtn = navGroup.createEl('button', {
		type: 'button',
		cls: 'bc-cal-mob-step-btn',
		attr: { 'aria-label': t('inspector_next') },
	});
	createIcon(nextBtn, 'chevron-right', 15);

	const todayBtn = navGroup.createEl('button', {
		type: 'button',
		text: t('cal_today'),
		cls: 'bc-cal-mob-today-btn',
	});

	const filterBtn = headRow.createEl('button', {
		type: 'button',
		cls: 'bc-cal-mob-filter-btn',
		attr: { 'aria-haspopup': 'dialog', 'aria-expanded': 'false' },
	});
	createIcon(filterBtn, 'sliders-horizontal', 13, 'bc-cal-mob-filter-ico');
	filterBtn.createSpan({ text: t('base_filter') });
	const filterBadgeEl = filterBtn.createSpan({ cls: 'bc-cal-mob-filter-badge bc-mono bc-hidden' });

	// Row 2: Active Filter Chips (scrollable)  |  Inline [Week | Month] Toggle
	const subRow = chrome.createDiv('bc-cal-mob-subrow');
	const chipsBarEl = subRow.createDiv('bc-cal-mob-chips');

	const modeSeg = subRow.createDiv({
		cls: 'bc-cal-mob-mode-seg',
		attr: { role: 'tablist', 'aria-label': t('nav_calendar') },
	});
	const weekModeBtn = modeSeg.createEl('button', {
		type: 'button',
		text: t('cal_view_week'),
		cls: 'bc-cal-mob-mode-btn',
		attr: { role: 'tab' },
	});
	const monthModeBtn = modeSeg.createEl('button', {
		type: 'button',
		text: t('cal_view_month'),
		cls: 'bc-cal-mob-mode-btn',
		attr: { role: 'tab' },
	});

	// 7-Day Compact Week Strip
	const weekStripWrap = chrome.createDiv('bc-cal-mob-week-wrap');
	const weekStripEl = weekStripWrap.createDiv('bc-cal-mob-week-strip');

	// Smoothly Expandable Full 31-Day Mini-Month Calendar Accordion
	const monthCollapseEl = chrome.createDiv('bc-cal-mob-month-collapse');
	const monthInnerEl = monthCollapseEl.createDiv('bc-cal-mob-month-inner');
	const monthWkHeadEl = monthInnerEl.createDiv('bc-cal-mob-month-wkhead');
	for (const wd of daysShort) {
		monthWkHeadEl.createSpan({ text: wd[0], cls: 'bc-cal-mob-month-wk bc-mono' });
	}
	const monthGridEl = monthInnerEl.createDiv('bc-cal-mob-month-grid');

	// ── 2. Immediate Zero-Scroll Day Feed ───────────────────────────────────
	const feedScrollEl = shell.createDiv('bc-cal-mob-feed-scroll bc-scroll');

	// ── 3. Slide-Up Filters Bottom Sheet ────────────────────────────────────
	const sheetHost = studioRoot ?? container;
	const filterSheet = new CalendarMobileFiltersSheet(sheetHost, {
		onChangeLayout: async (next) => {
			layout = next;
			await params.onChangeLayout(next);
			refreshAll(false);
		},
		onChangeDateField: async (field) => {
			activeDateField = field;
			if (secondaryDateField === field) secondaryDateField = '';
			await params.onChangeDateField(field);
			refreshAll(false);
		},
		onChangeSecondaryDateField: async (field) => {
			secondaryDateField = field && field !== activeDateField ? field : '';
			await params.onChangeSecondaryDateField(field);
			refreshAll(false);
		},
		onSearchChange: (q) => {
			searchQuery = q;
			params.onSearchChange(q);
			if (searchTimer !== null) win.clearTimeout(searchTimer);
			searchTimer = win.setTimeout(() => {
				searchTimer = null;
				if (!destroyed && shell.isConnected) {
					refreshAll(false);
				}
			}, 140);
		},
		onToggleCovers: async (show) => {
			showCovers = show;
			await params.onToggleCovers(show);
			refreshAll(false);
		},
		onToggleHideEmpty: async (hide) => {
			hideEmptyDays = hide;
			await params.onToggleHideEmpty(hide);
			refreshAll(false);
		},
		onChangeDimRule: async (prop, value, mode) => {
			await params.onChangeDimRule(prop, value, mode);
			refreshAll(false);
		},
		onToggleMetaField: (field) => {
			params.onToggleMetaField(field);
			refreshAll(false);
		},
		onApplyPreset: async (preset) => {
			activeDateField = preset.dateField;
			secondaryDateField = preset.secondaryDateField && preset.secondaryDateField !== preset.dateField
				? preset.secondaryDateField
				: '';
			if (preset.layout) layout = preset.layout;
			if (preset.showCovers !== undefined) showCovers = preset.showCovers;
			if (preset.hideEmptyDays !== undefined) hideEmptyDays = preset.hideEmptyDays;
			await params.onApplyPreset(preset);
			refreshAll(false);
		},
		onSavePreset: async (name) => {
			await params.onSavePreset(name);
			filterSheet.sync(getFiltersState());
		},
		onDeletePreset: async (presetId) => {
			await params.onDeletePreset(presetId);
			filterSheet.sync(getFiltersState());
		},
		onResetFilters: async () => {
			searchQuery = '';
			secondaryDateField = '';
			activeDateField = defaultDateField;
			hideEmptyDays = false;
			showCovers = hasCoverRole;
			await params.onResetFilters();
			refreshAll(false);
		},
		onOpenChange: (open) => {
			filterBtn.setAttribute('aria-expanded', String(open));
			filterBtn.dataset.active = String(open);
		},
	});

	filterBtn.onclick = () => {
		if (filterSheet.isOpen()) filterSheet.close();
		else filterSheet.open(getFiltersState());
	};

	// ── Navigation & Focus Helpers ──────────────────────────────────────────
	const pulseDayGroup = (target: HTMLElement) => {
		if (destroyed || !target.isConnected) return;
		if (pulseTimer !== null) {
			win.clearTimeout(pulseTimer);
			pulseTimer = null;
		}
		target.classList.remove('bc-day-pulse');
		void target.offsetWidth;
		target.classList.add('bc-day-pulse');
		pulseTimer = win.setTimeout(() => {
			target.classList.remove('bc-day-pulse');
			pulseTimer = null;
		}, 920);
	};

	const resolveScrollHost = (): HTMLElement | null => {
		if (feedScrollEl.scrollHeight > feedScrollEl.clientHeight + 2) {
			return feedScrollEl;
		}
		return container.closest<HTMLElement>('.bc-workspace');
	};

	const focusIso = (iso: string, smooth = true) => {
		if (destroyed || !feedScrollEl.isConnected) return;
		const target = feedScrollEl.querySelector<HTMLElement>(`.bc-cal-mob-day-group[data-cal-iso="${iso}"]`);
		if (!target) return;
		scrollElementInsideContainer(resolveScrollHost(), target, {
			block: 'start',
			behavior: smooth ? 'smooth' : 'auto',
			offsetTop: 8,
		});
		if (smooth) {
			pulseDayGroup(target);
		}
	};

	const syncDotSelection = (el: HTMLElement, isSelected: boolean) => {
		el.querySelectorAll<HTMLElement>('.bc-cal-mob-dot').forEach((dot) => {
			const isSecondary = dot.dataset.dotKind === 'secondary';
			dot.classList.toggle('is-on-accent', isSelected);
			dot.classList.toggle('is-primary', !isSelected && !isSecondary);
			dot.classList.toggle('is-secondary', !isSelected && isSecondary);
		});
	};

	const updateSelectionInPlace = (iso: string, nextDate: Date) => {
		const todayIso = formatDateUTC(new Date());
		const m = nextDate.getUTCMonth() + 1;
		const y = nextDate.getUTCFullYear();
		monthLabelEl.textContent = `${monthsShort[m - 1] ?? String(m)} ${y}`;
		todayBtn.dataset.active = String(iso === todayIso);

		weekStripEl.querySelectorAll<HTMLElement>('.bc-cal-mob-day-pill[data-cal-iso]').forEach((btn) => {
			const isSel = btn.dataset.calIso === iso;
			btn.classList.toggle('is-selected', isSel);
			btn.setAttribute('aria-pressed', String(isSel));
			syncDotSelection(btn, isSel);
		});

		monthGridEl.querySelectorAll<HTMLElement>('.bc-cal-mob-mcell[data-cal-iso]').forEach((cell) => {
			const isSel = cell.dataset.calIso === iso;
			cell.classList.toggle('is-selected', isSel);
			cell.setAttribute('aria-pressed', String(isSel));
			syncDotSelection(cell, isSel);
		});

		feedScrollEl.querySelectorAll<HTMLElement>('.bc-cal-mob-day-group[data-cal-iso]').forEach((group) => {
			const isSel = group.dataset.calIso === iso;
			group.classList.toggle('is-selected', isSel);
			const badge = group.querySelector<HTMLElement>('.bc-cal-mob-day-badge');
			if (badge) badge.classList.toggle('is-selected', isSel);
		});
	};

	const selectDay = (iso: string) => {
		const prevSelected = formatDateUTC(anchorDate);
		const nextDate = parseIsoUTC(iso);
		anchorDate = nextDate;
		onAnchorDateChange(nextDate);

		const inRenderedPeriod = Boolean(renderedStartIso && renderedEndIso && iso >= renderedStartIso && iso <= renderedEndIso);
		const targetGroup = inRenderedPeriod
			? feedScrollEl.querySelector<HTMLElement>(`.bc-cal-mob-day-group[data-cal-iso="${iso}"]`)
			: null;
		const prevWasForcedEmpty = hideEmptyDays && prevSelected !== iso && Boolean(
			feedScrollEl.querySelector(`.bc-cal-mob-day-group[data-cal-iso="${prevSelected}"] .bc-cal-mob-empty-slot`),
		);

		if (inRenderedPeriod && targetGroup && !prevWasForcedEmpty) {
			updateSelectionInPlace(iso, nextDate);
			focusIso(iso, true);
			return;
		}

		refreshAll(false);
		if (prevSelected !== iso) {
			if (rafId !== null) win.cancelAnimationFrame(rafId);
			rafId = win.requestAnimationFrame(() => {
				rafId = null;
				focusIso(iso, true);
			});
		} else {
			focusIso(iso, true);
		}
	};

	const stepPeriod = (delta: -1 | 1) => {
		if (gridMode === 'week') {
			anchorDate = new Date(anchorDate.getTime() + delta * 7 * 86400000);
		} else {
			const y = anchorDate.getUTCFullYear();
			const m = anchorDate.getUTCMonth();
			anchorDate = new Date(Date.UTC(y, m + delta, 1));
		}
		onAnchorDateChange(anchorDate);
		refreshAll(true);
	};

	const jumpToToday = () => {
		const now = new Date();
		const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
		selectDay(formatDateUTC(today));
	};

	const setGridMode = (nextMode: CalendarMobileGridMode) => {
		if (gridMode === nextMode) return;
		gridMode = nextMode;
		onGridModeChange(nextMode);
		refreshAll(true);
	};

	prevBtn.onclick = () => stepPeriod(-1);
	nextBtn.onclick = () => stepPeriod(1);
	todayBtn.onclick = () => jumpToToday();
	weekModeBtn.onclick = () => setGridMode('week');
	monthModeBtn.onclick = () => setGridMode('month');

	// ── Render Sub-Sections ─────────────────────────────────────────────────
	const appendEventDots = (
		parent: HTMLElement,
		primaryCount: number,
		secCount: number,
		isSelected: boolean,
	) => {
		const dotsEl = parent.createDiv('bc-cal-mob-dots');
		const total = Math.min(3, primaryCount + secCount);
		let pRem = primaryCount;
		for (let i = 0; i < total; i++) {
			const isPrimaryDot = pRem > 0;
			if (pRem > 0) pRem--;
			const dot = dotsEl.createSpan({
				cls: `bc-cal-mob-dot ${isSelected ? 'is-on-accent' : (isPrimaryDot ? 'is-primary' : 'is-secondary')}`,
			});
			dot.dataset.dotKind = isPrimaryDot ? 'primary' : 'secondary';
		}
	};

	const renderActiveChips = () => {
		chipsBarEl.empty();

		const addChip = (
			text: string,
			opts?: { tone?: 'default' | 'accent' | 'secondary' | 'warn'; onClear?: () => void },
		) => {
			const tone = opts?.tone ?? 'default';
			const chip = chipsBarEl.createDiv(`bc-cal-mob-chip is-${tone}`);
			const pick = chip.createEl('button', {
				type: 'button',
				text,
				cls: 'bc-cal-mob-chip-lbl bc-mono',
			});
			pick.onclick = () => filterSheet.open(getFiltersState());

			if (opts?.onClear) {
				const clr = chip.createEl('button', {
					type: 'button',
					cls: 'bc-cal-mob-chip-x',
					attr: { 'aria-label': t('dp_clear') },
				});
				createIcon(clr, 'x', 10);
				clr.onclick = (e) => {
					e.stopPropagation();
					opts.onClear?.();
				};
			}
		};

		addChip(activeDateField);

		if (secondaryDateField && secondaryDateField !== activeDateField) {
			addChip(`+ ${secondaryDateField}`, { tone: 'secondary' });
		}

		const dimRule = space.calendarDimRule;
		if (dimRule?.property && dimRule.mode !== 'show') {
			const modeLbl = dimRule.mode === 'hide' ? t('cal_vis_hide') : t('cal_vis_fade');
			addChip(`${dimRule.property} · ${modeLbl}`, { tone: 'warn' });
		}

		const qTrim = searchQuery.trim();
		if (qTrim) {
			addChip(`“${qTrim}”`, {
				tone: 'accent',
				onClear: () => {
					searchQuery = '';
					params.onSearchChange('');
					refreshAll(false);
				},
			});
		}
	};

	const renderWeekStrip = (
		byIso: Map<string, VaultRecord[]>,
		secondary: CalendarSecondaryLayer | undefined,
		selectedIso: string,
		todayIso: string,
	) => {
		weekStripEl.empty();
		const monday = getMondayUTC(anchorDate);
		for (let i = 0; i < 7; i++) {
			const d = new Date(monday.getTime() + i * 86400000);
			const iso = formatDateUTC(d);
			const isSelected = iso === selectedIso;
			const isToday = iso === todayIso;
			const pCnt = byIso.get(iso)?.length ?? 0;
			const sCnt = secondary?.byIso.get(iso)?.length ?? 0;

			const btn = weekStripEl.createEl('button', {
				type: 'button',
				cls: `bc-cal-mob-day-pill ${isSelected ? 'is-selected' : ''} ${isToday ? 'is-today' : ''}`,
				attr: {
					'aria-pressed': String(isSelected),
					'aria-label': pCnt + sCnt > 0 ? `${iso} · ${t('cal_entries_count', { count: pCnt + sCnt })}` : iso,
				},
			});
			btn.dataset.calIso = iso;
			btn.createSpan({ text: String(d.getUTCDate()), cls: 'bc-cal-mob-day-num bc-mono' });
			btn.createSpan({ text: daysShort[i], cls: 'bc-cal-mob-day-wk' });
			appendEventDots(btn, pCnt, sCnt, isSelected);
			btn.onclick = () => selectDay(iso);
		}
	};

	const renderMiniMonth = (
		byIso: Map<string, VaultRecord[]>,
		secondary: CalendarSecondaryLayer | undefined,
		selectedIso: string,
		todayIso: string,
	) => {
		monthGridEl.empty();
		const y = anchorDate.getUTCFullYear();
		const m = anchorDate.getUTCMonth() + 1;
		const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
		const firstWeekday = getIsoWeekdayIndex(new Date(Date.UTC(y, m - 1, 1)));
		const totalSlots = Math.ceil((firstWeekday + daysInMonth) / 7) * 7;

		const prevMonthDays = new Date(Date.UTC(y, m - 1, 0)).getUTCDate();

		for (let slot = 0; slot < totalSlots; slot++) {
			const dayOffset = slot - firstWeekday + 1;
			if (dayOffset < 1) {
				const prevD = prevMonthDays + dayOffset;
				const prevDate = new Date(Date.UTC(y, m - 2, prevD));
				const padBtn = monthGridEl.createEl('button', {
					type: 'button',
					cls: 'bc-cal-mob-mcell is-outside',
				});
				padBtn.createSpan({ text: String(prevD), cls: 'bc-cal-mob-mcell-num bc-mono' });
				padBtn.createDiv('bc-cal-mob-dots');
				padBtn.onclick = () => selectDay(formatDateUTC(prevDate));
				continue;
			}
			if (dayOffset > daysInMonth) {
				const nextD = dayOffset - daysInMonth;
				const nextDate = new Date(Date.UTC(y, m, nextD));
				const padBtn = monthGridEl.createEl('button', {
					type: 'button',
					cls: 'bc-cal-mob-mcell is-outside',
				});
				padBtn.createSpan({ text: String(nextD), cls: 'bc-cal-mob-mcell-num bc-mono' });
				padBtn.createDiv('bc-cal-mob-dots');
				padBtn.onclick = () => selectDay(formatDateUTC(nextDate));
				continue;
			}

			const iso = `${y}-${String(m).padStart(2, '0')}-${String(dayOffset).padStart(2, '0')}`;
			const isSelected = iso === selectedIso;
			const isToday = iso === todayIso;
			const pCnt = byIso.get(iso)?.length ?? 0;
			const sCnt = secondary?.byIso.get(iso)?.length ?? 0;

			const cell = monthGridEl.createEl('button', {
				type: 'button',
				cls: `bc-cal-mob-mcell ${isSelected ? 'is-selected' : ''} ${isToday ? 'is-today' : ''} ${pCnt + sCnt > 0 ? 'has-items' : ''}`,
				attr: {
					'aria-pressed': String(isSelected),
					'aria-label': pCnt + sCnt > 0 ? `${iso} · ${t('cal_entries_count', { count: pCnt + sCnt })}` : iso,
				},
			});
			cell.dataset.calIso = iso;
			cell.createSpan({ text: String(dayOffset), cls: 'bc-cal-mob-mcell-num bc-mono' });
			appendEventDots(cell, pCnt, sCnt, isSelected);
			cell.onclick = () => selectDay(iso);
		}
	};

	const appendThumb = (host: HTMLElement, record: VaultRecord, cls: string) => {
		const wrap = host.createDiv(cls);
		const src = resolveRecordCoverSrc(space, record, spaceIndex);
		if (src) {
			const img = wrap.createEl('img', {
				cls: 'bc-cal-mob-thumb-img',
				attr: { loading: 'lazy', decoding: 'async', alt: record.title },
			});
			img.draggable = false;
			img.src = src;
		} else {
			wrap.createSpan({ text: record.title.slice(0, 2).toUpperCase(), cls: 'bc-mono bc-cal-mob-thumb-ph' });
		}
	};

	const renderFeed = (
		byIso: Map<string, VaultRecord[]>,
		secondary: CalendarSecondaryLayer | undefined,
		selectedIso: string,
		todayIso: string,
	) => {
		feedScrollEl.empty();
		const secName = secondary?.fieldName ?? '';
		const metaFields = space.calendarMetaFields ?? [];
		const dimRule = space.calendarDimRule;

		const dates: Date[] = [];
		if (gridMode === 'week') {
			const monday = getMondayUTC(anchorDate);
			for (let i = 0; i < 7; i++) {
				dates.push(new Date(monday.getTime() + i * 86400000));
			}
		} else {
			const y = anchorDate.getUTCFullYear();
			const m = anchorDate.getUTCMonth() + 1;
			const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
			for (let d = 1; d <= daysInMonth; d++) {
				dates.push(new Date(Date.UTC(y, m - 1, d)));
			}
		}
		renderedStartIso = dates.length > 0 ? formatDateUTC(dates[0]) : '';
		renderedEndIso = dates.length > 0 ? formatDateUTC(dates[dates.length - 1]) : '';

		// Update active selection for Curio extensions/addons
		const visibleRecs: VaultRecord[] = [];
		const seenPaths = new Set<string>();
		let periodTotal = 0;
		for (const d of dates) {
			const iso = formatDateUTC(d);
			const all = [...(byIso.get(iso) ?? []), ...(secondary?.byIso.get(iso) ?? [])];
			periodTotal += all.length;
			for (const r of all) {
				if (seenPaths.has(r.filePath)) continue;
				seenPaths.add(r.filePath);
				visibleRecs.push(r);
			}
		}
		const y = anchorDate.getUTCFullYear();
		const m = anchorDate.getUTCMonth() + 1;
		const periodLabel = gridMode === 'week'
			? `${formatDateUTC(dates[0])} – ${formatDateUTC(dates[dates.length - 1])}`
			: `${monthsFull[m - 1] ?? String(m)} ${y}`;
		const qTrim = searchQuery.trim();
		const parts = [periodLabel, ...(qTrim ? [`"${qTrim}"`] : [])];
		onUpdateSelection(visibleRecs, `${space.name} · ${t('nav_calendar')} (${parts.join(' · ')})`);

		const feed = feedScrollEl.createDiv('bc-cal-mob-feed');
		const hasFilters = Boolean(qTrim) || Boolean(dimRule?.property && dimRule.mode !== 'show');

		if (periodTotal === 0 && hasFilters) {
			const emptyCard = feed.createDiv('bc-cal-mob-empty-card');
			emptyCard.createDiv({
				text: t('empty_records'),
				cls: 'bc-cal-mob-empty-msg',
			});
			const resetBtn = emptyCard.createEl('button', {
				type: 'button',
				text: t('rec_clear_filters'),
				cls: 'bc-btn bc-btn-accent',
			});
			resetBtn.onclick = async () => {
				searchQuery = '';
				secondaryDateField = '';
				activeDateField = defaultDateField;
				hideEmptyDays = false;
				showCovers = hasCoverRole;
				await params.onResetFilters();
				refreshAll(false);
			};
			return;
		}

		let renderedGroups = 0;
		let staggerIdx = 0;

		for (const d of dates) {
			const iso = formatDateUTC(d);
			const primaryItems = byIso.get(iso) ?? [];
			const secItems = secondary?.byIso.get(iso) ?? [];
			const dayItems: VaultRecord[] = [...primaryItems, ...secItems];
			const secSet = new Set<VaultRecord>(secItems);

			const isSelected = iso === selectedIso;
			const isToday = iso === todayIso;
			// Always keep the selected day visible so tapping any date in the strip/grid gives immediate feedback
			if (hideEmptyDays && dayItems.length === 0 && !isSelected) continue;
			renderedGroups++;

			const group = feed.createDiv(`bc-cal-mob-day-group ${isSelected ? 'is-selected' : ''} ${isToday ? 'is-today' : ''}`);
			group.dataset.calIso = iso;

			const wkName = daysShort[getIsoWeekdayIndex(d)];
			const moShort = monthsShort[d.getUTCMonth()];
			const dayTitle = isToday
				? `${t('cal_today')} · ${wkName}`
				: `${wkName} · ${moShort} ${d.getUTCDate()}`;

			const head = group.createDiv('bc-cal-mob-day-head');
			const headLeft = head.createEl('button', {
				type: 'button',
				cls: 'bc-cal-mob-day-head-btn',
			});
			headLeft.createSpan({
				text: String(d.getUTCDate()),
				cls: `bc-cal-mob-day-badge bc-mono ${isSelected ? 'is-selected' : ''} ${isToday ? 'is-today' : ''}`,
			});
			headLeft.createSpan({ text: dayTitle, cls: 'bc-cal-mob-day-label' });
			if (primaryItems.length > 0) {
				headLeft.onclick = () => onDrillToRecords(space.id, activeDateField, iso);
			} else {
				headLeft.onclick = () => selectDay(iso);
			}

			head.createSpan({
				text: dayItems.length > 0
					? t('cal_entries_count', { count: dayItems.length })
					: t('cal_empty_day'),
				cls: 'bc-cal-mob-day-count bc-mono',
			});

			if (dayItems.length === 0) {
				group.createDiv({ text: t('cal_empty_day'), cls: 'bc-cal-mob-empty-slot' });
				continue;
			}

			if (layout === 'grid') {
				const grid = group.createDiv('bc-cal-mob-grid');
				for (const r of dayItems) {
					const isSec = secSet.has(r);
					const isFaded = Boolean(dimRule?.mode === 'fade' && matchesDimRule(r, space, dimRule));
					const meta = extractMetaSnippets(r, space, metaFields).join(' · ');
					const rf = space.features.diaryRatingField;
					const card = showCovers
						? renderPosterCard({
							parent: grid,
							record: r,
							space,
							spaceIndex,
							metaText: meta,
							showRating: Boolean(rf),
							faded: isFaded,
							compact: true,
							onClick: () => onOpenInspector(space, dayItems, r.filePath),
						})
						: (() => {
							const pill = grid.createEl('button', {
								type: 'button',
								cls: `bc-cal-entry ${isFaded ? 'is-faded' : ''}`,
							});
							pill.onclick = () => onOpenInspector(space, dayItems, r.filePath);
							const body = pill.createDiv('bc-poster-body');
							body.createDiv({ text: r.title, cls: 'bc-poster-title', attr: { 'aria-label': r.title } });
							if (meta) body.createDiv({ text: meta, cls: 'bc-poster-sub bc-mono' });
							return pill;
						})();
					card.classList.add('bc-cal-card-enter');
					card.style.setProperty('--stagger', String(Math.min(staggerIdx++, 14)));
					if (isSec) applyCalendarSecondaryBadge(card, secName, iso);
				}
			} else if (layout === 'list') {
				const listBox = group.createDiv('bc-cal-mob-list-box');
				for (const r of dayItems) {
					const isSec = secSet.has(r);
					const isFaded = Boolean(dimRule?.mode === 'fade' && matchesDimRule(r, space, dimRule));
					const rowBtn = listBox.createEl('button', {
						type: 'button',
						cls: `bc-cal-mob-list-row ${isFaded ? 'is-faded' : ''} ${isSec ? 'is-secondary' : ''}`,
					});
					rowBtn.onclick = () => onOpenInspector(space, dayItems, r.filePath);

					if (showCovers) {
						appendThumb(rowBtn, r, 'bc-cal-mob-list-thumb');
					}

					const info = rowBtn.createDiv('bc-cal-mob-list-info');
					info.createDiv({ text: r.title, cls: 'bc-cal-mob-list-title' });
					const snippets = extractMetaSnippets(r, space, metaFields);
					if (snippets.length > 0 || isSec) {
						const sub = info.createDiv('bc-cal-mob-list-sub bc-mono');
						if (snippets.length > 0) sub.createSpan({ text: snippets.join(' · ') });
						if (isSec) {
							const micro = sub.createSpan('bc-cal-sec-micro');
							micro.createSpan('bc-cal-sec-dot');
							micro.createSpan({ text: secName });
						}
					}

					const rating = extractRecordRating(r, space);
					if (rating) {
						const rWrap = rowBtn.createDiv('bc-cal-mob-rating');
						appendStarRating(rWrap, rating.raw, rating.scale, 10);
					}
				}
			} else {
				// Agenda: Trakt-style rich poster cards
				const cards = group.createDiv('bc-cal-mob-cards');
				for (const r of dayItems) {
					const isSec = secSet.has(r);
					const isFaded = Boolean(dimRule?.mode === 'fade' && matchesDimRule(r, space, dimRule));
					const card = cards.createEl('button', {
						type: 'button',
						cls: `bc-cal-mob-card bc-cal-card-enter ${isFaded ? 'is-faded' : ''} ${isSec ? 'is-secondary' : ''}`,
					});
					card.style.setProperty('--stagger', String(Math.min(staggerIdx++, 14)));
					card.onclick = () => onOpenInspector(space, dayItems, r.filePath);

					if (showCovers) {
						appendThumb(card, r, 'bc-cal-mob-card-thumb');
					}

					const body = card.createDiv('bc-cal-mob-card-body');
					const topLine = body.createDiv('bc-cal-mob-card-top');
					topLine.createDiv({ text: r.title, cls: 'bc-cal-mob-card-title' });

					const rating = extractRecordRating(r, space);
					if (rating) {
						const rWrap = topLine.createDiv('bc-cal-mob-rating');
						appendStarRating(rWrap, rating.raw, rating.scale, 10);
					}

					const chips = extractColoredChips(r, space, metaFields);
					if (chips.length > 0 || isSec) {
						const metaRow = body.createDiv('bc-cal-mob-card-meta');
						for (const ch of chips) {
							const pill = metaRow.createSpan({
								text: ch.label,
								cls: 'bc-cal-meta-chip bc-mono',
								attr: { 'aria-label': ch.label },
							});
							pill.dataset.hue = String(ch.hue);
						}
						if (isSec) {
							const micro = metaRow.createSpan('bc-cal-sec-micro');
							micro.createSpan('bc-cal-sec-dot');
							micro.createSpan({ text: secName });
						}
					}
				}
			}
		}

		// Period empty state fallback (e.g. hideEmptyDays with 0 rendered groups)
		if (renderedGroups === 0) {
			const emptyCard = feed.createDiv('bc-cal-mob-empty-card');
			emptyCard.createDiv({
				text: t('empty_diary'),
				cls: 'bc-cal-mob-empty-msg',
			});
		}
	};

	const refreshAll = (scrollSelectedToTop: boolean) => {
		if (destroyed || !shell.isConnected) return;
		const byIso = buildActiveIndex();
		const secondary = buildSecondaryLayer();
		const todayIso = formatDateUTC(new Date());
		const selectedIso = formatDateUTC(anchorDate);
		const y = anchorDate.getUTCFullYear();
		const m = anchorDate.getUTCMonth() + 1;

		monthLabelEl.textContent = `${monthsShort[m - 1] ?? String(m)} ${y}`;
		todayBtn.dataset.active = String(selectedIso === todayIso);

		const activeFilterCount = countActiveCalendarMobileFilters(getFiltersState());
		filterBadgeEl.textContent = String(activeFilterCount);
		filterBadgeEl.classList.toggle('bc-hidden', activeFilterCount === 0);

		const isMonthOpen = gridMode === 'month';
		weekModeBtn.dataset.active = String(!isMonthOpen);
		weekModeBtn.setAttribute('aria-selected', String(!isMonthOpen));
		monthModeBtn.dataset.active = String(isMonthOpen);
		monthModeBtn.setAttribute('aria-selected', String(isMonthOpen));

		weekStripWrap.classList.toggle('is-collapsed', isMonthOpen);
		monthCollapseEl.classList.toggle('is-open', isMonthOpen);

		renderActiveChips();
		renderWeekStrip(byIso, secondary, selectedIso, todayIso);
		renderMiniMonth(byIso, secondary, selectedIso, todayIso);
		renderFeed(byIso, secondary, selectedIso, todayIso);
		filterSheet.sync(getFiltersState());

		if (scrollSelectedToTop) {
			if (rafId !== null) win.cancelAnimationFrame(rafId);
			rafId = win.requestAnimationFrame(() => {
				rafId = null;
				focusIso(selectedIso, false);
			});
		}
	};

	// Initial render: immediately show selected day at top of feed with ZERO scrolling
	refreshAll(true);

	return {
		focusIso,
		stepPeriod,
		jumpToToday,
		openFilters: () => filterSheet.open(getFiltersState()),
		destroy: () => {
			destroyed = true;
			if (searchTimer !== null) {
				win.clearTimeout(searchTimer);
				searchTimer = null;
			}
			if (pulseTimer !== null) {
				win.clearTimeout(pulseTimer);
				pulseTimer = null;
			}
			if (rafId !== null) {
				win.cancelAnimationFrame(rafId);
				rafId = null;
			}
			filterSheet.destroy();
		},
	};
}
