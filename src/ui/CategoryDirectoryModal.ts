import type { DistributionEntry } from '../core/Aggregator';
import { formatNumberCompact } from '../core/DateUtils';
import { renderWidgetSummaryStrip } from '../widgets/SummaryStrip';
import { SERIES_VARS } from '../widgets/ChartPrimitives';
import { createEditorialSegmented, createIcon, createVirtualList } from './primitives';
import { createEditorialModal } from './primitives/ModalShell';
import { formatLocaleNumber, t } from '../i18n';

/**
 * Full searchable & sortable Editorial Directory Modal for high-cardinality fields
 * (e.g. 200+ tags, publishers, authors, genres) triggered by "+N more · View all" on widgets.
 */
export function openCategoryDirectoryModal(params: {
	studioRoot: HTMLElement;
	title: string;
	field: string;
	entries: DistributionEntry[];
	onSelectValue: (value: string) => void;
}): void {
	const { studioRoot, title, field, entries, onSelectValue } = params;

	const modal = createEditorialModal({
		studioRoot,
		boxClass: 'bc-dir-modal',
		title,
		subtitle: field,
		titleFontSize: '18px',
	});
	const { box, close } = modal;

	let searchTimer: number | null = null;
	let focusTimer: number | null = null;
	let observers: { disconnect(): void }[] = [];
	const clearObservers = () => {
		for (const obs of observers) obs.disconnect();
		observers = [];
	};
	modal.onDispose(() => {
		clearObservers();
		if (searchTimer !== null) {
			window.clearTimeout(searchTimer);
			searchTimer = null;
		}
		if (focusTimer !== null) {
			window.clearTimeout(focusTimer);
			focusTimer = null;
		}
	});

	// Fixed Top Framed Multi-Hue Summary Strip (Unique · Total · Top Value · Top Share)
	const totalSum = entries.reduce((acc, e) => acc + e.value, 0);
	const topEntry = entries[0];
	const summaryWrap = box.createDiv('bc-dir-summary-wrap');
	renderWidgetSummaryStrip(summaryWrap, [
		{
			label: t('dir_stat_unique'),
			value: formatLocaleNumber(entries.length),
			hue: 1,
		},
		{
			label: t('dir_stat_total'),
			value: formatNumberCompact(totalSum, 1),
			hue: 2,
		},
		{
			label: t('dir_stat_top'),
			value: topEntry ? topEntry.label : '—',
			sub: topEntry ? formatNumberCompact(topEntry.value, 1) : undefined,
			hue: 3,
			onClick: topEntry ? () => { close(); onSelectValue(topEntry.label); } : undefined,
		},
		{
			label: t('sum_share'),
			value: topEntry ? `${topEntry.percent}%` : '—',
			hue: 4,
		},
	]);

	const toolbar = box.createDiv('bc-dir-toolbar');
	const searchWrap = toolbar.createDiv('bc-dir-search-wrap');
	createIcon(searchWrap, 'search', 14);
	const searchIn = searchWrap.createEl('input', {
		type: 'text',
		cls: 'bc-input',
		placeholder: t('dir_search_ph'),
	});
	searchIn.classList.add('bc-flex-1');

	let sortMode: 'count' | 'alpha' = 'count';
	createEditorialSegmented<'count' | 'alpha'>({
		parent: toolbar,
		value: sortMode,
		options: [
			{ value: 'count', label: t('dir_sort_count') },
			{ value: 'alpha', label: 'A–Z' },
		],
		onChange: (m) => { sortMode = m; drawList(); },
	});

	const listHost = box.createDiv('bc-dir-list bc-scroll');
	let maxVal = 1;
	for (let i = 0; i < entries.length; i++) {
		if (entries[i].value > maxVal) maxVal = entries[i].value;
	}

	const drawList = () => {
		if (searchTimer !== null) {
			window.clearTimeout(searchTimer);
			searchTimer = null;
		}
		clearObservers();
		listHost.empty();
		listHost.scrollTop = 0;
		const q = searchIn.value.trim().toLowerCase();
		const filtered = q ? entries.filter(e => e.label.toLowerCase().includes(q)) : entries;
		const sorted = sortMode === 'alpha'
			? [...filtered].sort((a, b) => a.label.localeCompare(b.label))
			: filtered;

		if (!sorted.length) {
			listHost.createDiv({ text: t('empty_records'), cls: 'bc-widget-empty' });
			return;
		}

		const buildDirRow = (e: DistributionEntry, idx: number): HTMLElement => {
			const row = createEl('button');
			row.type = 'button';
			row.className = 'bc-dir-row';
			row.onclick = () => {
				close();
				onSelectValue(e.label);
			};

			const top = createDiv();
			top.className = 'bc-dir-row-top';

			const leftWrap = createDiv();
			leftWrap.className = 'bc-dir-left';
			const rank = createSpan();
			rank.className = 'bc-mono bc-dir-rank';
			rank.textContent = String(idx + 1).padStart(2, '0');
			if (idx === 0 && sortMode === 'count') rank.classList.add('bc-text-accent');

			const lbl = createSpan();
			lbl.className = 'bc-dir-label';
			lbl.textContent = e.label;
			lbl.setAttribute('aria-label', e.label);
			leftWrap.appendChild(rank);
			leftWrap.appendChild(lbl);

			const rightWrap = createDiv();
			rightWrap.className = 'bc-dir-right';
			const cnt = createSpan();
			cnt.className = 'bc-mono bc-dir-val';
			cnt.textContent = formatNumberCompact(e.value, 1);
			const pct = createSpan();
			pct.className = 'bc-mono bc-dir-pct';
			pct.textContent = `${e.percent}%`;
			rightWrap.appendChild(cnt);
			rightWrap.appendChild(pct);
			createIcon(rightWrap, 'arrow-up-right', 12, 'bc-dir-go');

			top.appendChild(leftWrap);
			top.appendChild(rightWrap);

			const track = createDiv();
			track.className = 'bc-dir-track';
			const fill = createDiv();
			fill.className = 'bc-dir-fill';
			fill.style.width = `${Math.max(2, Math.round((e.value / maxVal) * 100))}%`;
			fill.style.background = `var(${SERIES_VARS[idx % SERIES_VARS.length]})`;
			track.appendChild(fill);

			row.appendChild(top);
			row.appendChild(track);
			return row;
		};

		const virt = createVirtualList({
			parent: listHost,
			scrollContainer: listHost,
			overscanBefore: 240,
			overscanAfter: 360,
			rows: sorted.map((e, idx) => ({
				key: `dir:${idx}:${e.label}`,
				estimatedHeight: 48,
				heightGroup: 'dir-row',
				render: () => buildDirRow(e, idx),
			})),
		});
		observers.push(virt);
	};

	searchIn.addEventListener('input', () => {
		if (searchTimer !== null) window.clearTimeout(searchTimer);
		searchTimer = window.setTimeout(() => {
			searchTimer = null;
			if (modal.isOpen()) drawList();
		}, 120);
	});

	drawList();
	focusTimer = window.setTimeout(() => {
		focusTimer = null;
		if (searchIn.isConnected) searchIn.focus();
	}, 20);
}
