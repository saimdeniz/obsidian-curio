import type { SpaceConfig, VaultRecord } from '../../types';
import type { SpaceIndex } from '../../core/SpaceIndex';
import { formatDateUTC, getIsoWeekdayIndex } from '../../core/DateUtils';
import { safeStr } from '../../core/utils';
import { FormulaEngine } from '../../core/FormulaEngine';
import { resolveRecordCoverSrc } from '../../core/CoverResolver';
import { appendStarRating, extractRecordRating } from '../../core/RatingUtils';
import { t, tList } from '../../i18n';
import { applyCalendarSecondaryBadge, extractMetaSnippets, matchesDimRule, renderPosterCard } from './CalendarHelpers';
import {
	attachCalendarDragSource,
	attachCalendarDropTarget,
	type CalendarDragBridge,
	type CalendarDragPayload,
	type CalendarSecondaryLayer,
} from './CalendarGridView';

export interface CalendarAgendaListParams {
	container: HTMLElement;
	space: SpaceConfig;
	spaceIndex: SpaceIndex;
	mode: 'week' | 'month';
	layout: 'agenda' | 'list';
	anchorDate: Date;
	activeDateField: string;
	showCovers: boolean;
	hideEmptyDays: boolean;
	byIso: Map<string, VaultRecord[]>;
	secondary?: CalendarSecondaryLayer;
	dragBridge?: CalendarDragBridge;
	onOpenInspector: (space: SpaceConfig, records: VaultRecord[], filePath: string) => void;
	onDrillToRecords: (spaceId: string, field: string, value: string | null) => void;
}

interface MetaChipEntry {
	label: string;
	hue: number;
}

function hashHue(seed: string): number {
	let h = 2166136261;
	for (let i = 0; i < seed.length; i++) {
		h ^= seed.charCodeAt(i);
		h = Math.imul(h, 16777619);
	}
	return (Math.abs(h) % 6) + 1;
}

function extractColoredMetaChips(
	record: VaultRecord,
	space: SpaceConfig,
	fields: string[],
): MetaChipEntry[] {
	const out: MetaChipEntry[] = [];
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
		if (label) {
			out.push({ label, hue: hashHue(`${key}:${label.toLowerCase()}`) });
		}
	}
	return out;
}

/**
 * Trakt-Parity Chronological Day-by-Day Views:
 * - `list`: Horizontal strip of 2:3 editorial poster cards per day (Trakt List view)
 * - `agenda`: Dense horizontal rows with thumbnail, title, date/sub-meta,
 *   RIGHT-ALIGNED colored metadata chips (zero stray dashes), and 5★ stars (Trakt Agenda view)
 * - Full-width tinted accent Today header band (.bc-today-band)
 * - Slim 36px quiet empty-day rows (still valid drag-to-reschedule drop targets!)
 */
