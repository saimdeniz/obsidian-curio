import type { SpaceConfig, VaultRecord } from '../../types';
import type { SpaceIndex } from '../../core/SpaceIndex';
import { formatDateUTC, getIsoWeekdayIndex } from '../../core/DateUtils';
import { attachBatchLoader } from '../../ui/primitives';
import { t, tList } from '../../i18n';
import { renderPosterCard, resolveSpacePosterStyle } from '../calendar/CalendarHelpers';
import type { DiaryEventRow, DiarySortMode } from './DiaryIndex';

export interface DiaryPosterViewParams {
	parent: HTMLElement;
	space: SpaceConfig;
	spaceIndex: SpaceIndex;
	events: DiaryEventRow[];
	allOrdered: VaultRecord[];
	sortMode: DiarySortMode;
	registerObserver: (obs: IntersectionObserver) => void;
	onFilterMonth: (year: number, month: number) => void;
	onFilterYear: (year: number) => void;
	onOpenInspector: (space: SpaceConfig, records: VaultRecord[], filePath: string) => void;
}

interface DayGroup {
	iso: string;
	date: Date;
	items: DiaryEventRow[];
}

/**
 * Trakt History-inspired Chronological Poster Feed:
 * Groups entries by day with horizontal 2:3 `object-fit: contain` poster strips,
 * clickable month/year stamps, 5-star ratings, and progressive BatchLoader scrolling.
 */
export function renderDiaryPosterView(params: DiaryPosterViewParams): void {
	const {
		parent, space, spaceIndex, events, allOrdered, sortMode,
		registerObserver, onFilterMonth, onFilterYear, onOpenInspector,
	} = params;

	const monthsShort = tList('months_short');
	const daysShort = tList('days_short');
	const ratingField = space.features.diaryRatingField;
	const ratingScale = space.features.diaryRatingScale ?? 10;
	const pStyle = resolveSpacePosterStyle(space, space.features.diaryPosterStyle);

	parent.style.setProperty('--bc-hist-card-w', `${pStyle.cardSize}px`);
	parent.style.setProperty('--bc-hist-aspect', `${(1 / pStyle.aspectRatio).toFixed(4)}`);
	parent.style.setProperty('--bc-hist-fit', pStyle.imageFit);

	// If sorted by rating, render a unified flat poster grid so score order is crystal clear
	if (sortMode === 'rating-desc' || sortMode === 'rating-asc') {
		const grid = parent.createDiv('bc-hist-poster-grid');
		attachBatchLoader({
			parent,
			total: events.length,
			batchSize: 36,
			rootMargin: '360px',
			registerObserver,
			onRenderBatch: (start, end) => {
				for (let i = start; i < end; i++) {
					const ev = events[i];
					const ratingVal = ev.ratingRaw !== null && Number.isFinite(ev.ratingRaw) ? ev.ratingRaw : null;
					const badge = ratingVal !== null
						? `${Number.isInteger(ratingVal) ? ratingVal : ratingVal.toFixed(1)}/${ratingScale}`
						: formatDateUTC(ev.anchorDate).slice(0, 7);
					renderPosterCard({
						parent: grid,
						record: ev.rec,
						space,
						spaceIndex,
						badge,
						metaText: formatDateUTC(ev.anchorDate),
						showRating: Boolean(ratingField),
						onClick: () => onOpenInspector(space, allOrdered, ev.rec.filePath),
					});
				}
			},
		});
		return;
	}

	// Chronological day-grouped poster strips (Trakt History style)
	const groupMap = new Map<string, DayGroup>();
	for (const ev of events) {
		const iso = formatDateUTC(ev.anchorDate);
		let grp = groupMap.get(iso);
		if (!grp) {
			grp = { iso, date: ev.anchorDate, items: [] };
			groupMap.set(iso, grp);
		}
		grp.items.push(ev);
	}
	const groups = [...groupMap.values()];
	const host = parent.createDiv('bc-hist-groups');

	attachBatchLoader({
		parent,
		total: groups.length,
		batchSize: 20,
		rootMargin: '420px',
		registerObserver,
		onRenderBatch: (start, end) => {
			for (let i = start; i < end; i++) {
				const grp = groups[i];
				const yr = grp.date.getUTCFullYear();
				const mo = grp.date.getUTCMonth() + 1;
				const day = String(grp.date.getUTCDate()).padStart(2, '0');
				const wk = daysShort[getIsoWeekdayIndex(grp.date)];

				const sec = host.createDiv('bc-hist-day-group bc-hist-rail-row');
				const railCol = sec.createDiv('bc-hist-rail-col');
				const dotBtn = railCol.createEl('button', {
					type: 'button',
					cls: 'bc-hist-rail-date',
					attr: { title: t('diary_filter_month_tip', { month: monthsShort[mo - 1], year: yr }) },
				});
				dotBtn.createSpan({ text: day, cls: 'bc-hist-rail-day bc-display' });
				dotBtn.createSpan({ text: `${monthsShort[mo - 1]} · ${wk}`, cls: 'bc-hist-rail-mo bc-mono' });
				dotBtn.onclick = () => onFilterMonth(yr, mo);

				const yrBtn = railCol.createEl('button', {
					type: 'button',
					text: String(yr),
					cls: 'bc-hist-yr-btn bc-mono',
					attr: { title: t('diary_filter_year_tip', { year: yr }) },
				});
				yrBtn.onclick = () => onFilterYear(yr);
				railCol.createDiv('bc-hist-rail-line');

				const mainCol = sec.createDiv('bc-hist-rail-main');
				const head = mainCol.createDiv('bc-hist-rail-head bc-mono');
				head.createSpan({ text: t('cal_entries_count', { count: grp.items.length }) });

				const strip = mainCol.createDiv('bc-hist-poster-strip');
				for (const ev of grp.items) {
					const ratingVal = ev.ratingRaw !== null && Number.isFinite(ev.ratingRaw) ? ev.ratingRaw : null;
					const badge = ev.durationDays
						? `${ev.durationDays}${t('unit_day_short')}`
						: ratingVal !== null
						? `${Number.isInteger(ratingVal) ? ratingVal : ratingVal.toFixed(1)}/${ratingScale}`
						: undefined;
					renderPosterCard({
						parent: strip,
						record: ev.rec,
						space,
						spaceIndex,
						badge,
						showRating: Boolean(ratingField),
						onClick: () => onOpenInspector(space, allOrdered, ev.rec.filePath),
					});
				}
			}
		},
	});
}
