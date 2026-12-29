import type { SpaceConfig, VaultRecord } from '../../types';
import type { SpaceIndex } from '../../core/SpaceIndex';
import { formatDateUTC, getIsoWeekdayIndex } from '../../core/DateUtils';
import {
	createVirtualList,
	observeVirtualKeepAlive,
	renderVirtualPosterGrid,
} from '../../ui/primitives';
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

	// If sorted by rating, render a unified flat virtual poster grid so score order is crystal clear
	if (sortMode === 'rating-desc' || sortMode === 'rating-asc') {
		renderVirtualPosterGrid({
			parent,
			items: events,
			cardMinWidth: pStyle.cardSize,
			gapPx: 12,
			aspectRatio: pStyle.aspectRatio,
			extraRowHeight: 56,
			heightGroup: 'poster-row',
			rowClass: 'bc-hist-poster-grid',
			getItemKey: (ev, i) => `${ev.rec.filePath}:${ev.kind}:${i}`,
			renderItem: (ev, _i, rowEl) => {
				const ratingVal = ev.ratingRaw !== null && Number.isFinite(ev.ratingRaw) ? ev.ratingRaw : null;
				const badge = ratingVal !== null
					? `${Number.isInteger(ratingVal) ? ratingVal : ratingVal.toFixed(1)}/${ratingScale}`
					: formatDateUTC(ev.anchorDate).slice(0, 7);
				renderPosterCard({
					parent: rowEl,
					record: ev.rec,
					space,
					spaceIndex,
					badge,
					metaText: formatDateUTC(ev.anchorDate),
					showRating: Boolean(ratingField),
					onClick: () => onOpenInspector(space, allOrdered, ev.rec.filePath),
				});
			},
			registerObserver: (obs) => registerObserver(obs as unknown as IntersectionObserver),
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

	const virt = createVirtualList({
		parent: host,
		overscanBefore: 420,
		overscanAfter: 720,
		rows: groups.map((grp, i) => ({
			key: `hdg:${i}:${grp.iso}:${grp.items.length}`,
			estimatedHeight: Math.max(240, Math.ceil(grp.items.length / 5) * 240 + 48),
			heightGroup: grp.items.length <= 5 ? 'diary-day-single' : undefined,
			render: () => {
				const yr = grp.date.getUTCFullYear();
				const mo = grp.date.getUTCMonth() + 1;
				const day = String(grp.date.getUTCDate()).padStart(2, '0');
				const wk = daysShort[getIsoWeekdayIndex(grp.date)];

				const sec = createDiv('bc-hist-day-group bc-hist-rail-row bc-virt-shelf-row');
				const railCol = sec.createDiv('bc-hist-rail-col');
				const dotBtn = railCol.createEl('button', {
					type: 'button',
					cls: 'bc-hist-rail-date',
					attr: { 'aria-label': t('diary_filter_month_tip', { month: monthsShort[mo - 1], year: yr }) },
				});
				dotBtn.createSpan({ text: day, cls: 'bc-hist-rail-day bc-display' });
				dotBtn.createSpan({ text: `${monthsShort[mo - 1]} · ${wk}`, cls: 'bc-hist-rail-mo bc-mono' });
				dotBtn.onclick = () => onFilterMonth(yr, mo);

				const yrBtn = railCol.createEl('button', {
					type: 'button',
					text: String(yr),
					cls: 'bc-hist-yr-btn bc-mono',
					attr: { 'aria-label': t('diary_filter_year_tip', { year: yr }) },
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
				return sec;
			},
		})),
	});

	const handle = observeVirtualKeepAlive(host, virt);
	registerObserver(handle as unknown as IntersectionObserver);
}