export function renderCalendarAgendaListView(params: CalendarAgendaListParams): void {
	const {
		container, space, spaceIndex, mode, layout, anchorDate, activeDateField,
		showCovers, hideEmptyDays, byIso, secondary, dragBridge, onOpenInspector, onDrillToRecords,
	} = params;
	const secName = secondary?.fieldName ?? '';

	const todayIso = formatDateUTC(new Date());
	const monthsFull = tList('months_full');
	const monthsShort = tList('months_short');
	const daysShort = tList('days_short');
	const metaFields = space.calendarMetaFields ?? [];
	const dimRule = space.calendarDimRule;

	const dates: Date[] = [];
	if (mode === 'week') {
		const dayIdx = (anchorDate.getUTCDay() + 6) % 7;
		const monday = new Date(anchorDate.getTime() - dayIdx * 86400000);
		for (let i = 0; i < 7; i++) dates.push(new Date(monday.getTime() + i * 86400000));
	} else {
		const y = anchorDate.getUTCFullYear();
		const m = anchorDate.getUTCMonth() + 1;
		const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
		for (let d = 1; d <= daysInMonth; d++) dates.push(new Date(Date.UTC(y, m - 1, d)));
	}

	const feed = container.createDiv(`bc-cal-feed bc-cal-feed-${layout}`);
	let renderedDays = 0;
	let staggerIdx = 0;

	for (const d of dates) {
		const iso = formatDateUTC(d);
		const primaryItems = byIso.get(iso) ?? [];
		const secItems = secondary?.byIso.get(iso) ?? [];
		// Primary entries first, then secondary-date entries (never draggable).
		const dayItems: VaultRecord[] = [...primaryItems, ...secItems];
		const secSet = new Set<VaultRecord>(secItems);
		if (hideEmptyDays && dayItems.length === 0) continue;
		renderedDays++;

		const isToday = iso === todayIso;
		const wkName = daysShort[getIsoWeekdayIndex(d)];
		const dayNumStr = String(d.getUTCDate()).padStart(2, '0');
		const shortDateLabel = `${monthsShort[d.getUTCMonth()]} ${d.getUTCDate()} · ${wkName}`;

		// Slim 36px quiet empty-day row (not a bulky box, still a valid drop target!)
		if (dayItems.length === 0) {
			const emptyRow = feed.createDiv(
				`bc-cal-day-row bc-cal-day-empty ${isToday ? 'is-today bc-today-band' : ''}`,
			);
			emptyRow.dataset.calIso = iso;
			attachCalendarDropTarget(emptyRow, iso, dragBridge);

			const left = emptyRow.createDiv('bc-cal-empty-left');
			left.createSpan({ text: dayNumStr, cls: 'bc-mono bc-cal-empty-num' });
			left.createSpan({
				text: `${monthsFull[d.getUTCMonth()]} · ${wkName}`,
				cls: 'bc-mono bc-cal-empty-sub',
			});

			const right = emptyRow.createDiv('bc-cal-empty-right');
			if (isToday) {
				right.createSpan({ text: t('cal_today_badge'), cls: 'bc-cal-today-pill bc-mono' });
			}
			right.createSpan({ text: t('cal_empty_day'), cls: 'bc-mono bc-cal-empty-note' });
			continue;
		}

		const row = feed.createDiv(`bc-cal-day-row ${isToday ? 'is-today' : ''}`);
		row.dataset.calIso = iso;
		attachCalendarDropTarget(row, iso, dragBridge);

		const bar = row.createDiv(`bc-cal-day-bar ${isToday ? 'bc-today-band' : ''}`);
		const left = bar.createEl('button', { type: 'button', cls: 'bc-cal-day-bar-left' });
		left.createSpan({ text: dayNumStr, cls: 'bc-display bc-cal-day-big' });
		left.createSpan({
			text: `${monthsFull[d.getUTCMonth()]} · ${wkName}`,
			cls: 'bc-mono bc-cal-day-sub',
		});
		if (primaryItems.length > 0) {
			left.onclick = () => onDrillToRecords(space.id, activeDateField, iso);
		}

		const right = bar.createDiv('bc-cal-day-bar-right');
		if (isToday) right.createSpan({ text: t('cal_today_badge'), cls: 'bc-cal-today-pill bc-mono' });
		right.createSpan({ text: t('cal_entries_count', { count: dayItems.length }), cls: 'bc-mono bc-cal-day-count' });

		if (layout === 'list') {
			// Trakt List view: Horizontal poster cards strip per day
			const strip = row.createDiv('bc-cal-list-strip');
			for (const r of dayItems) {
				const isSec = secSet.has(r);
				const isFaded = Boolean(dimRule?.mode === 'fade' && matchesDimRule(r, space, dimRule));
				const meta = extractMetaSnippets(r, space, metaFields).join(' · ');
				const rf = space.features.diaryRatingField;
				const card = showCovers
					? renderPosterCard({
						parent: strip,
						record: r,
						space,
						spaceIndex,
						metaText: meta,
						showRating: Boolean(rf),
						faded: isFaded,
						onClick: () => onOpenInspector(space, dayItems, r.filePath),
					})
					: (() => {
						const pill = strip.createEl('button', {
							type: 'button',
							cls: `bc-cal-entry ${isFaded ? 'is-faded' : ''}`,
						});
						pill.onclick = (e) => { e.stopPropagation(); onOpenInspector(space, dayItems, r.filePath); };
						const body = pill.createDiv('bc-poster-body');
						body.createDiv({ text: r.title, cls: 'bc-poster-title', attr: { 'aria-label': r.title } });
						if (meta) body.createDiv({ text: meta, cls: 'bc-poster-sub bc-mono' });
						return pill;
					})();
				card.classList.add('bc-cal-card-enter');
				card.style.setProperty('--stagger', String(Math.min(staggerIdx++, 18)));
				if (isSec) {
					// SAFETY: secondary-date entries are never draggable (would overwrite the primary YAML date).
					applyCalendarSecondaryBadge(card, secName, iso);
					continue;
				}
				const dateField = dragBridge?.resolveDateField(space) ?? '';
				const payload: CalendarDragPayload = {
					filePath: r.filePath,
					title: r.title,
					prevIso: iso,
					spaceId: space.id,
					dateField,
				};
				attachCalendarDragSource(card, payload, dragBridge);
			}
		} else {
			// Trakt Agenda view: Dense horizontal rows with thumbnail, title, date/meta,
			// right-aligned colored metadata chips (zero stray dash!), and 5★ stars
			const agendaHost = row.createDiv('bc-cal-agenda-host');
			for (const r of dayItems) {
				const isSec = secSet.has(r);
				const isFaded = Boolean(dimRule?.mode === 'fade' && matchesDimRule(r, space, dimRule));
				const item = agendaHost.createDiv(
					`bc-cal-agenda-row bc-cal-card-enter ${isFaded ? 'is-faded' : ''} ${isSec ? 'is-secondary' : ''}`,
				);
				if (isSec) item.draggable = false;
				item.style.setProperty('--stagger', String(Math.min(staggerIdx++, 18)));
				item.onclick = () => onOpenInspector(space, dayItems, r.filePath);

				if (showCovers) {
					const thumbWrap = item.createDiv('bc-cal-agenda-thumb');
					const src = resolveRecordCoverSrc(space, r, spaceIndex);
					if (src) {
						const img = thumbWrap.createEl('img', {
							attr: { loading: 'lazy', decoding: 'async', alt: r.title, src },
						});
						img.draggable = false;
					} else {
						thumbWrap.createSpan({ text: r.title.slice(0, 2).toUpperCase(), cls: 'bc-mono' });
					}
				}

				const mainInfo = item.createDiv('bc-cal-agenda-main');
				mainInfo.createDiv({ text: r.title, cls: 'bc-display bc-cal-agenda-title' });
				const subEl = mainInfo.createDiv({ cls: 'bc-mono bc-cal-agenda-sub' });
				subEl.createSpan({ text: shortDateLabel });
				if (isSec) {
					const micro = subEl.createSpan({ cls: 'bc-cal-sec-micro' });
					micro.createSpan('bc-cal-sec-dot');
					micro.createSpan({ text: secName });
				}

				const rightCluster = item.createDiv('bc-cal-agenda-right');

				// Colored metadata chips (right-aligned, zero stray dashes!)
				const chips: MetaChipEntry[] = extractColoredMetaChips(r, space, metaFields);

				if (chips.length > 0) {
					const chipWrap = rightCluster.createDiv('bc-cal-agenda-chips');
					for (const chip of chips) {
						const el = chipWrap.createSpan({
							text: chip.label,
							cls: 'bc-cal-meta-chip bc-mono',
							attr: { 'aria-label': chip.label },
						});
						el.dataset.hue = String(chip.hue);
					}
				}

				// 5★ stars — strictly omitted when record is unrated (zero stray "—"!)
				const rating = extractRecordRating(r, space);
				if (rating) {
					const rWrap = rightCluster.createDiv('bc-cal-agenda-rating');
					appendStarRating(rWrap, rating.raw, rating.scale, 11);
				}

				if (isSec) continue;
				const dateField = dragBridge?.resolveDateField(space) ?? '';
				const payload: CalendarDragPayload = {
					filePath: r.filePath,
					title: r.title,
					prevIso: iso,
					spaceId: space.id,
					dateField,
				};
				attachCalendarDragSource(item, payload, dragBridge);
			}
		}
	}

	if (renderedDays === 0) {
		feed.createDiv('bc-empty-state').createDiv({ text: t('empty_diary'), cls: 'bc-empty-desc' });
	}
}
