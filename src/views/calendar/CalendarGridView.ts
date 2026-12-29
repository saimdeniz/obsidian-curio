import type { SpaceConfig, VaultRecord } from '../../types';
import type { SpaceIndex } from '../../core/SpaceIndex';
import { formatDateUTC } from '../../core/DateUtils';
import { hasSpaceCoverRole } from '../../core/CoverResolver';
import { t, tList } from '../../i18n';
import { applyCalendarSecondaryBadge, extractMetaSnippets, matchesDimRule, renderPosterCard } from './CalendarHelpers';

export interface CalendarDragPayload {
	filePath: string;
	title: string;
	prevIso: string;
	spaceId: string;
	dateField: string;
}

export interface CalendarDragBridge {
	getActive: () => CalendarDragPayload | null;
	setActive: (payload: CalendarDragPayload | null) => void;
	resolveDateField: (space: SpaceConfig) => string;
	onDropRecord: (payload: CalendarDragPayload, targetIso: string) => void;
}

/** Secondary date layer: records indexed on `fieldName` (never draggable / never rescheduled). */
export interface CalendarSecondaryLayer {
	fieldName: string;
	byIso: Map<string, VaultRecord[]>;
}

interface DayEntry {
	record: VaultRecord;
	isSecondary: boolean;
}

/** Primary entries first, then secondary entries (same-record same-day duplicates are already skipped upstream). */
function mergeDayEntries(primary: VaultRecord[], secondary: VaultRecord[]): DayEntry[] {
	return [
		...primary.map(record => ({ record, isSecondary: false })),
		...secondary.map(record => ({ record, isSecondary: true })),
	];
}

export function isWritableDateField(field: string): boolean {
	return Boolean(field) && !field.startsWith('file.') && !field.startsWith('formula.');
}

export function attachCalendarDragSource(
	el: HTMLElement,
	payload: CalendarDragPayload,
	bridge?: CalendarDragBridge,
): void {
	if (!bridge || !isWritableDateField(payload.dateField)) return;
	el.draggable = true;
	el.classList.add('bc-cal-draggable');
	el.querySelectorAll('img').forEach(img => { img.draggable = false; });

	el.addEventListener('dragstart', (e) => {
		e.stopPropagation();
		bridge.setActive(payload);
		if (e.dataTransfer) {
			e.dataTransfer.setData('application/x-curio-cal-drag', JSON.stringify(payload));
			e.dataTransfer.setData('text/plain', payload.title);
			e.dataTransfer.effectAllowed = 'move';
		}
		el.classList.add('is-dragging');
	});

	el.addEventListener('dragend', () => {
		el.classList.remove('is-dragging');
		bridge.setActive(null);
		const shell = el.closest('.bc-cal-shell');
		shell?.querySelectorAll('.bc-drop-target').forEach(n => n.classList.remove('bc-drop-target'));
	});
}

export function attachCalendarDropTarget(
	el: HTMLElement,
	targetIso: string,
	bridge?: CalendarDragBridge,
): void {
	if (!bridge) return;

	const isValidTarget = (): boolean => {
		const active = bridge.getActive();
		return Boolean(active && active.prevIso !== targetIso && isWritableDateField(active.dateField));
	};

	el.addEventListener('dragenter', (e) => {
		if (!isValidTarget()) return;
		e.preventDefault();
		el.classList.add('bc-drop-target');
	});

	el.addEventListener('dragover', (e) => {
		if (!isValidTarget()) return;
		e.preventDefault();
		if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
		el.classList.add('bc-drop-target');
	});

	el.addEventListener('dragleave', (e) => {
		const rel = e.relatedTarget as Node | null;
		if (!rel || !el.contains(rel)) {
			el.classList.remove('bc-drop-target');
		}
	});

	el.addEventListener('drop', (e) => {
		e.preventDefault();
		el.classList.remove('bc-drop-target');

		let payload: CalendarDragPayload | null = null;
		const raw = e.dataTransfer?.getData('application/x-curio-cal-drag');
		if (raw) {
			try {
				payload = JSON.parse(raw) as CalendarDragPayload;
			} catch {
				payload = null;
			}
		}
		if (!payload) payload = bridge.getActive();
		bridge.setActive(null);

		if (!payload || payload.prevIso === targetIso || !isWritableDateField(payload.dateField)) return;
		bridge.onDropRecord(payload, targetIso);
	});
}

