import { createIcon } from './primitives';

export interface PageHeroBandAction {
	label: string;
	icon?: string;
	accent?: boolean;
	onClick: () => void;
}

export interface PageHeroBandMetric {
	value: string;
	label: string;
	accent?: boolean;
}

export interface PageHeroBandOptions {
	parent: HTMLElement;
	title: string;
	subtitle?: string;
	accentColor?: string;
	pillAction?: PageHeroBandAction;
	metrics?: PageHeroBandMetric[];
	renderRight?: (rightEl: HTMLElement) => void;
}

/**
 * Shared WeTrakr-inspired Editorial Page Hero Band:
 * Guarantees 0px vertical/horizontal margin shift across Library, History, Lists, Collection, Activity, and Awards.
 */
export function renderPageHeroBand(opts: PageHeroBandOptions): HTMLElement {
	const band = opts.parent.createDiv('bc-page-band');
	if (opts.accentColor) {
		band.style.setProperty('--bc-band-accent', opts.accentColor);
	}

	const left = band.createDiv('bc-page-band-l');
	left.createDiv('bc-page-band-bar');
	const textCol = left.createDiv('bc-page-band-text');

	const titleRow = textCol.createDiv('bc-page-band-title-row');
	titleRow.createEl('h1', { text: opts.title, cls: 'bc-page-band-title' });

	if (opts.pillAction) {
		const btn = titleRow.createEl('button', {
			type: 'button',
			cls: `bc-btn bc-mono bc-page-band-pill${opts.pillAction.accent ? ' bc-btn-accent' : ' bc-btn-ghost'}`,
		});
		if (opts.pillAction.icon) createIcon(btn, opts.pillAction.icon, 12);
		btn.createSpan({ text: opts.pillAction.label });
		btn.onclick = opts.pillAction.onClick;
	}

	if (opts.subtitle) {
		textCol.createDiv({ text: opts.subtitle, cls: 'bc-page-band-sub' });
	}

	if (opts.metrics?.length || opts.renderRight) {
		const right = band.createDiv('bc-page-band-r');
		if (opts.metrics?.length) {
			const mRow = right.createDiv('bc-page-band-metrics');
			for (const m of opts.metrics) {
				const cell = mRow.createDiv('bc-page-band-metric');
				cell.createDiv({ text: m.value, cls: `bc-page-band-mval${m.accent ? ' is-accent' : ''}` });
				cell.createDiv({ text: m.label, cls: 'bc-page-band-mlbl bc-mono' });
			}
		}
		if (opts.renderRight) {
			opts.renderRight(right);
		}
	}

	return band;
}
