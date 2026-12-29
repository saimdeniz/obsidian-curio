import { formatDateUTC } from '../../core/DateUtils';
import { heatmapLevelFor } from '../../core/utils';
import { bindChartTooltip, closePopoverForHost, createAnchoredPopover, createIcon } from '../../ui/primitives';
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
 * Unified Curio Stats Heatmap + Editorial Controls for History:
 * Reuses Curio Stats' `.bc-heat-*` matrix, M/W/F day axis, `var(--bc-heat-0..4)` ramp,
 * `Less ▪▪▪▪▪ More` legend, and `ChartTooltip` — paired with a centered transparent
 * Stats-style `< 2026 ⌄ >` / `< All Time ⌄ >` year switcher + frosted popover,
 * `Hide heatmap ▴` toggle, and clickable `Jan 26 … Dec 26` month strip.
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

	const isAll = selectedYear === 'all';
	const activeYear = isAll ? years[0] : selectedYear;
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

	const allTotal = stream.length;
	const allActiveDays = countByDay.size;
	const yrEntryWord = yrTotal === 1 ? t('home_ytd_entry_one') : t('home_ytd_entry_many');
	const allEntryWord = allTotal === 1 ? t('home_ytd_entry_one') : t('home_ytd_entry_many');
	const activeDaysLbl = `${yearDays.length} ${t('streak_active_days').toLowerCase()}`;
	const allActiveDaysLbl = `${allActiveDays} ${t('streak_active_days').toLowerCase()}`;

	const renderYearSwitcher = (parent: HTMLElement, compact: boolean) => {
		const switcher = parent.createDiv(`bc-diary-hm-switcher${compact ? ' is-compact' : ''}`);

		const prevBtn = switcher.createEl('button', {
			type: 'button',
			cls: 'bc-diary-hm-step',
			attr: { 'aria-label': t('cmd_period_prev') },
		});
		createIcon(prevBtn, 'chevron-left', compact ? 12 : 14);
		prevBtn.disabled = isAll ? false : (yrIdx < 0 || yrIdx >= years.length - 1);
		prevBtn.onclick = () => {
			if (isAll) {
				onSelectYear(years[0]);
			} else if (yrIdx >= 0 && yrIdx < years.length - 1) {
				onSelectYear(years[yrIdx + 1]);
			}
		};

		const switcherLabel = isAll ? t('scope_library') : String(activeYear);
		const triggerBtn = switcher.createEl('button', {
			type: 'button',
			cls: 'bc-diary-hm-trigger',
			attr: {
				'aria-label': t('period_jump_title'),
				'aria-haspopup': 'listbox',
			},
		});
		triggerBtn.createSpan({ text: switcherLabel, cls: 'bc-diary-hm-trigger-lbl bc-display' });
		const chevWrap = triggerBtn.createSpan('bc-diary-hm-chev');
		createIcon(chevWrap, 'chevron-down', compact ? 12 : 13);

		triggerBtn.onclick = (e) => {
			e.stopPropagation();
			if (closePopoverForHost(triggerBtn, 'diary-hm-year-picker')) {
				triggerBtn.dataset.open = 'false';
				return;
			}

			triggerBtn.dataset.open = 'true';
			const { el: pop, close } = createAnchoredPopover({
				host: triggerBtn,
				key: 'diary-hm-year-picker',
				align: compact ? 'left' : 'center',
				width: '204px',
				maxHeight: 360,
				onClose: () => {
					if (triggerBtn.isConnected) triggerBtn.dataset.open = 'false';
				},
			});
			pop.addClass('bc-diary-hm-pop');

			const allBtn = pop.createEl('button', { type: 'button', cls: 'bc-diary-hm-pop-item' });
			allBtn.dataset.active = String(isAll);
			allBtn.createSpan({ text: t('scope_library') });
			allBtn.createSpan({ text: formatLocaleNumber(allTotal), cls: 'bc-diary-hm-pop-cnt bc-mono' });
			allBtn.onclick = () => {
				close();
				onSelectYear('all');
			};

			pop.createDiv('bc-diary-hm-pop-div');
			pop.createDiv({ text: t('scope_year').toUpperCase(), cls: 'bc-diary-hm-pop-sec bc-mono' });

			const yList = pop.createDiv('bc-diary-hm-pop-years bc-scroll');
			for (const yr of years) {
				const yBtn = yList.createEl('button', { type: 'button', cls: 'bc-diary-hm-pop-item' });
				yBtn.dataset.active = String(selectedYear === yr);
				yBtn.createSpan({ text: String(yr), cls: 'bc-diary-hm-pop-yr' });
				yBtn.createSpan({
					text: formatLocaleNumber(countByYear.get(yr) ?? 0),
					cls: 'bc-diary-hm-pop-cnt bc-mono',
				});
				yBtn.onclick = () => {
					close();
					onSelectYear(yr);
				};
			}
		};

		const nextBtn = switcher.createEl('button', {
			type: 'button',
			cls: 'bc-diary-hm-step',
			attr: { 'aria-label': t('cmd_period_next') },
		});
		createIcon(nextBtn, 'chevron-right', compact ? 12 : 14);
		nextBtn.disabled = isAll || yrIdx <= 0;
		nextBtn.onclick = () => {
			if (!isAll && yrIdx > 0) onSelectYear(years[yrIdx - 1]);
		};
	};

	const box = host.createDiv(`bc-diary-hm-card${collapsed ? ' is-collapsed' : ''}`);

	// ── Single Clean Header Row ──
	// Expanded desktop: Left (Stats only) | Center (Stats-style < 2026 ⌄ > + subline) | Right (Hide heatmap)
	// Collapsed desktop: Left (Compact < 2026 ⌄ > · stats) | Right (Show heatmap)
	// Mobile (expanded & collapsed): Left (< 2026 ⌄ >) | Right (Hide/Show)
	const head = box.createDiv('bc-diary-hm-head');
	const headL = head.createDiv('bc-diary-hm-head-l');

	if (collapsed) {
		renderYearSwitcher(headL, true);
		const collapsedStatText = isAll
			? `· ${formatLocaleNumber(allTotal)} ${allEntryWord} · ${allActiveDaysLbl}`
			: `· ${formatLocaleNumber(yrTotal)} ${yrEntryWord} · ${activeDaysLbl}`;
		headL.createSpan({
			text: collapsedStatText,
			cls: 'bc-mono bc-diary-hm-stat',
		});
	} else {
		const expandedStatText = isAll
			? `${formatLocaleNumber(allTotal)} ${allEntryWord} · ${allActiveDays}d`
			: `${formatLocaleNumber(yrTotal)} ${yrEntryWord} · ${yearDays.length}d`;
		headL.createSpan({
			text: expandedStatText,
			cls: 'bc-mono bc-diary-hm-stat',
		});

		const headMid = head.createDiv('bc-diary-hm-mid');
		renderYearSwitcher(headMid, false);

		let midSubText: string;
		if (isAll) {
			midSubText = `${activeYear} · ${activeDaysLbl} · ${longestStreak}d ${t('streak_longest').toLowerCase()}`;
		} else if (selectedYear === activeYear && selectedMonth !== null) {
			const moCount = monthTotals[selectedMonth - 1];
			const moEntryWord = moCount === 1 ? t('home_ytd_entry_one') : t('home_ytd_entry_many');
			midSubText = `${monthsFull[selectedMonth - 1]} · ${formatLocaleNumber(moCount)} ${moEntryWord}`;
		} else {
			midSubText = `${activeDaysLbl} · ${longestStreak}d ${t('streak_longest').toLowerCase()}`;
		}
		headMid.createDiv({
			text: midSubText,
			cls: 'bc-mono bc-diary-hm-mid-sub',
		});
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
	const mobStatsText = isAll
		? `${formatLocaleNumber(allTotal)} ${allEntryWord} · ${activeYear}: ${t('heat_active_days', { days: yearDays.length, streak: longestStreak })}`
		: (selectedYear === activeYear && selectedMonth !== null)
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
			attr: { 'aria-label': `${monthsFull[m]} ${activeYear}: ${cnt}` },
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
