import type { DiaryLayoutMode, SpaceConfig, VaultRecord } from '../../types';
import type { SpaceIndex } from '../../core/SpaceIndex';
import { daysBetweenInclusive, getIsoWeekdayIndex } from '../../core/DateUtils';
import { hasSpaceCoverRole, resolveRecordCoverSrc } from '../../core/CoverResolver';
import { safeStr } from '../../core/utils';
import { isValueEmpty } from '../../core/QueryEngine';
import { appendStarRating, extractRecordRating } from '../../core/RatingUtils';
import { createIcon } from '../../ui/primitives';
import { applyPosterDisplayVars } from '../../ui/primitives/PosterDisplayPopover';
import { t, tList } from '../../i18n';
import { renderPosterCard, resolveSpacePosterStyle } from '../calendar/CalendarHelpers';
import type { OnThisDayHit } from '../home/HomeHelpers';
import type { DiaryColumnMeta, ParsedDiaryRecord } from './DiaryIndex';

const IN_PROGRESS_INITIAL_CAP = 12;
const ON_THIS_DAY_LEDGER_CAP = 5;
const MAX_MOBILE_ROW_META_PILLS = 2;

/** Appends a compact mobile metadata pill for Letterboxd-style Diary rows; returns true when rendered. */
export function appendDiaryMobileMetaPill(parent: HTMLElement, col: DiaryColumnMeta, raw: unknown): boolean {
	if (col.type === 'boolean') {
		const isTrue = raw === true || safeStr(raw).toLowerCase() === 'true';
		if (!isTrue) return false;
		const pill = parent.createSpan('bc-diary-mob-pill');
		createIcon(pill, 'check', 10);
		pill.createSpan({ text: col.key });
		return true;
	}
	if (col.type === 'list' && Array.isArray(raw)) {
		const items = raw.map(v => String(v ?? '').trim()).filter(Boolean);
		if (!items.length) return false;
		const text = items.length > 1 ? `${items[0]} +${items.length - 1}` : items[0];
		parent.createSpan({ text, cls: 'bc-diary-mob-pill', attr: { 'aria-label': items.join(', ') } });
		return true;
	}
	if (isValueEmpty(raw)) return false;
	const str = Array.isArray(raw) ? raw.join(', ') : String(raw).trim();
	if (!str) return false;
	const cls = col.type === 'number' ? 'bc-diary-mob-pill bc-mono' : 'bc-diary-mob-pill';
	parent.createSpan({ text: str, cls, attr: { 'aria-label': `${col.key}: ${str}` } });
	return true;
}

function appendDiaryMobilePoster(
	row: HTMLElement,
	rec: VaultRecord,
	space: SpaceConfig,
	coverKey: string | undefined,
	spaceIndex: SpaceIndex,
): void {
	if (!coverKey && !hasSpaceCoverRole(space)) return;
	const poster = row.createDiv('bc-diary-mob-poster');
	const src = resolveRecordCoverSrc(space, rec, spaceIndex);
	if (src) {
		const img = createEl('img', { cls: 'bc-diary-mob-poster-img' });
		img.loading = 'lazy';
		img.decoding = 'async';
		img.alt = rec.title;
		img.src = src;
		poster.appendChild(img);
	} else {
		poster.classList.add('is-placeholder');
		poster.createSpan({
			text: rec.title.trim().charAt(0).toUpperCase() || '·',
			cls: 'bc-diary-mob-poster-mono',
		});
	}
}

