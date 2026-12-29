import { SVG_NS } from '../core/utils';
import { bindChartTooltip } from '../ui/primitives/ChartTooltip';
import { t } from '../i18n';

const VIEW_SIZE = 140;
const CENTER = VIEW_SIZE / 2;
const RADIUS = 54;
const STROKE_WIDTH = 13;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

export interface EditorialDonutEntry {
	label: string;
	valueText: string;
	percent: number;
	fraction?: number;
	color: string;
	onClick?: () => void;
	tooltipTitle?: string;
	tooltipValue?: string;
	tooltipSub?: string;
	tooltipHint?: string;
}

export interface EditorialDonutParams {
	parent: HTMLElement;
	entries: EditorialDonutEntry[];
	totalText: string;
	totalSubLabel?: string;
}

/**
 * Compact, responsive shared Editorial Donut renderer:
 * - Container-query adaptive ring & 1/2/3-column legend grid
 * - Bidirectional SVG <-> legend cross-highlight with live center readout
 * - Inline proportional mini-bars per legend row + floating chart tooltips
 */
export function renderEditorialDonut(params: EditorialDonutParams): HTMLElement {
	const { parent, entries, totalText } = params;
	const defaultSub = params.totalSubLabel ?? t('stat_total');

	const doc = parent.ownerDocument;
	const wrap = parent.createDiv('bc-donut-wrap');
	wrap.dataset.items = entries.length <= 2 ? String(entries.length) : (entries.length >= 6 ? 'many' : 'mid');
	const ringBox = wrap.createDiv('bc-donut-ring-box');

	const svg = doc.createElementNS(SVG_NS, 'svg');
	svg.setAttribute('class', 'bc-donut-svg');
	svg.setAttribute('viewBox', `0 0 ${VIEW_SIZE} ${VIEW_SIZE}`);

	const bgRing = doc.createElementNS(SVG_NS, 'circle');
	bgRing.setAttribute('cx', String(CENTER));
	bgRing.setAttribute('cy', String(CENTER));
	bgRing.setAttribute('r', String(RADIUS));
	bgRing.setAttribute('fill', 'none');
	bgRing.setAttribute('stroke', 'var(--bc-surface-subtle)');
	bgRing.setAttribute('stroke-width', String(STROKE_WIDTH));
	svg.appendChild(bgRing);

	const ringGroup = doc.createElementNS(SVG_NS, 'g');
	ringGroup.setAttribute('transform', `rotate(-90 ${CENTER} ${CENTER})`);
	svg.appendChild(ringGroup);

	const centerVal = doc.createElementNS(SVG_NS, 'text');
	centerVal.setAttribute('class', 'bc-donut-center-val');
	centerVal.setAttribute('x', String(CENTER));
	centerVal.setAttribute('y', String(CENTER - 2));
	centerVal.setAttribute('text-anchor', 'middle');
	centerVal.setAttribute('dominant-baseline', 'central');
	svg.appendChild(centerVal);

	const centerSub = doc.createElementNS(SVG_NS, 'text');
	centerSub.setAttribute('class', 'bc-donut-center-sub');
	centerSub.setAttribute('x', String(CENTER));
	centerSub.setAttribute('y', String(CENTER + 17));
	centerSub.setAttribute('text-anchor', 'middle');
	centerSub.setAttribute('dominant-baseline', 'central');
	svg.appendChild(centerSub);

	const setCenterReadout = (val: string, sub: string, isHover: boolean) => {
		centerVal.textContent = val;
		centerVal.classList.toggle('is-compact', val.length > 5 && val.length <= 8);
		centerVal.classList.toggle('is-tight', val.length > 8);
		centerSub.textContent = sub;
		centerSub.classList.toggle('is-hover', isHover);
	};
	setCenterReadout(totalText, defaultSub, false);

	ringBox.appendChild(svg);

	const legend = wrap.createDiv('bc-donut-legend bc-scroll');
	const segs: SVGCircleElement[] = [];
	const rows: HTMLElement[] = [];

	const setHighlight = (activeIdx: number | null) => {
		for (let i = 0; i < segs.length; i++) {
			const isActive = activeIdx === i;
			const isDimmed = activeIdx !== null && activeIdx !== i;
			segs[i].classList.toggle('is-active', isActive);
			segs[i].classList.toggle('is-dimmed', isDimmed);
			if (rows[i]) {
				rows[i].classList.toggle('is-active', isActive);
				rows[i].classList.toggle('is-dimmed', isDimmed);
			}
		}
		if (activeIdx !== null && entries[activeIdx]) {
			const active = entries[activeIdx];
			setCenterReadout(active.valueText, `${active.percent}%`, true);
		} else {
			setCenterReadout(totalText, defaultSub, false);
		}
	};

	const gap = entries.length > 1 ? 2 : 0;
	let offset = 0;

	entries.forEach((entry, i) => {
		const frac = Math.max(0, Math.min(1, entry.fraction ?? (entry.percent / 100)));
		const arcLen = frac * CIRCUMFERENCE;
		const dash = frac > 0 ? Math.max(Math.min(1.5, arcLen), arcLen - gap) : 0;

		const tooltip = {
			title: entry.tooltipTitle ?? entry.label,
			value: entry.tooltipValue ?? entry.valueText,
			sub: entry.tooltipSub ?? `${entry.percent}%`,
			hint: entry.tooltipHint ?? (entry.onClick ? t('chart_click_filter') : undefined),
		};

		// SVG arc segment
		const seg = doc.createElementNS(SVG_NS, 'circle');
		seg.setAttribute('class', 'bc-donut-seg');
		seg.setAttribute('cx', String(CENTER));
		seg.setAttribute('cy', String(CENTER));
		seg.setAttribute('r', String(RADIUS));
		seg.setAttribute('fill', 'none');
		seg.setAttribute('stroke', entry.color);
		seg.setAttribute('stroke-width', String(STROKE_WIDTH));
		seg.setAttribute('stroke-dasharray', `${dash.toFixed(1)} ${CIRCUMFERENCE.toFixed(1)}`);
		seg.setAttribute('stroke-dashoffset', (-offset).toFixed(1));
		seg.classList.add(entry.onClick ? 'bc-cursor-pointer' : 'bc-cursor-default');
		if (entry.onClick) seg.addEventListener('click', entry.onClick);
		seg.addEventListener('mouseenter', () => setHighlight(i));
		seg.addEventListener('mouseleave', () => setHighlight(null));
		bindChartTooltip(seg, tooltip);
		ringGroup.appendChild(seg);
		segs.push(seg);
		offset += arcLen;

		// Legend row with top label/value + bottom proportional mini-bar
		const row = legend.createDiv('bc-legend-row');
		if (entry.onClick) row.onclick = entry.onClick;
		else row.classList.add('bc-cursor-default');

		const top = row.createDiv('bc-legend-top');
		const left = top.createDiv('bc-legend-left');
		const sw = left.createSpan('bc-legend-swatch');
		sw.style.background = entry.color;
		left.createSpan({ text: entry.label, cls: 'bc-legend-label', attr: { 'aria-label': entry.label } });
		top.createSpan({ text: `${entry.valueText} · ${entry.percent}%`, cls: 'bc-legend-val' });

		const barTrack = row.createDiv('bc-legend-bar-track');
		const barFill = barTrack.createDiv('bc-legend-bar-fill');
		barFill.style.width = `${Math.max(2, Math.min(100, entry.percent))}%`;
		barFill.style.background = entry.color;

		row.addEventListener('mouseenter', () => setHighlight(i));
		row.addEventListener('mouseleave', () => setHighlight(null));
		bindChartTooltip(row, tooltip);
		rows.push(row);
	});

	return wrap;
}