export interface CalendarGridParams {
	container: HTMLElement;
	space: SpaceConfig | null;
	resolveRecordSpace?: (rec: VaultRecord) => SpaceConfig | undefined;
	spaceIndex: SpaceIndex;
	mode: 'week' | 'month';
	anchorDate: Date;
	activeDateField: string;
	showCovers: boolean;
	byIso: Map<string, VaultRecord[]>;
	secondary?: CalendarSecondaryLayer;
	dragBridge?: CalendarDragBridge;
	onOpenInspector: (space: SpaceConfig, records: VaultRecord[], filePath: string) => void;
	onDrillToRecords: (spaceId: string, field: string, value: string | null) => void;
}

/**
 * 7-Column Editorial Calendar Grid (Month & Week):
 * - Sticky MON–SUN weekday bar
 * - Grouped `.bc-cal-week-row[data-week-row="${w}"]` rows for scroll-synced mini-calendar focus frame
 * - Bold Today cell emphasis + crisp TODAY pill
 * - Drag-to-reschedule cards & day drop targets
 */
export function renderCalendarGridView(params: CalendarGridParams): void {
	const {
		container, space, resolveRecordSpace, spaceIndex, mode, anchorDate, activeDateField,
		showCovers, byIso, secondary, dragBridge, onOpenInspector, onDrillToRecords,
	} = params;
	const secName = secondary?.fieldName ?? '';

	const todayIso = formatDateUTC(new Date());
	const daysShort = tList('days_short');
	const monthsShort = tList('months_short');
	const metaFields = space?.calendarMetaFields ?? [];
	const dimRule = space?.calendarDimRule;
	const isOverview = !space;
	const stagger = { idx: 0 };

	const wrap = container.createDiv('bc-cal-wrap');
	const inner = wrap.createDiv('bc-cal-inner');

	if (mode === 'week') {
		const dayIdx = (anchorDate.getUTCDay() + 6) % 7;
		const monday = new Date(anchorDate.getTime() - dayIdx * 86400000);
		const anchorYear = anchorDate.getUTCFullYear();
		const anchorMonth = anchorDate.getUTCMonth() + 1;
		const firstWeekdayOfMonth = (new Date(Date.UTC(anchorYear, anchorMonth - 1, 1)).getUTCDay() + 6) % 7;
		const anchorWeekRow = Math.floor((firstWeekdayOfMonth + anchorDate.getUTCDate() - 1) / 7);

		const grid = inner.createDiv('bc-cal-grid bc-cal-week-grid bc-cal-week-row');
		grid.dataset.weekRow = String(anchorWeekRow);

		for (let i = 0; i < 7; i++) {
			const d = new Date(monday.getTime() + i * 86400000);
			const iso = formatDateUTC(d);
			const dayItems = byIso.get(iso) ?? [];
			const secItems = secondary?.byIso.get(iso) ?? [];
			const isToday = iso === todayIso;

			const col = grid.createDiv(`bc-cal-cell bc-cal-week-col ${isToday ? 'bc-cal-cell-today' : ''}`);
			col.dataset.calIso = iso;
			attachCalendarDropTarget(col, iso, dragBridge);

			const head = col.createDiv('bc-cal-week-head');
			const leftH = head.createEl('button', { type: 'button', cls: 'bc-cal-day-btn' });
			leftH.createSpan({ text: daysShort[i], cls: 'bc-mono bc-cal-wk-tag' });
			leftH.createSpan({
				text: `${monthsShort[d.getUTCMonth()]} ${d.getUTCDate()}`,
				cls: `bc-cal-day-num ${isToday ? 'bc-cal-day-today' : ''}`,
			});
			if (space && dayItems.length) {
				leftH.onclick = () => onDrillToRecords(space.id, activeDateField, iso);
			}
			if (isToday) {
				head.createSpan({ text: t('cal_today_badge'), cls: 'bc-cal-today-pill bc-mono' });
			} else if (dayItems.length) {
				head.createSpan({ text: String(dayItems.length), cls: 'bc-cal-day-count' });
			}

			const list = col.createDiv('bc-cal-week-list');
			renderDayEntries(
				list, mergeDayEntries(dayItems, secItems), iso, space, resolveRecordSpace, spaceIndex, showCovers,
				metaFields, dimRule, true, isOverview, stagger, dragBridge, onOpenInspector, secName,
			);
		}
		return;
	}

	// Month View
	const year = anchorDate.getUTCFullYear();
	const month = anchorDate.getUTCMonth() + 1;
	const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
	const firstWeekday = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7;
	const totalSlots = Math.ceil((firstWeekday + daysInMonth) / 7) * 7;
	const numWeeks = totalSlots / 7;

	const wkRow = inner.createDiv('bc-cal-weekdays');
	for (const d of daysShort) wkRow.createDiv({ text: d, cls: 'bc-cal-weekday' });

	const grid = inner.createDiv(`bc-cal-grid-weeks ${showCovers ? 'bc-cal-grid-posters' : ''}`);

	for (let w = 0; w < numWeeks; w++) {
		const weekRowEl = grid.createDiv('bc-cal-week-row');
		weekRowEl.dataset.weekRow = String(w);

		for (let col = 0; col < 7; col++) {
			const slot = w * 7 + col;
			const day = slot - firstWeekday + 1;

			if (day < 1 || day > daysInMonth) {
				weekRowEl.createDiv('bc-cal-cell bc-cal-cell-pad');
				continue;
			}

			const iso = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
			const dayItems = byIso.get(iso) ?? [];
			const secItems = secondary?.byIso.get(iso) ?? [];
			const dayEntries = mergeDayEntries(dayItems, secItems);
			const isToday = iso === todayIso;

			const cell = weekRowEl.createDiv(
				`bc-cal-cell ${isToday ? 'bc-cal-cell-today' : ''} ${space && dayItems.length ? 'bc-cal-cell-clickable' : ''}`,
			);
			cell.dataset.calIso = iso;
			cell.dataset.weekRow = String(w);
			attachCalendarDropTarget(cell, iso, dragBridge);

			if (space && dayItems.length) {
				cell.onclick = () => onDrillToRecords(space.id, activeDateField, iso);
			}

			const dayTop = cell.createDiv('bc-cal-day-head');
			dayTop.createSpan({
				text: String(day),
				cls: `bc-cal-day-num ${isToday ? 'bc-cal-day-today' : ''} ${dayItems.length ? 'bc-cal-day-has-items' : ''}`,
			});
			if (isToday) {
				dayTop.createSpan({ text: t('cal_today_badge'), cls: 'bc-cal-today-pill bc-mono' });
			} else if (dayItems.length > 0) {
				dayTop.createSpan({ text: String(dayItems.length), cls: 'bc-cal-day-count' });
			}

			const cap = showCovers ? 4 : 5;
			renderDayEntries(
				cell, dayEntries.slice(0, cap), iso, space, resolveRecordSpace, spaceIndex, showCovers,
				metaFields, dimRule, false, isOverview, stagger, dragBridge, onOpenInspector, secName,
				[...dayItems, ...secItems],
			);

			if (dayEntries.length > cap) {
				const moreBtn = cell.createEl('button', {
					type: 'button',
					text: `+${dayEntries.length - cap} →`,
					cls: 'bc-cal-more',
				});
				moreBtn.onclick = (e) => {
					e.stopPropagation();
					if (space) {
						onDrillToRecords(space.id, activeDateField, iso);
					} else {
						const firstSp = resolveRecordSpace?.(dayItems[0]);
						if (firstSp && dayItems.length) {
							const sameSpaceItems = dayItems.filter(rec => resolveRecordSpace?.(rec)?.id === firstSp.id);
							onOpenInspector(firstSp, sameSpaceItems.length ? sameSpaceItems : [dayItems[0]], dayItems[0].filePath);
						}
					}
				};
			}
		}
	}
}