/** Appends a typed Diary ledger cell (boolean, list micro-tag, number, or text). */
export function appendDiaryTypedCell(parent: HTMLElement, col: DiaryColumnMeta, raw: unknown): void {
	const cell = createDiv();
	cell.className = `bc-diary-col-cell bc-diary-col-${col.type}`;

	if (col.type === 'boolean') {
		const isTrue = raw === true || safeStr(raw).toLowerCase() === 'true';
		if (isTrue) {
			createIcon(cell, 'check', 13);
			cell.classList.add('bc-u-accent');
		} else {
			cell.textContent = '—';
			cell.classList.add('bc-text-faint');
		}
	} else if (col.type === 'list' && Array.isArray(raw)) {
		const items = raw.map(v => String(v ?? '').trim()).filter(Boolean);
		if (!items.length) {
			cell.textContent = '—';
			cell.classList.add('bc-text-faint');
		} else {
			const chip = createSpan();
			chip.className = 'bc-diary-micro-tag';
			chip.textContent = items[0];
			cell.appendChild(chip);
			if (items.length > 1) {
				const more = createSpan();
				more.className = 'bc-mono';
				more.textContent = `+${items.length - 1}`;
				more.classList.add('bc-s-197');
				cell.appendChild(more);
			}
		}
	} else if (isValueEmpty(raw)) {
		cell.textContent = '—';
		cell.classList.add('bc-text-faint');
	} else {
		const str = Array.isArray(raw) ? raw.join(', ') : String(raw);
		cell.textContent = str;
		cell.setAttribute('aria-label', str);
	}
	parent.appendChild(cell);
}

/**
 * Renders the layout-aware History "In Progress" section matching `On This Day` 1:1:
 * - Poster layout: native day-group rule header + `renderPosterCard` grid matching live Display settings
 * - Ledger layout: native accent section rule + pixel-aligned `.bc-diary-ledger-row` matching `ledgerGridTemplate`
 */
