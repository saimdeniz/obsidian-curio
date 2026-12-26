import { formatDateUTC } from '../../core/DateUtils';
import { heatmapLevelFor } from '../../core/utils';
import { bindChartTooltip, createEditorialDropdown, createIcon } from '../../ui/primitives';
import type { DiaryEventRow } from './DiaryIndex';
import { formatLocaleNumber, t, tList } from '../../i18n';

export interface DiaryHeatmapBarParams {
	host: HTMLElement;
	stream: DiaryEventRow[];
	selectedYear: number | 'all';
	selectedMonth: number | null;
	collapsed: boolean;
	onToggleCollapsed: () => void;
	onSelectYear: (yr: number | 'all') => void;
	onSelectMonth: (yr: number, month: number) => void;
}

/**
 * Unified Curio Stats Heatmap + WeTrakr/MDBList Controls for History:
 * Reuses Curio Stats' exact `.bc-heat-*` matrix, M/W/F day axis, `var(--bc-heat-0..4)` ramp,
 * `Less ▪▪▪▪▪ More` legend, and `ChartTooltip` — paired with a single `< YYYY ⌄ >` year stepper,
 * center month summary, `Hide heatmap ▴` button, and clickable `Jan 26 … Dec 26` month strip.
 */
export function renderDiaryHeatmapBar(params: DiaryHeatmapBarParams): void {
	const {
		host,
		stream,
		selectedYear,
		selectedMonth,
		collapsed,
		onToggleCollapsed,
		onSelectYear,
		onSelectMonth,
	} = params;
	host.empty();

	const yearsSet = new Set<number>();
	const countByDay = new Map<string, number>();
	const countByYear = new Map<number, number>();
	for (const ev of stream) {
		const y = ev.anchorDate.getUTCFullYear();
		yearsSet.add(y);
		countByYear.set(y, (countByYear.get(y) ?? 0) + 1);
		const iso = formatDateUTC(ev.anchorDate);
		countByDay.set(iso, (countByDay.get(iso) ?? 0) + 1);
	}
	const years = [...yearsSet].sort((a, b) => b - a);
	if (!years.length) return;

	const activeYear = selectedYear === 'all' ? years[0] : selectedYear;
	const yrIdx = years.indexOf(activeYear);
	const monthsShort = tList('months_short');
	const monthsFull = tList('months_full');
	const shortDays = tList('days_short');

	// Compute active year metrics & month totals
	const monthTotals = new Array<number>(12).fill(0);
	const yearDays: string[] = [];
	let maxDay = 0;
	let yrTotal = 0;
	for (const [iso, c] of countByDay.entries()) {
		if (!iso.startsWith(`${activeYear}-`)) continue;
		yrTotal += c;
		yearDays.push(iso);
		if (c > maxDay) maxDay = c;
		const moIdx = Number(iso.slice(5, 7)) - 1;
		if (moIdx >= 0 && moIdx < 12) monthTotals[moIdx] += c;
	}
	yearDays.sort();
	let longestStreak = 0;
	let curRun = 0;
	let prevMs = -1;
	for (const iso of yearDays) {
		const ms = Date.parse(`${iso}T00:00:00Z`);
		if (prevMs >= 0 && ms - prevMs === 86_400_000) curRun++;
		else curRun = 1;
		if (curRun > longestStreak) longestStreak = curRun;
		prevMs = ms;
	}

	const box = host.createDiv(`bc-diary-hm-card${collapsed ? ' is-collapsed' : ''}`);

	// ── Single Clean Header Row: Left (< 2026 ⌄ > · N entries) | Center (Active Month/Year) | Right (Hide/Show heatmap) ──
	const head = box.createDiv('bc-diary-hm-head');

	const headL = head.createDiv('bc-diary-hm-head-l');
	const stepper = headL.createDiv('bc-diary-hm-stepper');
	const prevBtn = stepper.createEl('button', {
		type: 'button',
		cls: 'bc-heat-yr-btn',
		attr: { 'aria-label': t('cmd_period_prev') },
	});
	createIcon(prevBtn, 'chevron-left', 12);
	prevBtn.disabled = yrIdx < 0 || yrIdx >= years.length - 1;
	prevBtn.onclick = () => {
		if (yrIdx >= 0 && yrIdx < years.length - 1) onSelectYear(years[yrIdx + 1]);
	};

	createEditorialDropdown({
		parent: stepper,
		mono: true,
		value: String(activeYear),
		options: years.map(y => ({ value: String(y), label: String(y), meta: String(countByYear.get(y) ?? 0) })),
		onChange: (val) => onSelectYear(Number(val)),
	});

	const nextBtn = stepper.createEl('button', {
		type: 'button',
		cls: 'bc-heat-yr-btn',
		attr: { 'aria-label': t('cmd_period_next') },
	});
	createIcon(nextBtn, 'chevron-right', 12);
	nextBtn.disabled = yrIdx <= 0;
	nextBtn.onclick = () => {
		if (yrIdx > 0) onSelectYear(years[yrIdx - 1]);
	};

	const yrEntryWord = yrTotal === 1 ? t('home_ytd_entry_one') : t('home_ytd_entry_many');
	const activeDaysLbl = `${yearDays.length} ${t('streak_active_days').toLowerCase()}`;
	const desktopStatText = collapsed
		? `· ${formatLocaleNumber(yrTotal)} ${yrEntryWord} · ${activeDaysLbl}`
		: `${formatLocaleNumber(yrTotal)} ${yrEntryWord} · ${yearDays.length}d`;
	headL.createSpan({
		text: desktopStatText,
		cls: 'bc-mono bc-diary-hm-stat',
	});

	// Center readout (Selected Month or All Year — expanded desktop only; mobile hides it, collapsed stays single-line)
	if (!collapsed) {
		const headMid = head.createDiv('bc-diary-hm-mid');
		if (selectedYear === activeYear && selectedMonth !== null) {
			const moCount = monthTotals[selectedMonth - 1];
			const moEntryWord = moCount === 1 ? t('home_ytd_entry_one') : t('home_ytd_entry_many');
			headMid.createDiv({ text: monthsFull[selectedMonth - 1], cls: 'bc-diary-hm-mid-title' });
			headMid.createDiv({
				text: `${formatLocaleNumber(moCount)} ${moEntryWord}`,
				cls: 'bc-mono bc-diary-hm-mid-sub',
			});
		} else {
			headMid.createDiv({ text: String(activeYear), cls: 'bc-diary-hm-mid-title' });
			headMid.createDiv({
				text: `${activeDaysLbl} · ${longestStreak}d ${t('streak_longest').toLowerCase()}`,
				cls: 'bc-mono bc-diary-hm-mid-sub',
			});
		}
	}

	// Right Collapse/Expand Button (full text on desktop, compact Hide/Show on mobile)
	const toggleLabelFull = collapsed ? t('diary_hm_show') : t('diary_hm_hide');
	const toggleLabelShort = collapsed ? t('cal_vis_show') : t('cal_vis_hide');
	const toggleBtn = head.createEl('button', {
		type: 'button',
		cls: 'bc-btn bc-btn-ghost bc-mono bc-diary-hm-toggle',
		attr: {
			'aria-label': toggleLabelFull,
			'aria-expanded': String(!collapsed),
		},
	});
	toggleBtn.createSpan({ text: toggleLabelFull, cls: 'bc-diary-hm-toggle-full' });
	toggleBtn.createSpan({ text: toggleLabelShort, cls: 'bc-diary-hm-toggle-short' });
	createIcon(toggleBtn, collapsed ? 'chevron-down' : 'chevron-up', 12);
	toggleBtn.onclick = onToggleCollapsed;

	// Mobile single-line mono stats summary directly below the header row (hidden on desktop)
	const mobStatsText = (selectedYear === activeYear && selectedMonth !== null)
		? `${monthsFull[selectedMonth - 1]} ${activeYear} · ${formatLocaleNumber(monthTotals[selectedMonth - 1])} ${monthTotals[selectedMonth - 1] === 1 ? t('home_ytd_entry_one') : t('home_ytd_entry_many')}`
		: `${formatLocaleNumber(yrTotal)} ${yrEntryWord} · ${t('heat_active_days', { days: yearDays.length, streak: longestStreak })}`;
	box.createDiv({ text: mobStatsText, cls: 'bc-mono bc-diary-hm-mob-stats' });

	if (collapsed) return;

	// ── Shared Curio Stats `.bc-heat-*` 52-Week Matrix ──
	const wrap = box.createDiv('bc-heat-wrap bc-scroll');
	const inner = wrap.createDiv('bc-heat-inner');

	const matrixRow = inner.createDiv('bc-heat-matrix-row');
	const dayLabels = matrixRow.createDiv('bc-heat-days');
	dayLabels.createSpan({ text: shortDays[0].slice(0, 1) });
	dayLabels.createSpan({ text: shortDays[2].slice(0, 1) });
	dayLabels.createSpan({ text: shortDays[4].slice(0, 1) });

	const colsEl = matrixRow.createDiv('bc-heat-cols');
	const jan1 = new Date(Date.UTC(activeYear, 0, 1));
	const dec31 = new Date(Date.UTC(activeYear, 11, 31));
	const offsetMon = (jan1.getUTCDay() + 6) % 7;
	let cur = new Date(jan1.getTime() - offsetMon * 86_400_000);
	let weekGuard = 0;

	while (cur <= dec31 && ++weekGuard <= 54) {
		const col = colsEl.createDiv('bc-heat-col');
		for (let d = 0; d < 7; d++) {
			const iso = formatDateUTC(cur);
			const inYear = cur.getUTCFullYear() === activeYear;
			const cell = col.createDiv('bc-heat-cell');
			if (!inYear) {
				cell.classList.add('bc-heatmap-out');
			} else {
				const val = countByDay.get(iso) ?? 0;
				const lvl = heatmapLevelFor(val, Math.max(1, maxDay));
				cell.dataset.lvl = String(lvl);
				const clickMo = cur.getUTCMonth() + 1;
				if (val > 0) {
					cell.onclick = () => onSelectMonth(activeYear, clickMo);
				} else {
					cell.classList.add('bc-cursor-default');
				}
				bindChartTooltip(cell, {
					title: iso,
					value: `${formatLocaleNumber(val)} ${val === 1 ? t('home_ytd_entry_one') : t('home_ytd_entry_many')}`,
					hint: val > 0 ? t('chart_click_filter') : undefined,
				});
			}
			cur = new Date(cur.getTime() + 86_400_000);
		}
	}

	// ── WeTrakr Bottom Month Quick-Jump Pill Strip (`Jan 26 … Dec 26` on desktop, 4x3 chips on mobile) ──
	const yrShort = String(activeYear).slice(-2);
	const moStrip = box.createDiv('bc-diary-hm-mo-strip bc-mono');
	for (let m = 0; m < 12; m++) {
		const cnt = monthTotals[m];
		const mBtn = moStrip.createEl('button', {
			type: 'button',
			cls: 'bc-diary-hm-mo-pill',
			attr: { title: `${monthsFull[m]} ${activeYear}: ${cnt}` },
		});
		mBtn.createSpan({ text: `${monthsShort[m]} ${yrShort}`, cls: 'bc-diary-hm-mo-txt-full' });
		mBtn.createSpan({ text: monthsShort[m], cls: 'bc-diary-hm-mo-txt-short' });
		mBtn.createSpan({ cls: 'bc-diary-hm-mo-dot', attr: { 'aria-hidden': 'true' } });
		mBtn.dataset.active = String(selectedYear === activeYear && selectedMonth === m + 1);
		mBtn.dataset.empty = String(cnt === 0);
		mBtn.onclick = () => onSelectMonth(activeYear, m + 1);
	}

	// ── Shared Curio Stats Legend Footer ──
	const foot = box.createDiv('bc-heat-footer');
	foot.createSpan({ text: t('diary_hm_hint'), cls: 'bc-diary-hm-hint-txt' });
	const legend = foot.createDiv('bc-u-flex-row-tight bc-diary-hm-legend');
	legend.createSpan({ text: t('heat_less') });
	for (let lvl = 0; lvl <= 4; lvl++) {
		const sw = legend.createSpan('bc-diary-hm-leg-sq');
		sw.dataset.lvl = String(lvl);
	}
	legend.createSpan({ text: t('heat_more') });
}