function renderDayEntries(
	parent: HTMLElement,
	items: DayEntry[],
	iso: string,
	space: SpaceConfig | null,
	resolveRecordSpace: ((rec: VaultRecord) => SpaceConfig | undefined) | undefined,
	spaceIndex: SpaceIndex,
	showCovers: boolean,
	metaFields: string[],
	dimRule: SpaceConfig['calendarDimRule'],
	isWeek: boolean,
	isOverview: boolean,
	stagger: { idx: number },
	dragBridge: CalendarDragBridge | undefined,
	onOpenInspector: (space: SpaceConfig, records: VaultRecord[], filePath: string) => void,
	secondaryName: string,
	fullDayItems?: VaultRecord[],
): void {
	const inspectPool = fullDayItems ?? items.map(e => e.record);
	for (const { record: r, isSecondary } of items) {
		const sp = space ?? resolveRecordSpace?.(r);
		if (!sp) continue;
		const isFaded = Boolean(space && dimRule?.mode === 'fade' && matchesDimRule(r, sp, dimRule));
		const sameSpacePool = isOverview ? [r] : inspectPool;
		const dateField = dragBridge?.resolveDateField(sp) ?? '';
		const dragPayload: CalendarDragPayload = {
			filePath: r.filePath,
			title: r.title,
			prevIso: iso,
			spaceId: sp.id,
			dateField,
		};

		if (showCovers && hasSpaceCoverRole(sp)) {
			const meta = isOverview ? '' : extractMetaSnippets(r, sp, metaFields).join(' · ');
			const card = renderPosterCard({
				parent,
				record: r,
				space: sp,
				spaceIndex,
				badge: isOverview ? sp.name.toUpperCase() : undefined,
				metaText: meta,
				showRating: isWeek,
				faded: isFaded,
				compact: !isWeek,
				onClick: () => onOpenInspector(sp, sameSpacePool, r.filePath),
			});
			card.classList.add('bc-cal-card-enter');
			card.style.setProperty('--stagger', String(Math.min(stagger.idx++, 18)));
			if (isSecondary) {
				// SAFETY: secondary-date entries are never draggable (would overwrite the primary YAML date).
				applyCalendarSecondaryBadge(card, secondaryName, iso);
			} else {
				attachCalendarDragSource(card, dragPayload, dragBridge);
			}
		} else {
			const chip = parent.createEl('button', {
				type: 'button',
				cls: `bc-cal-entry bc-cal-card-enter ${isFaded ? 'is-faded' : ''} ${isSecondary ? 'is-secondary' : ''}`,
			});
			if (isSecondary) {
				chip.draggable = false;
				chip.setAttribute('aria-label', `${secondaryName} · ${iso}`);
				chip.createSpan({ cls: 'bc-cal-sec-dot' });
			}
			chip.style.setProperty('--stagger', String(Math.min(stagger.idx++, 18)));
			if (isOverview) {
				const tag = chip.createSpan({ text: sp.name.slice(0, 3).toUpperCase(), cls: 'bc-mono' });
				tag.classList.add('bc-s-163');
			}
			const ttl = chip.createSpan({ text: r.title });
			ttl.classList.add('bc-u-ellipsis');
			if (isSecondary && isWeek) {
				const micro = chip.createSpan('bc-cal-sec-micro');
				micro.createSpan({ text: secondaryName });
			}
			chip.onclick = (e) => {
				e.stopPropagation();
				onOpenInspector(sp, sameSpacePool, r.filePath);
			};
			if (!isSecondary) attachCalendarDragSource(chip, dragPayload, dragBridge);
		}
	}
}