export function renderDiaryInProgressSection(params: {
	parent: HTMLElement;
	layout: DiaryLayoutMode;
	space: SpaceConfig;
	spaceIndex: SpaceIndex;
	inProgress: ParsedDiaryRecord[];
	allOrdered: VaultRecord[];
	coverKey: string | undefined;
	showCovers?: boolean;
	ruleLabel: string;
	collapsed?: boolean;
	showAllInProgress: boolean;
	fmtShort: (d: Date) => string;
	today: Date;
	ledgerGridTemplate: string;
	hasSpanCol: boolean;
	hasRatingCol: boolean;
	columns: DiaryColumnMeta[];
	isMobileMode?: boolean;
	onOpenInspector: (space: SpaceConfig, records: VaultRecord[], filePath: string) => void;
	onConfigureRule?: (anchor: HTMLElement) => void;
	onToggleCollapse?: () => void;
	onExpandAll: () => void;
}): void {
	const {
		parent,
		layout,
		space,
		spaceIndex,
		inProgress,
		allOrdered,
		coverKey,
		showCovers = true,
		ruleLabel,
		collapsed = false,
		showAllInProgress,
		fmtShort,
		today,
		ledgerGridTemplate,
		hasSpanCol,
		hasRatingCol,
		columns,
		isMobileMode,
		onOpenInspector,
		onConfigureRule,
		onToggleCollapse,
		onExpandAll,
	} = params;

	const mobile = isMobileMode
		?? Boolean(parent.closest('.curio-studio[data-ui-mode="mobile"], .bc-mobile-mode'));

	const ms = tList('months_short');
	const daysShort = tList('days_short');
	const shown = showAllInProgress ? inProgress : inProgress.slice(0, IN_PROGRESS_INITIAL_CAP);

	const appendRuleControls = (target: HTMLElement) => {
		if (ruleLabel && ruleLabel !== '—') {
			target.createSpan({ text: ruleLabel, cls: 'bc-otd-field bc-mono' });
		}
		if (onConfigureRule) {
			const cfgBtn = target.createEl('button', {
				type: 'button',
				cls: 'bc-btn bc-btn-ghost bc-btn-icon bc-diary-rule-btn',
				attr: { 'aria-label': t('diary_inprog_rule_cfg') },
			});
			createIcon(cfgBtn, 'sliders-horizontal', 12);
			cfgBtn.onclick = (e) => {
				e.stopPropagation();
				onConfigureRule(cfgBtn);
			};
		}
		if (onToggleCollapse) {
			const togBtn = target.createEl('button', {
				type: 'button',
				cls: 'bc-otd-collapse-btn bc-mono',
				attr: { 'aria-label': collapsed ? 'Expand' : 'Collapse' },
			});
			createIcon(togBtn, collapsed ? 'chevron-down' : 'chevron-up', 14);
			togBtn.onclick = (e) => {
				e.stopPropagation();
				onToggleCollapse();
			};
		}
	};

	// 1. Poster History Layout — native Poster Cards strip (identical to On This Day & day groups!)
	if (layout === 'posters') {
		applyPosterDisplayVars(parent, 'hist', resolveSpacePosterStyle(space, space.features.diaryPosterStyle));
		const sec = parent.createDiv(`bc-hist-day-group bc-otd-poster-group${collapsed ? ' is-collapsed' : ''}`);
		const head = sec.createDiv('bc-hist-day-head bc-otd-rule-head');

		const left = head.createDiv('bc-hist-day-left');
		if (onToggleCollapse) {
			left.classList.add('bc-diary-inprog-clickable');
			left.onclick = onToggleCollapse;
		}
		const ico = createIcon(left, 'circle-dot', 14, 'bc-otd-rule-ico');
		ico.classList.add('bc-s-201');
		left.createSpan({ text: t('diary_in_progress'), cls: 'bc-otd-poster-title bc-display' });
		left.createSpan({ text: String(inProgress.length), cls: 'bc-hist-wk bc-mono' });

		const right = head.createDiv('bc-diary-inprog-head-right');
		appendRuleControls(right);

		if (collapsed) return;

		const strip = sec.createDiv('bc-hist-poster-strip');
		const showRating = Boolean(space.features.diaryRatingField);
		for (const item of shown) {
			const dayCount = item.start ? daysBetweenInclusive(item.start, today) : null;
			const badge = dayCount !== null ? t('diary_day_n', { n: dayCount }) : t('diary_active');
			renderPosterCard({
				parent: strip,
				record: item.rec,
				space,
				spaceIndex,
				badge,
				metaText: item.start ? fmtShort(item.start) : undefined,
				showRating,
				onClick: () => onOpenInspector(space, allOrdered, item.rec.filePath),
			});
		}
		if (!showAllInProgress && inProgress.length > IN_PROGRESS_INITIAL_CAP) {
			const expandBtn = sec.createEl('button', {
				type: 'button',
				cls: 'bc-load-sentinel',
				text: t('diary_show_all', { count: inProgress.length }),
			});
			expandBtn.onclick = onExpandAll;
		}
		return;
	}

	// 2. Broadsheet Ledger Layout — exact column alignment with `On This Day` & Ledger rows below
	const sec = parent.createDiv(`bc-diary-section bc-otd-ledger-sec${collapsed ? ' is-collapsed' : ''}`);
	const head = sec.createDiv('bc-otd-ledger-head');
	const headLeft = head.createSpan('bc-otd-head-left bc-mono');
	if (onToggleCollapse) {
		headLeft.classList.add('bc-diary-inprog-clickable');
		headLeft.onclick = onToggleCollapse;
	}
	createIcon(headLeft, 'circle-dot', 13);
	headLeft.createSpan({ text: t('diary_in_progress'), cls: 'bc-otd-title' });
	headLeft.createSpan({ text: String(inProgress.length), cls: 'bc-otd-cnt' });

	const headRight = head.createSpan('bc-otd-head-right bc-mono');
	appendRuleControls(headRight);

	if (collapsed) return;

	if (mobile) {
		parent.closest('.bc-diary-band')?.classList.add('has-mob-ledger');
		const mobList = sec.createDiv('bc-diary-mob-ledger');
		const frag = createFragment();
		for (const item of shown) {
			const row = createDiv('bc-diary-mob-row');
			row.setAttribute('role', 'button');
			row.tabIndex = 0;
			const openEntry = () => onOpenInspector(space, allOrdered, item.rec.filePath);
			row.onclick = openEntry;
			row.onkeydown = (e) => {
				if (e.key === 'Enter' || e.key === ' ') {
					e.preventDefault();
					openEntry();
				}
			};

			// 1. 38x38 Framed Date Box (MON / DD or NOW / ···)
			const dayBox = row.createDiv('bc-diary-mob-day is-stacked');
			if (item.start) {
				dayBox.createSpan({ text: ms[item.start.getUTCMonth()].toUpperCase(), cls: 'bc-diary-mob-day-mo' });
				dayBox.createSpan({ text: String(item.start.getUTCDate()).padStart(2, '0'), cls: 'bc-diary-mob-day-num' });
			} else {
				dayBox.createSpan({ text: t('diary_now_stamp'), cls: 'bc-diary-mob-day-mo' });
				dayBox.createSpan({ text: '···', cls: 'bc-diary-mob-day-num' });
			}

			// 2. 36x52 Rounded Poster Thumbnail
			appendDiaryMobilePoster(row, item.rec, space, coverKey, spaceIndex);

			// 3. Compact 2-Line Stack: Title + Year | Day-N Pill + Rating + Meta
			const body = row.createDiv('bc-diary-mob-body');
			const line1 = body.createDiv('bc-diary-mob-line1');
			line1.createSpan({
				text: item.rec.title,
				cls: 'bc-diary-mob-title',
				attr: { 'aria-label': item.rec.title },
			});
			if (item.start) {
				line1.createSpan({ text: String(item.start.getUTCFullYear()), cls: 'bc-diary-mob-year bc-mono' });
			}

			const line2 = body.createDiv('bc-diary-mob-line2');
			const dayCount = item.start ? daysBetweenInclusive(item.start, today) : null;
			line2.createSpan({
				text: dayCount !== null ? t('diary_day_n', { n: dayCount }) : t('diary_active'),
				cls: 'bc-diary-mob-pill is-accent bc-mono',
			});

			if (hasRatingCol) {
				const rating = extractRecordRating(item.rec, space);
				if (rating) appendStarRating(line2, rating.raw, rating.scale, 12);
			}

			let pillCount = 0;
			for (let ci = 0; ci < columns.length && pillCount < MAX_MOBILE_ROW_META_PILLS; ci++) {
				if (appendDiaryMobileMetaPill(line2, columns[ci], item.colRawValues[ci])) {
					pillCount++;
				}
			}

			frag.appendChild(row);
		}
		mobList.appendChild(frag);

		if (!showAllInProgress && inProgress.length > IN_PROGRESS_INITIAL_CAP) {
			const expandBtn = sec.createEl('button', {
				type: 'button',
				cls: 'bc-load-sentinel',
				text: t('diary_show_all', { count: inProgress.length }),
			});
			expandBtn.onclick = onExpandAll;
		}
		return;
	}

	const ledgerWrap = sec.createDiv('bc-diary-ledger-scroll bc-scroll');
	const ledger = ledgerWrap.createDiv('bc-diary-ledger');
	const rowsHost = ledger.createDiv('bc-diary-ledger-rows');
	const frag = createFragment();

	for (const item of shown) {
		const row = createDiv();
		row.className = 'bc-diary-ledger-row bc-otd-ledger-row';
		row.style.gridTemplateColumns = ledgerGridTemplate;
		row.onclick = () => onOpenInspector(space, allOrdered, item.rec.filePath);

		// 1. MONTH / YEAR Stamp (start date or ACTIVE stamp)
		const monthCell = createDiv();
		monthCell.className = 'bc-diary-month-cell';
		const stamp = createDiv();
		stamp.className = 'bc-diary-stamp';
		const moEl = createSpan('bc-diary-stamp-mo');
		const yrEl = createSpan('bc-diary-stamp-yr');
		if (item.start) {
			moEl.textContent = ms[item.start.getUTCMonth()].toUpperCase();
			yrEl.textContent = String(item.start.getUTCFullYear());
		} else {
			moEl.textContent = t('diary_now_stamp');
			yrEl.textContent = '···';
		}
		stamp.appendChild(moEl);
		stamp.appendChild(yrEl);
		monthCell.appendChild(stamp);
		row.appendChild(monthCell);

		// 2. DAY + Weekday
		const dayCell = createDiv();
		dayCell.className = 'bc-diary-day-cell';
		const dayBig = createDiv();
		dayBig.className = 'bc-diary-day-num';
		const wk = createDiv();
		wk.className = 'bc-diary-day-wk';
		if (item.start) {
			dayBig.textContent = String(item.start.getUTCDate()).padStart(2, '0');
			wk.textContent = daysShort[getIsoWeekdayIndex(item.start)];
		} else {
			dayBig.textContent = '—';
			wk.textContent = '';
		}
		dayCell.appendChild(dayBig);
		dayCell.appendChild(wk);
		row.appendChild(dayCell);

		// 3. ENTRY (Thumb + Title + Day-N / Active micro-pill)
		const entryCell = createDiv();
		entryCell.className = 'bc-diary-entry-cell';
		if (showCovers && (coverKey || hasSpaceCoverRole(space))) {
			const src = resolveRecordCoverSrc(space, item.rec, spaceIndex);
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
		ttl.textContent = item.rec.title;
		ttl.setAttribute('aria-label', item.rec.title);
		titleWrap.appendChild(ttl);
		const dayCount = item.start ? daysBetweenInclusive(item.start, today) : null;
		const statusPill = createSpan();
		statusPill.className = 'bc-otd-yr bc-mono';
		statusPill.textContent = dayCount !== null ? t('diary_day_n', { n: dayCount }) : t('diary_active');
		titleWrap.appendChild(statusPill);
		entryCell.appendChild(titleWrap);
		row.appendChild(entryCell);

		// 4. SPAN (optional)
		if (hasSpanCol) {
			const spanCell = createDiv();
			spanCell.className = 'bc-diary-span-cell';
			spanCell.textContent = item.start ? `${fmtShort(item.start)} → …` : t('diary_active');
			row.appendChild(spanCell);
		}

		// 5. RATING (optional)
		if (hasRatingCol) {
			const rCell = createDiv();
			rCell.className = 'bc-diary-rating-cell';
			const rating = extractRecordRating(item.rec, space);
			if (rating) appendStarRating(rCell, rating.raw, rating.scale, 11);
			else {
				const dash = createSpan();
				dash.className = 'bc-mono bc-text-faint';
				dash.textContent = '—';
				rCell.appendChild(dash);
			}
			row.appendChild(rCell);
		}

		// 6. Custom Ledger columns
		columns.forEach((col, ci) => {
			appendDiaryTypedCell(row, col, item.colRawValues[ci]);
		});

		// 7. Trailing action slot (aligns with Ledger open-btn column)
		const actCell = createDiv();
		actCell.className = 'bc-diary-act-cell';
		row.appendChild(actCell);

		frag.appendChild(row);
	}
	rowsHost.appendChild(frag);

	if (!showAllInProgress && inProgress.length > IN_PROGRESS_INITIAL_CAP) {
		const expandBtn = sec.createEl('button', {
			type: 'button',
			cls: 'bc-load-sentinel',
			text: t('diary_show_all', { count: inProgress.length }),
		});
		expandBtn.onclick = onExpandAll;
	}
}

/**
 * Renders the layout-aware "On This Day" anniversary section in History:
 * - Poster layout: native day-group rule header + full `renderPosterCard` grid matching live Display settings
 * - Ledger layout: native accent section rule + column-aligned `.bc-diary-ledger-row` rows
 */
export function renderDiaryOnThisDaySection(params: {
	parent: HTMLElement;
	layout: DiaryLayoutMode;
	space: SpaceConfig;
	spaceIndex: SpaceIndex;
	hits: OnThisDayHit[];
	dateField: string | undefined;
	coverKey: string | undefined;
	showCovers?: boolean;
	collapsed: boolean;
	today: Date;
	ledgerGridTemplate: string;
	hasSpanCol: boolean;
	hasRatingCol: boolean;
	columns: DiaryColumnMeta[];
	isMobileMode?: boolean;
	showAllOnThisDay: boolean;
	onExpandAllOnThisDay: () => void;
	onFilterMonth: (year: number, month: number) => void;
	onFilterYear: (year: number) => void;
	onToggleCollapse: () => void;
	onOpenInspector: (space: SpaceConfig, records: VaultRecord[], filePath: string) => void;
}): void {
	const {
		parent,
		layout,
		space,
		spaceIndex,
		hits,
		dateField,
		coverKey,
		showCovers = true,
		collapsed,
		today,
		ledgerGridTemplate,
		hasSpanCol,
		hasRatingCol,
		columns,
		isMobileMode,
		showAllOnThisDay,
		onExpandAllOnThisDay,
		onFilterMonth,
		onFilterYear,
		onToggleCollapse,
		onOpenInspector,
	} = params;
	if (!hits.length) return;

	const mobile = isMobileMode
		?? Boolean(parent.closest('.curio-studio[data-ui-mode="mobile"], .bc-mobile-mode'));

	const ms = tList('months_short');
	const daysShort = tList('days_short');
	const dateLabel = `${ms[today.getMonth()].toUpperCase()} ${String(today.getDate()).padStart(2, '0')}`;
	const pool = hits.map(h => h.rec);

	if (layout === 'posters') {
		applyPosterDisplayVars(parent, 'hist', resolveSpacePosterStyle(space, space.features.diaryPosterStyle));
		const sec = parent.createDiv(`bc-hist-day-group bc-otd-poster-group${collapsed ? ' is-collapsed' : ''}`);
		const head = sec.createDiv('bc-hist-day-head bc-otd-rule-head');

		const left = head.createDiv('bc-hist-day-left');
		const ico = createIcon(left, 'calendar-clock', 14, 'bc-otd-rule-ico');
		ico.classList.add('bc-s-201');
		left.createSpan({ text: t('otd_title'), cls: 'bc-otd-poster-title bc-display' });
		left.createSpan({ text: dateLabel, cls: 'bc-hist-wk bc-mono' });
		if (dateField) left.createSpan({ text: `· ${dateField}`, cls: 'bc-hist-wk bc-mono' });

		const toggleBtn = head.createEl('button', { type: 'button', cls: 'bc-otd-collapse-btn bc-mono' });
		toggleBtn.createSpan({ text: t('cal_entries_count', { count: hits.length }) });
		createIcon(toggleBtn, collapsed ? 'chevron-right' : 'chevron-down', 13);
		toggleBtn.onclick = onToggleCollapse;

		if (collapsed) return;

		const strip = sec.createDiv('bc-hist-poster-strip');
		const showRating = Boolean(space.features.diaryRatingField);
		for (const hit of hits) {
			renderPosterCard({
				parent: strip,
				record: hit.rec,
				space,
				spaceIndex,
				badge: `${hit.year} · ${t('otd_years_ago', { n: hit.yearsAgo })}`,
				showRating,
				onClick: () => onOpenInspector(space, pool, hit.rec.filePath),
			});
		}
		return;
	}

	// Native Broadsheet Ledger Layout (zero foreign box; exact column alignment with ledger below)
	const sec = parent.createDiv(`bc-diary-section bc-otd-ledger-sec${collapsed ? ' is-collapsed' : ''}`);
	const head = sec.createEl('button', { type: 'button', cls: 'bc-otd-ledger-head' });
	const headLeft = head.createSpan('bc-otd-head-left bc-mono');
	createIcon(headLeft, 'calendar-clock', 13);
	headLeft.createSpan({ text: t('otd_title'), cls: 'bc-otd-title' });
	headLeft.createSpan({ text: dateLabel, cls: 'bc-otd-date' });
	headLeft.createSpan({ text: String(hits.length), cls: 'bc-otd-cnt' });

	const headRight = head.createSpan('bc-otd-head-right bc-mono');
	if (dateField) headRight.createSpan({ text: dateField, cls: 'bc-otd-field' });
	createIcon(headRight, collapsed ? 'chevron-right' : 'chevron-down', 13);
	head.onclick = onToggleCollapse;

	if (collapsed) return;

	const shownHits = showAllOnThisDay ? hits : hits.slice(0, ON_THIS_DAY_LEDGER_CAP);

	if (mobile) {
		parent.closest('.bc-diary-band')?.classList.add('has-mob-ledger');
		const mobList = sec.createDiv('bc-diary-mob-ledger');
		const frag = createFragment();
		for (const hit of shownHits) {
			const row = createDiv('bc-diary-mob-row');
			row.setAttribute('role', 'button');
			row.tabIndex = 0;
			const openEntry = () => onOpenInspector(space, pool, hit.rec.filePath);
			row.onclick = openEntry;
			row.onkeydown = (e) => {
				if (e.key === 'Enter' || e.key === ' ') {
					e.preventDefault();
					openEntry();
				}
			};

			const hitMonth = hit.date.getUTCMonth() + 1;
			const dayBox = row.createDiv('bc-diary-mob-day is-stacked');
			dayBox.createSpan({ text: ms[hitMonth - 1].toUpperCase(), cls: 'bc-diary-mob-day-mo' });
			dayBox.createSpan({ text: String(hit.date.getUTCDate()).padStart(2, '0'), cls: 'bc-diary-mob-day-num' });

			appendDiaryMobilePoster(row, hit.rec, space, coverKey, spaceIndex);

			const body = row.createDiv('bc-diary-mob-body');
			const line1 = body.createDiv('bc-diary-mob-line1');
			line1.createSpan({
				text: hit.rec.title,
				cls: 'bc-diary-mob-title',
				attr: { 'aria-label': hit.rec.title },
			});
			line1.createSpan({ text: String(hit.year), cls: 'bc-diary-mob-year bc-mono' });

			const line2 = body.createDiv('bc-diary-mob-line2');
			line2.createSpan({
				text: t('otd_years_ago', { n: hit.yearsAgo }),
				cls: 'bc-diary-mob-pill is-accent bc-mono',
			});

			if (hasRatingCol) {
				const rating = extractRecordRating(hit.rec, space);
				if (rating) appendStarRating(line2, rating.raw, rating.scale, 12);
			}

			let pillCount = 0;
			for (let ci = 0; ci < columns.length && pillCount < MAX_MOBILE_ROW_META_PILLS; ci++) {
				if (appendDiaryMobileMetaPill(line2, columns[ci], hit.rec.fields[columns[ci].key])) {
					pillCount++;
				}
			}

			frag.appendChild(row);
		}
		mobList.appendChild(frag);

		if (!showAllOnThisDay && hits.length > ON_THIS_DAY_LEDGER_CAP) {
			const expandBtn = sec.createEl('button', {
				type: 'button',
				cls: 'bc-load-sentinel',
				text: t('diary_show_all', { count: hits.length }),
			});
			expandBtn.onclick = onExpandAllOnThisDay;
		}
		return;
	}

	const ledgerWrap = sec.createDiv('bc-diary-ledger-scroll bc-scroll');
	const ledger = ledgerWrap.createDiv('bc-diary-ledger');
	const rowsHost = ledger.createDiv('bc-diary-ledger-rows');

	for (const hit of shownHits) {
		const row = createDiv();
		row.className = 'bc-diary-ledger-row bc-otd-ledger-row';
		row.style.gridTemplateColumns = ledgerGridTemplate;
		row.onclick = () => onOpenInspector(space, pool, hit.rec.filePath);

		// 1. Clickable MONTH / YEAR Stamp (identical button structure to Ledger rows below)
		const monthCell = createDiv();
		monthCell.className = 'bc-diary-month-cell';
		const stamp = createDiv();
		stamp.className = 'bc-diary-stamp';
		const hitMonth = hit.date.getUTCMonth() + 1;
		const moBtn = createEl('button');
		moBtn.type = 'button';
		moBtn.className = 'bc-diary-stamp-mo';
		moBtn.textContent = ms[hitMonth - 1].toUpperCase();
		moBtn.setAttribute('aria-label', t('diary_filter_month_tip', { month: ms[hitMonth - 1], year: hit.year }));
		moBtn.onclick = (e) => {
			e.stopPropagation();
			onFilterMonth(hit.year, hitMonth);
		};
		const yrBtn = createEl('button');
		yrBtn.type = 'button';
		yrBtn.className = 'bc-diary-stamp-yr';
		yrBtn.textContent = String(hit.year);
		yrBtn.setAttribute('aria-label', t('diary_filter_year_tip', { year: hit.year }));
		yrBtn.onclick = (e) => {
			e.stopPropagation();
			onFilterYear(hit.year);
		};
		stamp.appendChild(moBtn);
		stamp.appendChild(yrBtn);
		monthCell.appendChild(stamp);
		row.appendChild(monthCell);

		// 2. DAY + Weekday
		const dayCell = createDiv();
		dayCell.className = 'bc-diary-day-cell';
		const dayBig = createDiv();
		dayBig.className = 'bc-diary-day-num';
		dayBig.textContent = String(hit.date.getUTCDate()).padStart(2, '0');
		const wk = createDiv();
		wk.className = 'bc-diary-day-wk';
		wk.textContent = daysShort[getIsoWeekdayIndex(hit.date)];
		dayCell.appendChild(dayBig);
		dayCell.appendChild(wk);
		row.appendChild(dayCell);

		// 3. ENTRY (Thumb + Title + Years-Ago Pill)
		const entryCell = createDiv();
		entryCell.className = 'bc-diary-entry-cell';
		if (showCovers && (coverKey || hasSpaceCoverRole(space))) {
			const src = resolveRecordCoverSrc(space, hit.rec, spaceIndex);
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
		ttl.textContent = hit.rec.title;
		ttl.setAttribute('aria-label', hit.rec.title);
		titleWrap.appendChild(ttl);
		const agoBadge = createSpan();
		agoBadge.className = 'bc-otd-yr bc-mono';
		agoBadge.textContent = t('otd_years_ago', { n: hit.yearsAgo });
		titleWrap.appendChild(agoBadge);
		entryCell.appendChild(titleWrap);
		row.appendChild(entryCell);

		// 4. SPAN column (if present)
		if (hasSpanCol) {
			const spanCell = createDiv();
			spanCell.className = 'bc-diary-span-cell';
			const sTxt = createSpan();
			sTxt.className = 'bc-diary-span-text';
			sTxt.textContent = hit.iso;
			spanCell.appendChild(sTxt);
			row.appendChild(spanCell);
		}

		// 5. RATING column (if present)
		if (hasRatingCol) {
			const rCell = createDiv();
			rCell.className = 'bc-diary-rating-cell';
			const rating = extractRecordRating(hit.rec, space);
			if (rating) appendStarRating(rCell, rating.raw, rating.scale, 11);
			else {
				const dash = createSpan();
				dash.className = 'bc-mono';
				dash.classList.add('bc-text-faint');
				dash.textContent = '—';
				rCell.appendChild(dash);
			}
			row.appendChild(rCell);
		}

		// 6. Custom metadata columns
		for (const col of columns) {
			appendDiaryTypedCell(row, col, hit.rec.fields[col.key]);
		}

		// 7. Trailing spacer column
		row.appendChild(createDiv());
		rowsHost.appendChild(row);
	}

	if (!showAllOnThisDay && hits.length > ON_THIS_DAY_LEDGER_CAP) {
		const expandBtn = sec.createEl('button', {
			type: 'button',
			cls: 'bc-load-sentinel',
			text: t('diary_show_all', { count: hits.length }),
		});
		expandBtn.onclick = onExpandAllOnThisDay;
	}
}
