import { bindChartTooltip } from '../ui/primitives';
import { t } from '../i18n';

export const SERIES_VARS = ['--bc-s1', '--bc-s2', '--bc-s3', '--bc-s4', '--bc-s5', '--bc-s6'] as const;
export const STACK_VARS = ['--bc-s2', '--bc-s3', '--bc-s4', '--bc-s5', '--bc-s1'] as const;

export interface ChartDatum {
	label: string;
	shortLabel?: string;
	value: number;
	valueText: string;
	sub?: string;
	hint?: string;
	rankPrefix?: string;
	color: string;
	isPeak?: boolean;
	title?: string;
	onClick?: () => void;
}

/**
 * Maps a single-series bar value to Curio's 4-step accent intensity ramp (`--bc-heat-1`..`--bc-heat-4`),
 * reserving `--bc-accent` for the peak bar so time & numeric charts glow cleanly in one cohesive hue.
 */
export function intensityBarColor(value: number, max: number): string {
	if (max <= 0 || value <= 0) return 'var(--bc-heat-1)';
	if (value >= max) return 'var(--bc-accent)';
	const r = value / max;
	if (r >= 0.72) return 'var(--bc-heat-4)';
	if (r >= 0.45) return 'var(--bc-heat-3)';
	if (r >= 0.22) return 'var(--bc-heat-2)';
	return 'var(--bc-heat-1)';
}

/** Shared Horizontal Bar list (Ranking, Funnel, Histogram H-Bar, Weekday H-Bar). */
export function renderHorizontalBars(parent: HTMLElement, items: ChartDatum[]): void {
	const max = Math.max(...items.map(i => Math.abs(i.value)), 1);
	const list = parent.createDiv('bc-ranking-list bc-scroll');

	for (const it of items) {
		const row = list.createDiv('bc-ranking-row');
		if (it.onClick) row.onclick = it.onClick;
		else row.classList.add('bc-cursor-default');

		const top = row.createDiv('bc-ranking-top');
		const left = top.createDiv();
		left.classList.add('bc-s-110');

		if (it.rankPrefix) {
			const numEl = left.createSpan({ text: it.rankPrefix, cls: 'bc-mono' });
			numEl.style.color = it.isPeak ? 'var(--bc-accent)' : 'var(--bc-ink-faint)';
			numEl.classList.add('bc-s-107');
		}

		const lbl = left.createSpan({ text: it.label });
		lbl.classList.add('bc-u-ellipsis');

		const val = top.createSpan({ text: it.valueText, cls: 'bc-mono' });
		val.classList.add('bc-s-229');

		const track = row.createDiv('bc-bar-track');
		track.classList.add('bc-s-230');
		const fill = track.createDiv('bc-bar-fill');
		fill.style.width = `${Math.max(3, Math.round((Math.abs(it.value) / max) * 100))}%`;
		fill.style.background = it.color;

		bindChartTooltip(row, {
			title: it.rankPrefix ? `#${it.rankPrefix} ${it.label}` : it.label,
			value: it.valueText,
			sub: it.sub,
			hint: it.hint ?? (it.onClick ? t('chart_click_filter') : undefined),
		});
	}
}

/** Shared Vertical Bar chart (Ranking V-Bar, Funnel V-Bar, Histogram V-Bar, Weekday V-Bar). */
export function renderVerticalBars(parent: HTMLElement, items: ChartDatum[]): void {
	const max = Math.max(...items.map(i => Math.abs(i.value)), 1);
	// Let bars adaptively narrow down to fit inside the widget card; only scroll horizontally past 20 bars
	const needsScroll = items.length > 20;
	const isDense = items.length > 10;
	const scrollWrap = parent.createDiv('bc-vbar-scroll bc-scroll');
	const bars = scrollWrap.createDiv('bc-hist-bars bc-vbar-bars');
	if (needsScroll) bars.classList.add('bc-vbar-scrollable');
	if (isDense) bars.classList.add('bc-vbar-dense');

	for (const it of items) {
		const col = bars.createDiv('bc-hist-col bc-vbar-col');
		if (it.onClick) col.onclick = it.onClick;
		else col.classList.add('bc-cursor-default');

		const track = col.createDiv('bc-vbar-track');
		const bar = track.createDiv('bc-hist-bar');
		bar.style.height = `${Math.max(4, Math.round((Math.abs(it.value) / max) * 100))}%`;
		bar.style.background = it.color;
		bar.style.opacity = it.isPeak ? '1' : '0.84';

		col.createDiv({ text: it.shortLabel ?? it.label, cls: 'bc-vbar-lbl bc-mono' });

		bindChartTooltip(col, {
			title: it.rankPrefix ? `#${it.rankPrefix} ${it.label}` : it.label,
			value: it.valueText,
			sub: it.sub,
			hint: it.hint ?? (it.onClick ? t('chart_click_filter') : undefined),
		});
	}
}

/** Shared Compact Pill Cloud (Ranking Pills). */
export function renderPillCloud(parent: HTMLElement, items: ChartDatum[]): void {
	const cloud = parent.createDiv('bc-tag-cloud bc-scroll');
	for (const it of items) {
		const pill = cloud.createEl('button', { type: 'button', cls: 'bc-tag-pill bc-mono' });
		if (it.isPeak) pill.dataset.top = 'true';
		pill.dataset.clickable = String(Boolean(it.onClick));
		const lblText = it.rankPrefix ? `${it.rankPrefix} ${it.label}` : it.label;
		pill.createSpan({ text: lblText, cls: 'bc-tag-pill-lbl' });
		pill.createSpan({ text: it.valueText, cls: 'bc-tag-pill-cnt' });
		if (it.onClick) {
			pill.addEventListener('click', (e) => {
				e.stopPropagation();
				it.onClick?.();
			});
		}
		bindChartTooltip(pill, {
			title: it.rankPrefix ? `#${it.rankPrefix} ${it.label}` : it.label,
			value: it.valueText,
			sub: it.sub,
			hint: it.hint ?? (it.onClick ? t('chart_click_filter') : undefined),
		});
	}
}
