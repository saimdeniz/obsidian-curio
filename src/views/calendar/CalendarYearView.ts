import type { SpaceConfig, VaultRecord } from '../../types';
import { formatDateUTC } from '../../core/DateUtils';
import { tList } from '../../i18n';
import type { CalendarSecondaryLayer } from './CalendarGridView';

export interface CalendarYearParams {
	container: HTMLElement;
	space: SpaceConfig | null;
	year: number;
	activeDateField: string;
	byIso: Map<string, VaultRecord[]>;
	secondary?: CalendarSecondaryLayer;
	onSelectMonth: (month: number, day?: number) => void;
	onDrillToRecords: (spaceId: string, field: string, value: string | null) => void;
}

/** 12-Month Editorial Broadsheet Heatmap Overview. */
export function renderCalendarYearView(params: CalendarYearParams): void {
	const { container, space, year, activeDateField, byIso, secondary, onSelectMonth, onDrillToRecords } = params;
	const monthsFull = tList('months_full');
	const daysShort = tList('days_short');
	const todayIso = formatDateUTC(new Date());

	const yearPrefix = `${year}-`;
	let maxDay = 1;
	for (const [iso, arr] of byIso.entries()) {
		if (iso.startsWith(yearPrefix) && arr.length > maxDay) maxDay = arr.length;
	}

	const wrap = container.createDiv('bc-cal-year-wrap');
	const grid = wrap.createDiv('bc-cal-year-grid');

	for (let m = 1; m <= 12; m++) {
		const daysInMonth = new Date(Date.UTC(year, m, 0)).getUTCDate();
		const firstWeekday = (new Date(Date.UTC(year, m - 1, 1)).getUTCDay() + 6) % 7;

		let monthTotal = 0;
		let monthSecTotal = 0;
		for (let d = 1; d <= daysInMonth; d++) {
			const iso = `${year}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
			monthTotal += byIso.get(iso)?.length ?? 0;
			monthSecTotal += secondary?.byIso.get(iso)?.length ?? 0;
		}

		const card = grid.createDiv('bc-cal-year-card bc-cal-card-enter');
		card.style.setProperty('--stagger', String(m - 1));
		const head = card.createDiv('bc-cal-year-head');
		const mBtn = head.createEl('button', {
			type: 'button',
			text: monthsFull[m - 1],
			cls: 'bc-cal-year-title bc-display',
		});
		mBtn.onclick = () => onSelectMonth(m, 1);

		const cnt = head.createSpan({ text: String(monthTotal), cls: 'bc-mono' });
		cnt.classList.add('bc-s-167');
		cnt.style.color = monthTotal > 0 ? 'var(--bc-accent)' : 'var(--bc-ink-faint)';
		if (secondary && monthSecTotal > 0) {
			const secCnt = head.createSpan({
				text: `+${monthSecTotal}`,
				cls: 'bc-cal-sec-tag',
				attr: { 'aria-label': `${secondary.fieldName}: ${monthSecTotal}` },
			});
			secCnt.classList.add('bc-s-168');
		}

		const wkRow = card.createDiv('bc-cal-mini-grid');
		for (const wd of daysShort) wkRow.createDiv({ text: wd[0], cls: 'bc-cal-mini-wk' });

		const miniGrid = card.createDiv('bc-cal-mini-grid');
		for (let i = 0; i < firstWeekday; i++) miniGrid.createDiv('bc-cal-mini-pad');

		for (let d = 1; d <= daysInMonth; d++) {
			const iso = `${year}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
			const items = byIso.get(iso) ?? [];
			const secCount = secondary?.byIso.get(iso)?.length ?? 0;
			const secSuffix = secCount > 0 && secondary ? ` · ${secondary.fieldName}: ${secCount}` : '';
			const cell = miniGrid.createEl('button', {
				type: 'button',
				text: String(d),
				cls: 'bc-cal-mini-day',
			});
			if (iso === todayIso) cell.dataset.today = 'true';
			if (secCount > 0) {
				cell.dataset.secondary = 'true';
				cell.classList.add('bc-s-169');
				const dot = cell.createSpan({ cls: 'bc-cal-sec-dot' });
				dot.classList.add('bc-s-170');
			}
			if (items.length > 0) {
				const ratio = items.length / maxDay;
				const lvl = ratio <= 0.25 ? 1 : ratio <= 0.5 ? 2 : ratio <= 0.75 ? 3 : 4;
				cell.style.backgroundColor = `var(--bc-heat-${lvl})`;
				cell.style.color = lvl >= 3 ? 'var(--bc-accent-fg)' : 'var(--bc-ink)';
				cell.dataset.active = 'true';
				cell.setAttribute('aria-label', `${iso}: ${items.length}${secSuffix}`);
				cell.onclick = () => {
					if (space) onDrillToRecords(space.id, activeDateField, iso);
					else onSelectMonth(m, d);
				};
			} else {
				cell.setAttribute('aria-label', `${iso}${secSuffix}`);
				cell.onclick = () => onSelectMonth(m, d);
			}
		}
	}
}
