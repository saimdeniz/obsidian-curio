import type { VaultRecord } from '../../types';
import { extractDate } from '../../core/DateUtils';
import { hasSpaceCoverRole, resolveRecordCoverSrc } from '../../core/CoverResolver';
import { appendStarRating } from '../../core/RatingUtils';
import {
	createIcon,
	createVirtualList,
	observeVirtualKeepAlive,
	type VirtualListRow,
} from '../../ui/primitives';
import { t, tList } from '../../i18n';
import type { DiaryEventRow } from './DiaryIndex';
import type { DiaryLedgerViewParams } from './DiaryLedgerView';
import { appendDiaryMobileMetaPill } from './DiaryRowRenderer';

const MAX_MOBILE_META_PILLS = 2;

interface MobileMonthGroup {
	yr: number;
	mo: number;
	ym: string;
	events: { ev: DiaryEventRow; idx: number }[];
}

function resolveSecondaryYear(
	rec: VaultRecord,
	primaryDateKey: string | undefined,
	startKey: string | undefined,
	endKey: string | undefined,
): string | null {
	if (!primaryDateKey || primaryDateKey === startKey || primaryDateKey === endKey) return null;
	const dt = extractDate(rec.fields[primaryDateKey]);
	if (!dt) return null;
	return String(dt.getUTCFullYear());
}

/**
 * Letterboxd-inspired Mobile Diary Ledger:
 * - Full-width subtle uppercase Month Divider Strips (`OCTOBER 2026`, `SEPTEMBER 2026`)
 * - Crisp uniform compact rows: 38x38 framed day box + 36x52 rounded poster thumb + 2-line metadata stack
 * - Virtualized via Curio's shared `VirtualList` (60fps on 1,000+ entries) and Pagination-compatible
 */
