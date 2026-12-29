import type { WidgetConfig, WidgetType } from '../types';

export interface SummaryStripItem {
	label: string;
	value: string;
	sub?: string;
	hue?: 1 | 2 | 3 | 4;
	onClick?: () => void;
}

const SUMMARY_DEFAULTS: Partial<Record<WidgetType, boolean>> = {
	score_dist: true,
	histogram: true,
	activity: true,
	progress: true,
	streak: true,
	distribution: false,
	treemap: false,
	weekday: false,
	funnel: false,
	ranking: false,
	heatmap: false,
	crosstab: false,
};

export function supportsSummaryStrip(type: WidgetType): boolean {
	return type in SUMMARY_DEFAULTS;
}

export function shouldShowSummary(config: Pick<WidgetConfig, 'type' | 'showSummary'>): boolean {
	if (typeof config.showSummary === 'boolean') return config.showSummary;
	return Boolean(SUMMARY_DEFAULTS[config.type]);
}

/**
 * Shared Framed Multi-Hue Editorial KPI Footer Strip (matching Score Distribution):
 * - Automatically adapts across narrow (4-col) and wide (12-col) widgets without clipping
 * - Supports optional click handlers for instant drill-down to Records
 */
export function renderWidgetSummaryStrip(parent: HTMLElement, items: SummaryStripItem[]): void {
	if (!items.length) return;
	const strip = parent.createDiv('bc-summary-strip');
	strip.dataset.cols = String(Math.min(4, items.length));

	items.forEach((it, idx) => {
		const hue = it.hue ?? (((idx % 4) + 1) as 1 | 2 | 3 | 4);
		const tag = it.onClick ? 'button' : 'div';
		const cell = strip.createEl(tag, {
			cls: `bc-score-stat bc-hue-top-${hue} ${it.onClick ? 'is-clickable' : ''}`,
			...(it.onClick ? { attr: { type: 'button' } } : {}),
		});
		if (it.onClick) {
			cell.addEventListener('click', (e) => {
				e.stopPropagation();
				it.onClick?.();
			});
		}
		cell.createDiv({ text: it.label, cls: 'bc-score-stat-lbl bc-mono' });
		const valEl = cell.createDiv({ text: it.value, cls: 'bc-score-stat-val bc-display' });
		valEl.setAttribute('aria-label', it.value);
		if (it.sub) {
			const subEl = cell.createDiv({ text: it.sub, cls: 'bc-score-stat-sub bc-mono' });
			subEl.setAttribute('aria-label', it.sub);
		}
	});
}
