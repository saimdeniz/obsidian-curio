import { createIcon } from './Icon';

export type CalloutTone = 'info' | 'warn' | 'danger' | 'accent';

export interface CalloutOptions {
	parent: HTMLElement;
	tone?: CalloutTone;
	icon?: string;
	title: string;
	count?: number | string;
	subtitle?: string;
	cls?: string;
}

export interface CalloutHandle {
	root: HTMLElement;
	body: HTMLElement;
}

/**
 * Shared editorial tonal alert / callout strip with header + body slot
 * for horizontal mini-poster alert chips or concise notices (Dark & Light parity).
 */
export function renderCallout(opts: CalloutOptions): CalloutHandle {
	const root = opts.parent.createDiv(opts.cls ? `bc-callout ${opts.cls}` : 'bc-callout');
	root.dataset.tone = opts.tone ?? 'info';

	const head = root.createDiv('bc-callout-head');
	const headLeft = head.createDiv('bc-callout-head-l');
	if (opts.icon) {
		const ico = headLeft.createSpan('bc-callout-ico');
		createIcon(ico, opts.icon, 14);
	}

	const titleWrap = headLeft.createDiv('bc-callout-title-wrap');
	const titleRow = titleWrap.createDiv('bc-callout-title-row');
	titleRow.createSpan({ text: opts.title, cls: 'bc-callout-title' });
	if (opts.count !== undefined && opts.count !== '') {
		titleRow.createSpan({ text: String(opts.count), cls: 'bc-callout-count bc-mono' });
	}
	if (opts.subtitle) {
		titleWrap.createDiv({ text: opts.subtitle, cls: 'bc-callout-sub' });
	}

	const body = root.createDiv('bc-callout-body');
	return { root, body };
}

const KPI_STRIP_ACCENTS = [
	'var(--bc-s1)',
	'var(--bc-s2)',
	'var(--bc-s3)',
	'var(--bc-s4)',
	'var(--bc-s5)',
] as const;

export interface KpiStripCell {
	label: string;
	value: string;
	sub?: string;
	icon?: string;
	accentVar?: string;
	hint?: string;
	onClick?: () => void;
}

export interface KpiStripOptions {
	parent: HTMLElement;
	cells: KpiStripCell[];
	cls?: string;
}

/**
 * Renders Curio's exact `.bc-stats-kpi-band > .bc-index-strip > .bc-index-cell` KPI cards
 * with automatic 5-hue top accent cycling and optional click drilldown.
 */
export function renderKpiStrip(opts: KpiStripOptions): HTMLElement {
	const bandCls = opts.cls
		? `bc-stats-kpi-band bc-fullbleed-band ${opts.cls}`
		: 'bc-stats-kpi-band bc-fullbleed-band';
	const band = opts.parent.createEl('section', { cls: bandCls });
	band.dataset.tint = 'indigo';

	const strip = band.createDiv('bc-index-strip');
	opts.cells.forEach((cellDef, idx) => {
		const accent = cellDef.accentVar ?? KPI_STRIP_ACCENTS[idx % KPI_STRIP_ACCENTS.length];
		const cell = strip.createDiv('bc-index-cell');
		cell.style.setProperty('--ix-accent', accent);

		const topRow = cell.createDiv('bc-index-label-row');
		const titleGroup = topRow.createDiv('bc-index-title-group');
		titleGroup.createSpan({
			text: cellDef.label,
			cls: 'bc-index-label',
			attr: { 'aria-label': cellDef.label },
		});
		if (cellDef.icon) {
			createIcon(topRow, cellDef.icon, 13, 'bc-index-ico');
		}

		const valRow = cell.createDiv('bc-index-val-row');
		valRow.createDiv({
			text: cellDef.value,
			cls: 'bc-index-value',
			attr: { 'aria-label': cellDef.value },
		});

		if (cellDef.sub || (cellDef.onClick && cellDef.hint)) {
			const subRow = cell.createDiv('bc-index-sub bc-mono');
			subRow.createSpan({
				text: cellDef.sub ?? '',
				cls: 'bc-index-sub-txt',
				attr: cellDef.sub ? { title: cellDef.sub } : undefined,
			});
			if (cellDef.onClick && cellDef.hint) {
				subRow.createSpan({ text: cellDef.hint, cls: 'bc-index-drill-hint' });
			}
		}

		if (cellDef.onClick) {
			cell.classList.add('is-clickable');
			cell.onclick = cellDef.onClick;
		}
	});

	return band;
}

export interface EmptyStateOptions {
	parent: HTMLElement;
	icon?: string;
	title: string;
	description?: string;
	actionLabel?: string;
	onAction?: () => void;
}

/** Renders a shared Curio editorial empty state panel with optional icon and CTA button. */
export function renderEmptyState(opts: EmptyStateOptions): HTMLElement {
	const box = opts.parent.createDiv('bc-empty-state');
	if (opts.icon) {
		const ico = box.createDiv('bc-empty-ico');
		createIcon(ico, opts.icon, 22);
	}
	box.createDiv({ text: opts.title, cls: 'bc-empty-title' });
	if (opts.description) {
		box.createDiv({ text: opts.description, cls: 'bc-empty-desc' });
	}
	if (opts.actionLabel && opts.onAction) {
		const btn = box.createEl('button', {
			type: 'button',
			cls: 'bc-btn bc-btn-accent bc-mono',
			text: opts.actionLabel,
		});
		btn.onclick = opts.onAction;
	}
	return box;
}
