import type { OverviewBuiltinCardConfig, TimeScope } from '../../../types';
import type { SpaceSeriesSummary } from '../CrossSpaceOverview';
import { bindChartTooltip, createIcon } from '../../../ui/primitives';
import { formatLocaleNumber, t } from '../../../i18n';

export interface CrossActivityPanelParams {
	grid: HTMLElement;
	cfg: OverviewBuiltinCardConfig;
	title: string;
	editMode: boolean;
	timeScope: TimeScope;
	summaries: SpaceSeriesSummary[];
	bucketLabels: string[];
	bucketTooltipPrefix: string[];
	renderYearNav: (parent: HTMLElement) => void;
	attachEditChrome: (cell: HTMLElement, head: HTMLElement, cfg: OverviewBuiltinCardConfig) => void;
	onSwitchSpace: (spaceId: string) => void;
}

export function renderCrossActivityPanel(params: CrossActivityPanelParams): void {
	const {
		grid,
		cfg,
		title,
		editMode,
		timeScope,
		summaries,
		bucketLabels,
		bucketTooltipPrefix,
		renderYearNav,
		attachEditChrome,
		onSwitchSpace,
	} = params;

	const cell = grid.createEl('article', { cls: `bc-cell bc-span-${cfg.span} bc-h-standard` });
	const head = cell.createDiv('bc-cell-header');
	const titleGroup = head.createDiv('bc-cell-title-group');
	if (editMode) createIcon(titleGroup, 'grip-vertical', 13);
	titleGroup.createSpan({ text: title, cls: 'bc-cell-title', attr: { 'aria-label': title } });

	const rightHead = head.createDiv('bc-ov-head-right');
	if (timeScope === 'year') renderYearNav(rightHead);
	const actTotalField = rightHead.createSpan({ cls: 'bc-cell-field' });
	attachEditChrome(cell, head, cfg);

	const body = cell.createDiv('bc-cell-body');
	const hiddenSpaces = new Set<string>();
	let focusedSpaceId: string | null = null;

	const legendWrap = body.createDiv('bc-xact-legend');
	const chartHost = body.createDiv('bc-xact-chart-host');

	const applyFocus = () => {
		chartHost.querySelectorAll<HTMLElement>('.bc-xact-seg-div').forEach((seg) => {
			const spId = seg.dataset.spaceId ?? '';
			seg.classList.toggle('is-dimmed', focusedSpaceId !== null && spId !== focusedSpaceId);
			seg.classList.toggle('is-focused', focusedSpaceId !== null && spId === focusedSpaceId);
		});
	};

	const drawStackedBars = () => {
		chartHost.empty();
		const activeSeries = summaries.filter(s => !s.excluded && !hiddenSpaces.has(s.space.id));
		const bucketCount = bucketLabels.length;
		const bucketTotals = new Array<number>(bucketCount).fill(0);
		let visibleTotal = 0;

		for (const s of activeSeries) {
			for (let b = 0; b < bucketCount; b++) {
				bucketTotals[b] += s.seriesCounts[b] ?? 0;
				visibleTotal += s.seriesCounts[b] ?? 0;
			}
		}
		actTotalField.setText(formatLocaleNumber(visibleTotal));

		if (visibleTotal === 0 || bucketCount === 0) {
			chartHost.createDiv({ text: t('empty_chart_data'), cls: 'bc-widget-empty' });
			return;
		}

		const maxVal = Math.max(...bucketTotals, 1);
		const plot = chartHost.createDiv('bc-xact-plot');

		const guides = plot.createDiv('bc-xact-guides');
		for (const frac of [1, 0.5, 0]) {
			const gRow = guides.createDiv('bc-xact-guide-row');
			gRow.createSpan({ text: String(Math.round(maxVal * frac)), cls: 'bc-xact-guide-lbl bc-mono' });
			gRow.createDiv('bc-xact-guide-line');
		}

		// Dynamic N-column full-width responsive CSS Grid (Years | 12 Months | 28..31 Days)
		const cols = plot.createDiv('bc-xact-cols');
		cols.style.gridTemplateColumns = `repeat(${bucketCount}, minmax(0, 1fr))`;
		if (bucketCount > 18) cols.classList.add('bc-gap-3');

		for (let b = 0; b < bucketCount; b++) {
			const bTotal = bucketTotals[b];
			const col = cols.createDiv('bc-xact-col');
			const stackSlot = col.createDiv('bc-xact-stack-slot');

			if (bTotal > 0) {
				const stack = stackSlot.createDiv('bc-xact-stack');
				const totalPct = Math.max(4, (bTotal / maxVal) * 100);
				stack.style.height = `${totalPct.toFixed(1)}%`;
				if (bucketCount > 18) stack.classList.add('bc-w-88');

				for (const s of activeSeries) {
					const sv = s.seriesCounts[b] ?? 0;
					if (sv <= 0) continue;
					const seg = stack.createDiv('bc-xact-seg-div');
					seg.dataset.spaceId = s.space.id;
					seg.style.flex = `${sv} 0 0`;
					seg.style.background = `var(${s.hueVar})`;
					seg.onclick = () => onSwitchSpace(s.space.id);
					seg.addEventListener('mouseenter', () => {
						focusedSpaceId = s.space.id;
						applyFocus();
					});
					seg.addEventListener('mouseleave', () => {
						focusedSpaceId = null;
						applyFocus();
					});
					const pct = Math.round((sv / bTotal) * 100);
					bindChartTooltip(seg, {
						title: `${bucketTooltipPrefix[b]} · ${s.space.name}`,
						value: formatLocaleNumber(sv),
						sub: `${pct}% · ${formatLocaleNumber(bTotal)}`,
						hint: t('set_open_space'),
					});
				}
			}

			col.createSpan({ text: bucketLabels[b], cls: 'bc-xact-month-lbl bc-mono' });
		}

		if (focusedSpaceId) applyFocus();
	};

	const legendBtns: { spId: string; el: HTMLButtonElement }[] = [];
	for (const s of summaries) {
		if (s.excluded) continue;
		const pill = legendWrap.createEl('button', {
			type: 'button',
			cls: 'bc-xact-pill bc-mono',
			attr: { 'aria-label': s.activeDateKey ? `${s.space.name}: ${s.activeDateKey}` : `${s.space.name}: ${t('none')}` },
		});
		pill.dataset.active = 'true';
		const dot = pill.createSpan('bc-xmix-dot');
		dot.style.background = `var(${s.hueVar})`;
		pill.createSpan({ text: s.space.name, cls: 'bc-xact-pill-name' });
		pill.createSpan({ text: formatLocaleNumber(s.seriesTotal), cls: 'bc-xact-pill-cnt' });

		pill.onclick = () => {
			const enabledCount = summaries.filter(x => !x.excluded).length;
			if (hiddenSpaces.has(s.space.id)) {
				hiddenSpaces.delete(s.space.id);
			} else if (enabledCount - hiddenSpaces.size <= 1) {
				hiddenSpaces.clear();
			} else {
				hiddenSpaces.add(s.space.id);
			}
			for (const item of legendBtns) {
				item.el.dataset.active = String(!hiddenSpaces.has(item.spId));
			}
			drawStackedBars();
		};
		pill.addEventListener('mouseenter', () => {
			if (!hiddenSpaces.has(s.space.id)) {
				focusedSpaceId = s.space.id;
				applyFocus();
			}
		});
		pill.addEventListener('mouseleave', () => {
			focusedSpaceId = null;
			applyFocus();
		});
		legendBtns.push({ spId: s.space.id, el: pill });
	}

	drawStackedBars();
}