export function renderDiaryMobileLedgerView(params: DiaryLedgerViewParams): void {
	const {
		parent,
		space,
		spaceIndex,
		visibleEvents,
		activeEvents,
		allOrdered,
		activeColumns,
		hasSpanCol,
		hasRatingCol,
		coverKey,
		showCovers = true,
		ratingScale,
		timelineMode,
		sortMode,
		isCustomSort = false,
		selectedYear,
		selectedMonth,
		isPaginated,
		registerObserver,
		onFilterMonth,
		onOpenInspector,
		appendBottomPagination,
	} = params;

	const monthsFull = tList('months_full');
	const monthsShort = tList('months_short');
	const isRatingSort = isCustomSort || (sortMode !== 'date-desc' && sortMode !== 'date-asc');
	const primaryDateKey = space.roles.primaryDate;
	const startKey = space.features.diaryStartDate;
	const endKey = space.features.diaryEndDate;

	parent.closest('.bc-diary-band')?.classList.add('has-mob-ledger');
	const host = parent.createDiv('bc-diary-mob-ledger');

	const buildMonthDivider = (yr: number, mo: number, count: number): HTMLElement => {
		const strip = createDiv('bc-diary-mob-month');
		const isActive = selectedYear === yr && selectedMonth === mo;
		strip.dataset.active = String(isActive);

		const titleBtn = strip.createEl('button', {
			type: 'button',
			cls: 'bc-diary-mob-month-btn',
			text: `${monthsFull[mo - 1].toUpperCase()} ${yr}`,
			attr: { 'aria-label': t('diary_filter_month_tip', { month: monthsShort[mo - 1], year: yr }) },
		});
		titleBtn.dataset.active = String(isActive);
		titleBtn.onclick = () => onFilterMonth(yr, mo);

		strip.createSpan({
			text: t('cal_entries_count', { count }),
			cls: 'bc-diary-mob-month-cnt bc-mono',
		});
		return strip;
	};

	const buildCompactRow = (ev: DiaryEventRow): HTMLElement => {
		const yr = ev.anchorDate.getUTCFullYear();
		const mo = ev.anchorDate.getUTCMonth() + 1;
		const dayStr = String(ev.anchorDate.getUTCDate()).padStart(2, '0');

		const row = createDiv('bc-diary-mob-row');
		row.setAttribute('role', 'button');
		row.tabIndex = 0;
		const openEntry = () => onOpenInspector(space, allOrdered, ev.rec.filePath);
		row.onclick = openEntry;
		row.onkeydown = (e) => {
			if (e.key === 'Enter' || e.key === ' ') {
				e.preventDefault();
				openEntry();
			}
		};

		// 1. 38x38 Framed Day Number Box
		const dayBox = row.createDiv('bc-diary-mob-day');
		if (isRatingSort) {
			dayBox.classList.add('is-stacked');
			dayBox.createSpan({ text: monthsShort[mo - 1].toUpperCase(), cls: 'bc-diary-mob-day-mo' });
		}
		dayBox.createSpan({ text: dayStr, cls: 'bc-diary-mob-day-num' });

		// 2. 36x52 Rounded Poster Thumbnail (when Space configures a cover property)
		if (showCovers && (coverKey || hasSpaceCoverRole(space))) {
			const poster = row.createDiv('bc-diary-mob-poster');
			const src = resolveRecordCoverSrc(space, ev.rec, spaceIndex);
			if (src) {
				const img = createEl('img', { cls: 'bc-diary-mob-poster-img' });
				img.loading = 'lazy';
				img.decoding = 'async';
				img.alt = ev.rec.title;
				img.src = src;
				poster.appendChild(img);
			} else {
				poster.classList.add('is-placeholder');
				poster.createSpan({
					text: ev.rec.title.trim().charAt(0).toUpperCase() || '·',
					cls: 'bc-diary-mob-poster-mono',
				});
			}
		}

		// 3. Right Text Stack: Line 1 (Bold Title + subtle year) & Line 2 (Stars + dynamic metadata pills)
		const body = row.createDiv('bc-diary-mob-body');

		const line1 = body.createDiv('bc-diary-mob-line1');
		line1.createSpan({
			text: ev.rec.title,
			cls: 'bc-diary-mob-title',
			attr: { 'aria-label': ev.rec.title },
		});

		const yearLabel = resolveSecondaryYear(ev.rec, primaryDateKey, startKey, endKey)
			?? (isRatingSort ? String(yr) : null);
		if (yearLabel) {
			line1.createSpan({ text: yearLabel, cls: 'bc-diary-mob-year bc-mono' });
		}

		const line2 = createDiv('bc-diary-mob-line2');
		let hasLine2Content = false;

		if (hasRatingCol && ev.ratingRaw !== null) {
			appendStarRating(line2, ev.ratingRaw, ratingScale, 12);
			hasLine2Content = true;
		}

		if (timelineMode === 'both') {
			const badge = line2.createSpan({
				cls: ev.kind === 'start' ? 'bc-diary-kind-start bc-s-203' : 'bc-diary-kind-end bc-s-203',
			});
			createIcon(badge, ev.kind === 'start' ? 'play' : 'check', 10);
			badge.createSpan({ text: ev.kind === 'start' ? t('diary_started_badge') : t('diary_finished_badge') });
			hasLine2Content = true;
		}

		let pillCount = 0;
		if (hasSpanCol && ev.durationDays) {
			line2.createSpan({
				text: `${ev.durationDays}${t('unit_day_short')}`,
				cls: 'bc-diary-mob-pill is-accent bc-mono',
			});
			pillCount++;
			hasLine2Content = true;
		}

		for (let cIdx = 0; cIdx < activeColumns.length && pillCount < MAX_MOBILE_META_PILLS; cIdx++) {
			if (appendDiaryMobileMetaPill(line2, activeColumns[cIdx], ev.colRawValues[cIdx])) {
				pillCount++;
				hasLine2Content = true;
			}
		}

		if (hasLine2Content) {
			body.appendChild(line2);
		}

		return row;
	};

	const buildVirtualRows = (sourceEvents: DiaryEventRow[]): VirtualListRow[] => {
		if (isRatingSort) {
			return sourceEvents.map((ev, idx) => ({
				key: `dmr:${idx}:${ev.rec.filePath}:${ev.kind}`,
				estimatedHeight: 72,
				heightGroup: 'diary-mob-row',
				render: () => buildCompactRow(ev),
			}));
		}

		const groups: MobileMonthGroup[] = [];
		for (let idx = 0; idx < sourceEvents.length; idx++) {
			const ev = sourceEvents[idx];
			const yr = ev.anchorDate.getUTCFullYear();
			const mo = ev.anchorDate.getUTCMonth() + 1;
			const ym = `${yr}-${String(mo).padStart(2, '0')}`;
			const last = groups[groups.length - 1];
			if (last && last.ym === ym) {
				last.events.push({ ev, idx });
			} else {
				groups.push({ yr, mo, ym, events: [{ ev, idx }] });
			}
		}

		const flatRows: VirtualListRow[] = [];
		for (let gIdx = 0; gIdx < groups.length; gIdx++) {
			const grp = groups[gIdx];
			flatRows.push({
				key: `dmh:${gIdx}:${grp.ym}:${grp.events.length}`,
				estimatedHeight: 32,
				heightGroup: 'diary-mob-month',
				render: () => buildMonthDivider(grp.yr, grp.mo, grp.events.length),
			});
			for (const { ev, idx } of grp.events) {
				flatRows.push({
					key: `dmr:${idx}:${ev.rec.filePath}:${ev.kind}`,
					estimatedHeight: 72,
					heightGroup: 'diary-mob-row',
					render: () => buildCompactRow(ev),
				});
			}
		}
		return flatRows;
	};

	if (isPaginated) {
		const rows = buildVirtualRows(activeEvents);
		const frag = createFragment();
		for (const r of rows) frag.appendChild(r.render());
		host.appendChild(frag);
		appendBottomPagination();
		return;
	}

	const virt = createVirtualList({
		parent: host,
		overscanBefore: 360,
		overscanAfter: 620,
		rows: buildVirtualRows(visibleEvents),
	});
	const handle = observeVirtualKeepAlive(host, virt);
	registerObserver(handle as unknown as IntersectionObserver);
}
