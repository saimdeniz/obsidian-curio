import type { SpaceConfig, VaultRecord } from '../../types';
import type { SpaceIndex } from '../../core/SpaceIndex';
import { daysBetweenInclusive, formatDateUTC, getIsoWeekdayIndex } from '../../core/DateUtils';
import { appendStarRating } from '../../core/RatingUtils';
import { attachBatchLoader, createIcon } from '../../ui/primitives';
import { t, tList } from '../../i18n';
import type {
	DiaryColumnMeta,
	DiaryEventRow,
	DiarySortMode,
	DiaryTimelineMode,
} from './DiaryIndex';
import { appendDiaryTypedCell } from './DiaryRowRenderer';

const DIARY_BATCH_SIZE = 40;

export interface DiaryLedgerViewParams {
	parent: HTMLElement;
	space: SpaceConfig;
	spaceIndex: SpaceIndex;
	visibleEvents: DiaryEventRow[];
	activeEvents: DiaryEventRow[];
	allOrdered: VaultRecord[];
	activeColumns: DiaryColumnMeta[];
	ledgerGridTemplate: string;
	hasSpanCol: boolean;
	hasRatingCol: boolean;
	coverKey?: string;
	ratingScale: number;
	timelineMode: DiaryTimelineMode;
	sortMode: DiarySortMode;
	selectedYear: number | 'all';
	selectedMonth: number | null;
	isPaginated: boolean;
	today: Date;
	fmtShort: (d: Date) => string;
	registerObserver: (obs: IntersectionObserver) => void;
	onFilterMonth: (yr: number, mo: number) => void;
	onFilterYear: (yr: number) => void;
	onOpenInspector: (space: SpaceConfig, records: VaultRecord[], filePath: string) => void;
	onOpenFile: (filePath: string) => void;
	appendBottomPagination: () => void;
}

/**
 * Classic Editorial Ledger (Letterboxd-style chronological table with clickable archival MONTH/YEAR stamps,
 * DAY+weekday, cover thumb, SPAN pill, 5-star Rating, dynamic user columns, and BatchLoader / Pagination).
 */
export function renderDiaryLedgerView(params: DiaryLedgerViewParams): void {
	const {
		parent,
		space,
		spaceIndex,
		visibleEvents,
		activeEvents,
		allOrdered,
		activeColumns,
		ledgerGridTemplate,
		hasSpanCol,
		hasRatingCol,
		coverKey,
		ratingScale,
		timelineMode,
		sortMode,
		selectedYear,
		selectedMonth,
		isPaginated,
		today,
		fmtShort,
		registerObserver,
		onFilterMonth,
		onFilterYear,
		onOpenInspector,
		onOpenFile,
		appendBottomPagination,
	} = params;

	const monthsShort = tList('months_short');
	const daysShort = tList('days_short');

	const ledgerWrap = parent.createDiv('bc-diary-ledger-scroll bc-scroll');
	const ledger = ledgerWrap.createDiv('bc-diary-ledger');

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
	const forceStampEveryRow = sortMode === 'rating-desc' || sortMode === 'rating-asc';

	const renderLedgerRange = (sourceEvents: DiaryEventRow[], startIdx: number, endIdx: number) => {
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
			row.onclick = () => onOpenInspector(space, allOrdered, ev.rec.filePath);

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
				moBtn.dataset.active = String(selectedYear === yr && selectedMonth === mo);
				moBtn.onclick = (e) => {
					e.stopPropagation();
					onFilterMonth(yr, mo);
				};

				const yrBtn = createEl('button');
				yrBtn.type = 'button';
				yrBtn.className = 'bc-diary-stamp-yr';
				yrBtn.textContent = String(yr);
				yrBtn.title = t('diary_filter_year_tip', { year: yr });
				yrBtn.dataset.active = String(selectedYear === yr && selectedMonth === null);
				yrBtn.onclick = (e) => {
					e.stopPropagation();
					onFilterYear(yr);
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
			if (timelineMode === 'both') {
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
			openBtn.onclick = (e) => { e.stopPropagation(); onOpenFile(ev.rec.filePath); };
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
			parent,
			total: visibleEvents.length,
			batchSize: DIARY_BATCH_SIZE,
			rootMargin: '360px',
			registerObserver,
			onRenderBatch: (startIdx, endIdx) => renderLedgerRange(visibleEvents, startIdx, endIdx),
		});
	}
}
